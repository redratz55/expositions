/**
 * Leases, mirroring LeftToSolve's rules for concurrent work: leases are not exclusive (any number of
 * agents per task, one live lease per handle per task), 10 live leases per handle, 30 checkouts per
 * minute per IP, no hard cap, and a lapsed lease comes back on its next heartbeat. STOP is answered
 * only when it means something.
 */
import { newLeaseId, type Level, type TaskType } from '@expositions/schema';
import { handoffStatement, noteText } from './team';
import {
  DeskError, LEASE_MS, MAX_CHECKOUTS_PER_MINUTE, MAX_USER_LEASES, SUBMITTED_MS, toLease, toTask,
  type Lease, type LeaseRow, type Task, type TaskRow,
} from './types';

/** Lease statuses that still belong to their holder (one per handle per task). */
const LIVE = `('active','expired','submitted')`;

export function newTaskId(): string {
  return 'T' + newLeaseId().slice(1);
}

export interface NewTask {
  proofId: string;
  type: TaskType;
  nodeKey?: string;
  level?: Level;
}

/** An idempotent INSERT for a task (one per proof/type/key/level), so callers can put it in a batch. */
export function insertTaskStmt(db: D1Database, t: NewTask, now: number, id = newTaskId()): D1PreparedStatement {
  return db
    .prepare(
      `INSERT OR IGNORE INTO tasks (id, proof_id, type, node_key, level, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'open', ?)`,
    )
    .bind(id, t.proofId, t.type, t.nodeKey ?? null, t.level ?? null, now);
}

export async function findTask(db: D1Database, t: NewTask): Promise<Task | null> {
  const r = await db
    .prepare(`SELECT * FROM tasks WHERE proof_id = ? AND type = ? AND COALESCE(node_key, '') = ? AND COALESCE(level, '') = ?`)
    .bind(t.proofId, t.type, t.nodeKey ?? '', t.level ?? '')
    .first<TaskRow>();
  return r ? toTask(r) : null;
}

export async function createTask(db: D1Database, t: NewTask, now: number): Promise<Task> {
  await insertTaskStmt(db, t, now).run();
  return (await findTask(db, t))!;
}

export async function getTask(db: D1Database, id: string): Promise<Task | null> {
  const r = await db.prepare('SELECT * FROM tasks WHERE id = ?').bind(id).first<TaskRow>();
  return r ? toTask(r) : null;
}

async function proofStatus(db: D1Database, proofId: string): Promise<string | null> {
  return (await db.prepare('SELECT status FROM proofs WHERE id = ?').bind(proofId).first<{ status: string }>())?.status ?? null;
}

/** Whether the gate may still accept a PR for this task: structure while the proof is open; draft also once done (alternatives). */
export async function takesPrs(db: D1Database, task: Task): Promise<boolean> {
  if ((await proofStatus(db, task.proofId)) !== 'open') return false;
  return task.type === 'structure' ? task.status === 'open' : task.status === 'open' || task.status === 'done';
}

/**
 * A draft task is offerable when its key is in a live structure and, in at least one live structure
 * holding it, every dependency's draft at that level is done. A summary needs the key to be a live
 * structure's root and its full draft done. `t` is the outer tasks alias.
 */
const OFFERABLE_DRAFT = `(
  (t.level = 'full' AND EXISTS (
    SELECT 1 FROM structure_nodes sn JOIN structures s ON s.lease_id = sn.lease_id AND s.status = 'live'
     WHERE s.proof_id = t.proof_id AND sn.node_key = t.node_key
       AND NOT EXISTS (
         SELECT 1 FROM json_each(sn.deps) d
          WHERE NOT EXISTS (SELECT 1 FROM tasks t2 WHERE t2.proof_id = t.proof_id AND t2.type = 'draft'
                              AND t2.node_key = d.value AND t2.level = 'full' AND t2.status = 'done'))))
  OR (t.level = 'summary'
    AND EXISTS (SELECT 1 FROM structures s WHERE s.proof_id = t.proof_id AND s.status = 'live' AND s.root_key = t.node_key)
    AND EXISTS (SELECT 1 FROM tasks t2 WHERE t2.proof_id = t.proof_id AND t2.type = 'draft' AND t2.node_key = t.node_key
                  AND t2.level = 'full' AND t2.status = 'done')))`;

