import { newLeaseId, type Level, type TaskType } from '@exposition/schema';
import {
  DeskError, HARD_CAP_MS, LEASE_MS, SUBMITTED_MS, MAX_LEASES, MAX_USER_LEASES, toLease, toTask,
  type Lease, type LeaseRow, type Task, type TaskRow,
} from './types';

/** Leases that still occupy a task slot. */
const HOLDING = `('active','submitted')`;

export function newTaskId(): string {
  return 'T' + newLeaseId().slice(1);
}

export interface NewTask {
  proofId: string;
  type: TaskType;
  nodeId?: string;
  level?: Level;
  status: 'blocked' | 'open';
  excludeUsers?: string[];
  deps?: string[];
}

/** The INSERT for a task, so callers can put it in a batch. */
export function insertTaskStmt(db: D1Database, t: NewTask, now: number, id = newTaskId()): { stmt: D1PreparedStatement; task: Task } {
  const task: Task = {
    id, proofId: t.proofId, type: t.type, nodeId: t.nodeId ?? null, level: t.level ?? null, status: t.status,
    maxLeases: MAX_LEASES[t.type], excludeUsers: (t.excludeUsers ?? []).map((u) => u.toLowerCase()), deps: t.deps ?? [],
    createdAt: now,
  };
  const stmt = db
    .prepare(`INSERT INTO tasks (id, proof_id, type, node_id, level, status, max_leases, exclude_users, deps, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(task.id, task.proofId, task.type, task.nodeId, task.level, task.status, task.maxLeases,
      JSON.stringify(task.excludeUsers), JSON.stringify(task.deps), now);
  return { stmt, task };
}

export async function createTask(db: D1Database, t: NewTask, now: number): Promise<Task> {
  const { stmt, task } = insertTaskStmt(db, t, now);
  await stmt.run();
  return task;
}

export async function getTask(db: D1Database, id: string): Promise<Task | null> {
  const r = await db.prepare('SELECT * FROM tasks WHERE id = ?').bind(id).first<TaskRow>();
  return r ? toTask(r) : null;
}

export async function nextTask(db: D1Database, o: { githubUser: string; type?: TaskType; now: number }): Promise<Task | null> {
  const user = o.githubUser.toLowerCase();
  const r = await db
    .prepare(
      `SELECT t.*, (SELECT COUNT(*) FROM leases l WHERE l.task_id = t.id AND l.status IN ${HOLDING}) AS held
         FROM tasks t
        WHERE t.status = 'open'
          AND (?1 IS NULL OR t.type = ?1)
          AND NOT EXISTS (SELECT 1 FROM json_each(t.exclude_users) e WHERE e.value = ?2)
          AND NOT EXISTS (SELECT 1 FROM leases l WHERE l.task_id = t.id AND l.github_user = ?2 AND l.status IN ${HOLDING})
          AND held < t.max_leases
        ORDER BY held ASC, t.created_at ASC, t.id ASC
        LIMIT 1`,
    )
    .bind(o.type ?? null, user)
    .first<TaskRow & { held: number }>();
  return r ? toTask(r) : null;
}

export async function checkout(db: D1Database, taskId: string, githubUser: string, now: number): Promise<Lease> {
  const user = githubUser.toLowerCase();
  const task = await getTask(db, taskId);
  if (!task) throw new DeskError('not_found', `task ${taskId} not found`);
  if (task.status !== 'open') throw new DeskError('task_not_open');
  if (task.excludeUsers.includes(user)) throw new DeskError('excluded');
  const counts = await db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM leases WHERE task_id = ?1 AND github_user = ?2 AND status IN ${HOLDING}) AS mine,
         (SELECT COUNT(*) FROM leases WHERE github_user = ?2 AND status = 'active') AS user_active`,
    )
    .bind(taskId, user)
    .first<{ mine: number; user_active: number }>();
  if (counts!.mine > 0) throw new DeskError('already_held');
  if (counts!.user_active >= MAX_USER_LEASES) throw new DeskError('too_many_leases');

  const lease: Lease = {
    id: newLeaseId(), taskId, githubUser: user, createdAt: now, expiresAt: now + LEASE_MS,
    hardExpiresAt: now + HARD_CAP_MS[task.type], status: 'active', prNumber: null,
  };
  // The slot check and the insert are one statement, so two racing checkouts cannot both win.
  const res = await db
    .prepare(
      `INSERT INTO leases (id, task_id, github_user, created_at, expires_at, hard_expires_at, status)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, 'active'
        WHERE (SELECT status FROM tasks WHERE id = ?2) = 'open'
          AND (SELECT COUNT(*) FROM leases WHERE task_id = ?2 AND status IN ${HOLDING}) < (SELECT max_leases FROM tasks WHERE id = ?2)
          AND (SELECT COUNT(*) FROM leases WHERE github_user = ?3 AND status = 'active') < ?7`,
    )
    .bind(lease.id, taskId, user, now, lease.expiresAt, lease.hardExpiresAt, MAX_USER_LEASES)
    .run();
  if (res.meta.changes !== 1) throw new DeskError('task_full');
  return lease;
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

async function requireActive(db: D1Database, leaseId: string): Promise<Lease> {
  const lease = await getLeaseRow(db, leaseId);
  if (!lease) throw new DeskError('not_found', `lease ${leaseId} not found`);
  // Expiry is decided by expireLeases (run before every request), not here.
  if (lease.status !== 'active') throw new DeskError('lease_not_active');
  return lease;
}

export async function heartbeat(db: D1Database, leaseId: string, now: number): Promise<Lease> {
  const lease = await requireActive(db, leaseId);
  const expiresAt = Math.min(now + LEASE_MS, lease.hardExpiresAt);
  await db.prepare(`UPDATE leases SET expires_at = ? WHERE id = ? AND status = 'active'`).bind(expiresAt, leaseId).run();
  return { ...lease, expiresAt };
}

/** Public: an agent gives up an active lease. Lease ids are public, so submitted leases are not releasable here. */
export async function release(db: D1Database, leaseId: string, _now: number): Promise<void> {
  const lease = await getLeaseRow(db, leaseId);
  if (!lease) throw new DeskError('not_found', `lease ${leaseId} not found`);
  if (lease.status !== 'active') throw new DeskError('lease_not_active');
  await db.prepare(`UPDATE leases SET status = 'released' WHERE id = ? AND status = 'active'`).bind(leaseId).run();
}

/**
 * Admin: release the lease of a PR closed without merging. PR bodies are editable, so the lease must
 * be bound to that PR (submitted) or, if the gate never passed it, be held by the PR's author.
 */
export async function releaseSubmitted(db: D1Database, leaseId: string, pr: { prNumber: number; author: string }): Promise<void> {
  const lease = await getLeaseRow(db, leaseId);
  if (!lease) throw new DeskError('not_found', `lease ${leaseId} not found`);
  const ours =
    lease.githubUser === pr.author.toLowerCase() &&
    ((lease.status === 'submitted' && lease.prNumber === pr.prNumber) || lease.status === 'active');
  if (!ours) throw new DeskError('bad_request', `lease ${leaseId} is not bound to PR ${pr.prNumber}`);
  await db.prepare(`UPDATE leases SET status = 'released' WHERE id = ? AND status IN ('active','submitted')`).bind(leaseId).run();
}

/**
 * Admin (called by the gate once a PR passes): binds the lease to its PR and stops the hard cap.
 * A submitted lease lasts until its PR is merged or closed, with a 7-day backstop.
 * Re-submitting the same PR (the gate runs again on every push) is a no-op.
 */
export async function submit(db: D1Database, leaseId: string, prNumber: number, now: number): Promise<Lease> {
  const lease = await getLeaseRow(db, leaseId);
  if (!lease) throw new DeskError('not_found', `lease ${leaseId} not found`);
  if (lease.status === 'submitted' && lease.prNumber === prNumber) return lease;
  if (lease.status !== 'active') throw new DeskError('lease_not_active');
  const expiresAt = now + SUBMITTED_MS;
  await db
    .prepare(`UPDATE leases SET status = 'submitted', pr_number = ?, expires_at = ? WHERE id = ? AND status = 'active'`)
    .bind(prNumber, expiresAt, leaseId)
    .run();
  return { ...lease, status: 'submitted', prNumber, expiresAt };
}

export async function expireLeases(db: D1Database, now: number): Promise<number> {
  const res = await db.prepare(`UPDATE leases SET status = 'expired' WHERE status IN ('active','submitted') AND expires_at <= ?`).bind(now).run();
  return res.meta.changes;
}
