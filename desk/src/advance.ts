/**
 * Proof lifecycle and merge handling. A proof is `extracting` until CI commits its declarations,
 * then `open`: one structure task takes any number of competing structures, and each merged
 * structure adds draft tasks for its node keys. Draft gating is derived from the live structures
 * (see leases.ts), so nothing here blocks or parks a task.
 */
import type { KeyedStructure, MergedEvent } from '@expositions/schema';
import { getLease, insertTaskStmt, settleProofLeases } from './leases';
import { DeskError } from './types';
import { awardMerge } from './points';
import { dropSnapshot } from './steering';

type ProofRow = { id: string; status: string; declarations_sha: string | null };

async function getProof(db: D1Database, id: string): Promise<ProofRow | null> {
  return db.prepare('SELECT id, status, declarations_sha FROM proofs WHERE id = ?').bind(id).first<ProofRow>();
}

export async function ingestProof(db: D1Database, proofId: string): Promise<void> {
  await db.prepare(`INSERT OR IGNORE INTO proofs (id, status) VALUES (?, 'extracting')`).bind(proofId).run();
}

/** ingestProof for many ids in one statement. */
export async function ingestProofs(db: D1Database, proofIds: string[]): Promise<void> {
  await db
    .prepare(`INSERT OR IGNORE INTO proofs (id, status) SELECT value, 'extracting' FROM json_each(?)`)
    .bind(JSON.stringify(proofIds))
    .run();
}

/** Called once CI has committed declarations.json: opens the proof, its structure task and its why task. */
export async function setDeclarations(db: D1Database, proofId: string, sha: string, now: number): Promise<void> {
  const proof = await getProof(db, proofId);
  if (!proof) throw new DeskError('not_found', `proof ${proofId} not found`);
  if (proof.declarations_sha !== null && proof.declarations_sha !== sha)
    throw new DeskError('bad_request', `proof ${proofId} already has declarations ${proof.declarations_sha}`);
  if (proof.status === 'withdrawn') throw new DeskError('bad_request', `proof ${proofId} is withdrawn`);
  await db.batch([
    db
      .prepare(`UPDATE proofs SET declarations_sha = ?, status = CASE WHEN status = 'extracting' THEN 'open' ELSE status END WHERE id = ?`)
      .bind(sha, proofId),
    insertTaskStmt(db, { proofId, type: 'structure' }, now),
    // Why it matters needs only the problem and the review, not a structure.
    insertTaskStmt(db, { proofId, type: 'why' }, now),
  ]);
}

export async function freezeProof(db: D1Database, proofId: string, reason: string): Promise<void> {
  if (!(await getProof(db, proofId))) throw new DeskError('not_found', `proof ${proofId} not found`);
  await db.batch([
    db.prepare(`UPDATE proofs SET status = 'frozen', freeze_reason = ? WHERE id = ? AND status <> 'withdrawn'`).bind(reason, proofId),
    settleProofLeases(db, proofId),
  ]);
}

export async function unfreezeProof(db: D1Database, proofId: string): Promise<void> {
  if (!(await getProof(db, proofId))) throw new DeskError('not_found', `proof ${proofId} not found`);
  await db
    .prepare(
      `UPDATE proofs SET status = CASE WHEN declarations_sha IS NULL THEN 'extracting' ELSE 'open' END, freeze_reason = NULL
        WHERE id = ? AND status = 'frozen'`,
    )
    .bind(proofId)
    .run();
}

export async function withdrawProof(db: D1Database, proofId: string, _reason?: string, _now?: number): Promise<void> {
  await db.batch([
    db.prepare(`INSERT INTO proofs (id, status) VALUES (?, 'withdrawn') ON CONFLICT(id) DO UPDATE SET status = 'withdrawn'`).bind(proofId),
    settleProofLeases(db, proofId),
    db.prepare(`UPDATE tasks SET status = 'cancelled' WHERE proof_id = ? AND status = 'open'`).bind(proofId),
  ]);
}

export async function liveGroupings(db: D1Database, proofId: string): Promise<{ github_user: string; grouping_hash: string }[]> {
  const r = await db
    .prepare(`SELECT github_user, grouping_hash FROM structures WHERE proof_id = ? AND status = 'live' ORDER BY merged_at, lease_id`)
    .bind(proofId)
    .all<{ github_user: string; grouping_hash: string }>();
  return r.results;
}

/**
 * Every structure's status, from the whole set (so the order events arrive in does not matter):
 * superseded when the same handle has a later structure; otherwise duplicate when another handle's
 * latest structure has the same grouping and an earlier claim to it; live otherwise. A handle's claim
 * starts at the first of its unbroken run of submissions with that grouping, so resubmitting your own
 * grouping keeps your claim. Positions compare as (merged_at, lease_id). site/src/lib/content.ts
 * applies the same rule to git; packages/schema/src/status-vectors.ts holds the shared cases.
 */