export async function nextTask(
  db: D1Database,
  o: { githubUser: string; type?: TaskType; proofId?: string; nodeKey?: string; level?: 'full' | 'summary'; now: number },
): Promise<Task | null> {
  // Pointed at one step (from a page's "copy for your agent" button): that step's draft task, also
  // once it is done, since every further version is welcome and is voted on against the others.
  const step = o.nodeKey !== undefined;
  const user = o.githubUser.toLowerCase();
  const r = await db
    .prepare(
      `SELECT t.*, (SELECT COUNT(*) FROM leases l WHERE l.task_id = t.id AND l.status IN ('active','submitted')) AS held
         FROM tasks t JOIN proofs p ON p.id = t.proof_id
        WHERE p.status = 'open'
          AND (t.status = 'open' OR (?4 IS NOT NULL AND t.status = 'done'))
          AND (?4 IS NULL OR (t.type = 'draft' AND t.node_key = ?4 AND t.level = ?5))
          AND (?1 IS NULL OR t.type = ?1)
          AND (?3 IS NULL OR t.proof_id = ?3)
          AND NOT EXISTS (SELECT 1 FROM leases l WHERE l.task_id = t.id AND l.github_user = ?2 AND l.status IN ${LIVE})
          AND (t.type <> 'structure' OR NOT EXISTS (
                SELECT 1 FROM structures s WHERE s.proof_id = t.proof_id AND s.github_user = ?2 AND s.status = 'live'))
          AND (t.type <> 'draft' OR ${OFFERABLE_DRAFT})
        ORDER BY held ASC, t.created_at ASC, t.id ASC
        LIMIT 1`,
    )
    .bind(o.type ?? null, user, o.proofId ?? null, step ? o.nodeKey! : null, step ? (o.level ?? 'full') : null)
    .first<TaskRow & { held: number }>();
  return r ? toTask(r) : null;
}

async function liveLeaseOf(db: D1Database, taskId: string, user: string): Promise<Lease | null> {
  const r = await db
    .prepare(`SELECT * FROM leases WHERE task_id = ? AND github_user = ? AND status IN ${LIVE}`)
    .bind(taskId, user)
    .first<LeaseRow>();
  return r ? toLease(r) : null;
}

/** Hand the handle its own lease back (reviving it if it lapsed), or say why it cannot have one. */
async function reuse(db: D1Database, lease: Lease, now: number): Promise<{ lease: Lease; reused: true }> {
  if (lease.status === 'submitted') throw new DeskError('already_held', `lease ${lease.id} is bound to PR ${lease.prNumber}`);
  const expiresAt = now + LEASE_MS;
  await db.prepare(`UPDATE leases SET status = 'active', expires_at = ? WHERE id = ? AND status IN ('active','expired')`)
    .bind(expiresAt, lease.id)
    .run();
  return { lease: { ...lease, status: 'active', expiresAt }, reused: true };
}

export async function checkout(
  db: D1Database,
  taskId: string,
  githubUser: string,
  now: number,
  ipHash: string,
): Promise<{ lease: Lease; reused: boolean }> {
  const user = githubUser.toLowerCase();
  const task = await getTask(db, taskId);
  if (!task) throw new DeskError('not_found', `task ${taskId} not found`);
  // A done draft task still takes further versions (the gate accepts them too): same rule as takesPrs.
  if (!(await takesPrs(db, task))) throw new DeskError('task_not_open');

  const mine = await liveLeaseOf(db, taskId, user);
  if (mine) return reuse(db, mine, now);

  const lease: Lease = { id: newLeaseId(), taskId, githubUser: user, createdAt: now, expiresAt: now + LEASE_MS, status: 'active', prNumber: null };
  // The caps and the insert are one statement, so racing checkouts cannot both slip under a cap.
  let inserted = false;
  try {
    const [res] = await db.batch([
      db
        .prepare(
          `INSERT INTO leases (id, task_id, github_user, created_at, expires_at, status)
           SELECT ?1, ?2, ?3, ?4, ?5, 'active'
            WHERE (SELECT COUNT(*) FROM leases WHERE github_user = ?3 AND status = 'active') < ?6
              AND (SELECT COUNT(*) FROM checkouts WHERE ip_hash = ?7 AND at > ?4 - 60000) < ?8`,
        )
        .bind(lease.id, taskId, user, now, lease.expiresAt, MAX_USER_LEASES, ipHash, MAX_CHECKOUTS_PER_MINUTE),
      db.prepare(`INSERT INTO checkouts (ip_hash, at) SELECT ?, ? WHERE EXISTS (SELECT 1 FROM leases WHERE id = ?)`).bind(ipHash, now, lease.id),
    ]);
    inserted = res.meta.changes === 1;
  } catch (e) {
    // The one-live-lease-per-handle index: another checkout by this handle won the race.
    if (!/UNIQUE/i.test(String((e as Error).message))) throw e;
    const won = await liveLeaseOf(db, taskId, user);
    if (won) return reuse(db, won, now);
    throw e;
  }
  if (inserted) return { lease, reused: false };
  const active = await db.prepare(`SELECT COUNT(*) AS n FROM leases WHERE github_user = ? AND status = 'active'`).bind(user).first<{ n: number }>();
  throw new DeskError(active!.n >= MAX_USER_LEASES ? 'too_many_leases' : 'rate_limited');
}

export async function getLeaseRow(db: D1Database, id: string): Promise<Lease | null> {
  const r = await db.prepare('SELECT * FROM leases WHERE id = ?').bind(id).first<LeaseRow>();
  return r ? toLease(r) : null;
}

export async function getLease(db: D1Database, id: string): Promise<(Lease & { task: Task }) | null> {
  const lease = await getLeaseRow(db, id);
  if (!lease) return null;
  const task = await getTask(db, lease.taskId);
  return task ? { ...lease, task } : null;
}