const CLAIM = (col: string) =>
  `(SELECT c.${col} FROM s c WHERE c.github_user = latest.github_user AND c.grouping_hash = latest.grouping_hash
       AND NOT EXISTS (SELECT 1 FROM s x WHERE x.github_user = latest.github_user AND x.grouping_hash <> latest.grouping_hash
                         AND (x.merged_at, x.lease_id) > (c.merged_at, c.lease_id))
     ORDER BY c.merged_at, c.lease_id LIMIT 1)`;

function recomputeStatuses(db: D1Database, proofId: string): D1PreparedStatement {
  return db
    .prepare(
      `WITH s AS (SELECT lease_id, github_user, grouping_hash, merged_at FROM structures WHERE proof_id = ?1),
       latest AS (SELECT * FROM s WHERE NOT EXISTS (
         SELECT 1 FROM s y WHERE y.github_user = s.github_user AND (y.merged_at, y.lease_id) > (s.merged_at, s.lease_id))),
       claim AS (SELECT latest.lease_id, latest.github_user, latest.grouping_hash, ${CLAIM('merged_at')} AS cm, ${CLAIM('lease_id')} AS cl FROM latest)
       UPDATE structures SET status = CASE
         WHEN lease_id NOT IN (SELECT lease_id FROM latest) THEN 'superseded'
         WHEN EXISTS (SELECT 1 FROM claim me JOIN claim o ON o.grouping_hash = me.grouping_hash AND o.github_user <> me.github_user
                       WHERE me.lease_id = structures.lease_id AND (o.cm, o.cl) < (me.cm, me.cl)) THEN 'duplicate'
         ELSE 'live' END
        WHERE proof_id = ?1`,
    )
    .bind(proofId);
}

function structureStmts(db: D1Database, leaseId: string, proofId: string, user: string, mergedAt: number, s: KeyedStructure, now: number) {
  return [
    db
      .prepare(
        `INSERT INTO structures (lease_id, proof_id, github_user, grouping_hash, merged_at, status, root_key)
         VALUES (?, ?, ?, ?, ?, 'live', ?)`,
      )
      .bind(leaseId, proofId, user, s.groupingHash, mergedAt, s.rootKey),
    ...s.nodes.map((n) =>
      db
        .prepare(`INSERT INTO structure_nodes (lease_id, node_key, decls, deps) VALUES (?, ?, ?, ?)`)
        .bind(leaseId, n.key, JSON.stringify(n.decls), JSON.stringify(n.deps)),
    ),
    recomputeStatuses(db, proofId),
    ...s.nodes.map((n) => insertTaskStmt(db, { proofId, type: 'draft', nodeKey: n.key, level: 'full' }, now)),
    insertTaskStmt(db, { proofId, type: 'draft', nodeKey: s.rootKey, level: 'summary' }, now),
  ];
}

export async function onMerged(db: D1Database, ev: MergedEvent, now: number): Promise<{ ignored?: 'settled' | 'seen' }> {
  if (await db.prepare('SELECT 1 FROM merged_events WHERE lease_id = ?').bind(ev.leaseId).first()) return { ignored: 'seen' };
  const lease = await getLease(db, ev.leaseId);
  if (!lease) throw new DeskError('not_found', `lease ${ev.leaseId} not found`);
  const author = ev.author.toLowerCase();
  if (author !== lease.githubUser) throw new DeskError('bad_request', `${ev.author} does not hold lease ${lease.id}`);
  // The proof was frozen or withdrawn after the gate passed this PR: the merge changes nothing.
  if (lease.status === 'settled') {
    await db.prepare('INSERT OR IGNORE INTO merged_events (lease_id) VALUES (?)').bind(ev.leaseId).run();
    return { ignored: 'settled' };
  }
  // The event must be the merge of the PR the gate accepted for this lease.
  if (lease.status !== 'submitted') throw new DeskError('lease_not_active', `lease ${lease.id} is ${lease.status}`);
  if (lease.prNumber !== ev.prNumber) throw new DeskError('bad_request', `lease ${lease.id} belongs to PR ${lease.prNumber}`);
  const task = lease.task;

  // `merged_events` goes first: its primary key makes a concurrent duplicate fail the whole batch.
  const stmts: D1PreparedStatement[] = [
    db.prepare('INSERT INTO merged_events (lease_id, at) VALUES (?, ?)').bind(ev.leaseId, now),
    db.prepare(`UPDATE leases SET status = 'completed' WHERE id = ? AND status = 'submitted'`).bind(ev.leaseId),
  ];
  if (task.type === 'structure') {
    if (!ev.structure) throw new DeskError('bad_request', 'structure event needs structure');
    stmts.push(...structureStmts(db, lease.id, task.proofId, author, ev.mergedAt, ev.structure, now));
  } else {
    // The first merged draft completes the task; later ones are alternative versions.
    stmts.push(db.prepare(`UPDATE tasks SET status = 'done', done_by = ? WHERE id = ? AND status = 'open'`).bind(ev.leaseId, task.id));
  }
  stmts.push(dropSnapshot(db));
  await db.batch(stmts);
  // Points for the merge (steering spec §6.2), after the merge itself is recorded.
  await awardMerge(db, ev.leaseId, now);
  return {};
}