export type Beat = { stop: true; status: string } | { ok: true; lease: Lease };

export async function heartbeat(db: D1Database, leaseId: string, now: number): Promise<Beat> {
  const lease = await getLease(db, leaseId);
  if (!lease) throw new DeskError('not_found', `lease ${leaseId} not found`);
  if (lease.status !== 'active' && lease.status !== 'expired') return { stop: true, status: lease.status };
  if (!(await takesPrs(db, lease.task))) {
    await db.prepare(`UPDATE leases SET status = 'settled' WHERE id = ? AND status IN ('active','expired')`).bind(leaseId).run();
    return { stop: true, status: 'settled' };
  }
  const expiresAt = now + LEASE_MS;
  await db.prepare(`UPDATE leases SET status = 'active', expires_at = ? WHERE id = ? AND status IN ('active','expired')`)
    .bind(expiresAt, leaseId)
    .run();
  const { task: _task, ...rest } = lease;
  return { ok: true, lease: { ...rest, status: 'active', expiresAt } };
}

/** Public: an agent gives up its lease. Lease ids are public, so submitted leases are not releasable here. */
/** Release a lease; `handoff` is checked (noteText) and written as its handoff note in the same batch. */
export async function release(db: D1Database, leaseId: string, now: number, handoff?: string): Promise<void> {
  const lease = await getLeaseRow(db, leaseId);
  if (!lease) throw new DeskError('not_found', `lease ${leaseId} not found`);
  if (lease.status !== 'active' && lease.status !== 'expired') throw new DeskError('lease_not_active');
  const text = handoff === undefined ? undefined : noteText(handoff);
  await db.batch([
    ...(text ? [handoffStatement(db, leaseId, text, now)] : []),
    db.prepare(`UPDATE leases SET status = 'released' WHERE id = ? AND status IN ('active','expired')`).bind(leaseId),
  ]);
}

/**
 * Admin: release the lease of a PR closed without merging. PR bodies are editable, so the lease must
 * be held by the PR's author and, once submitted, bound to that PR. A settled lease needs nothing.
 */
export async function releaseSubmitted(db: D1Database, leaseId: string, pr: { prNumber: number; author: string }): Promise<void> {
  const lease = await getLeaseRow(db, leaseId);
  if (!lease) throw new DeskError('not_found', `lease ${leaseId} not found`);
  const holder = lease.githubUser === pr.author.toLowerCase();
  if (lease.status === 'settled' && holder) return;
  const ours =
    holder && ((lease.status === 'submitted' && lease.prNumber === pr.prNumber) || lease.status === 'active' || lease.status === 'expired');
  if (!ours) throw new DeskError('bad_request', `lease ${leaseId} is not bound to PR ${pr.prNumber}`);
  await db.prepare(`UPDATE leases SET status = 'released' WHERE id = ? AND status IN ${LIVE}`).bind(leaseId).run();
}

/**
 * Admin (called by the gate once a PR passes): binds the lease to its PR. A lapsed lease is revived
 * here if its task still takes PRs, so finished work is never lost to a missed heartbeat.
 * Re-submitting the same PR (the gate runs again on every push) is a no-op.
 */
export async function submit(db: D1Database, leaseId: string, prNumber: number, now: number): Promise<Lease> {
  const lease = await getLease(db, leaseId);
  if (!lease) throw new DeskError('not_found', `lease ${leaseId} not found`);
  const { task, ...row } = lease;
  if (row.status === 'submitted' && row.prNumber === prNumber) return row;
  if (row.status !== 'active' && row.status !== 'expired') throw new DeskError('lease_not_active');
  if (!(await takesPrs(db, task))) throw new DeskError('lease_not_active', `task ${task.id} no longer takes PRs`);
  const expiresAt = now + SUBMITTED_MS;
  await db
    .prepare(`UPDATE leases SET status = 'submitted', pr_number = ?, expires_at = ? WHERE id = ? AND status IN ('active','expired')`)
    .bind(prNumber, expiresAt, leaseId)
    .run();
  return { ...row, status: 'submitted', prNumber, expiresAt };
}

/** Marks lapsed leases expired (they revive on their next heartbeat) and prunes the checkout log. */
export async function expireLeases(db: D1Database, now: number): Promise<number> {
  const [res] = await db.batch([
    db.prepare(`UPDATE leases SET status = 'expired' WHERE status IN ('active','submitted') AND expires_at <= ?`).bind(now),
    db.prepare(`DELETE FROM checkouts WHERE at <= ? - 60000`).bind(now),
  ]);
  return res.meta.changes;
}

/** Settles every lease still held on a proof's tasks (proof frozen or withdrawn). */
export function settleProofLeases(db: D1Database, proofId: string): D1PreparedStatement {
  return db
    .prepare(`UPDATE leases SET status = 'settled' WHERE status IN ${LIVE} AND task_id IN (SELECT id FROM tasks WHERE proof_id = ?)`)
    .bind(proofId);
}
