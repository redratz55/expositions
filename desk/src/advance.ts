import type { MergedEvent } from '@exposition/schema';
import { getLease, insertTaskStmt, newTaskId, type NewTask } from './leases';
import { DeskError, type ProofStatus } from './types';

type ProofRow = { id: string; status: ProofStatus; extract_user: string | null; graph_sha: string | null; mismatches: number };

async function getProof(db: D1Database, id: string): Promise<ProofRow | null> {
  return db.prepare('SELECT * FROM proofs WHERE id = ?').bind(id).first<ProofRow>();
}

export async function ingestProof(db: D1Database, proofId: string, now: number): Promise<void> {
  if (await getProof(db, proofId)) return;
  const { stmt } = insertTaskStmt(db, { proofId, type: 'extract', status: 'open' }, now);
  await db.batch([
    db.prepare(`INSERT INTO proofs (id, status) VALUES (?, 'extracting')`).bind(proofId),
    stmt,
  ]);
}

/** One `full` draft task per node and a `summary` task for the root, with ids assigned. */
function draftTaskSpecs(
  proofId: string,
  graph: { root: string; nodes: { id: string; deps: string[] }[] },
): { id: string; spec: NewTask }[] {
  const fullId = new Map(graph.nodes.map((n) => [n.id, newTaskId()]));
  if (!fullId.has(graph.root)) throw new DeskError('bad_request', `graph root ${graph.root} is not a node`);
  const specs = graph.nodes.map((n) => {
    const deps = n.deps.map((d) => {
      const id = fullId.get(d);
      if (!id) throw new DeskError('bad_request', `node ${n.id} depends on unknown ${d}`);
      return id;
    });
    const spec: NewTask = { proofId, type: 'draft', nodeId: n.id, level: 'full', status: deps.length ? 'blocked' : 'open', deps };
    return { id: fullId.get(n.id)!, spec };
  });
  specs.push({
    id: newTaskId(),
    spec: { proofId, type: 'draft', nodeId: graph.root, level: 'summary', status: 'blocked', deps: [fullId.get(graph.root)!] },
  });
  return specs;
}

function draftTaskStmts(
  db: D1Database,
  proofId: string,
  graph: { root: string; nodes: { id: string; deps: string[] }[] },
  now: number,
): D1PreparedStatement[] {
  return draftTaskSpecs(proofId, graph).map((d) => insertTaskStmt(db, d.spec, now, d.id).stmt);
}

export async function createDraftTasks(
  db: D1Database,
  proofId: string,
  graph: { root: string; nodes: { id: string; deps: string[] }[] },
  now: number,
): Promise<void> {
  await db.batch(draftTaskStmts(db, proofId, graph, now));
}

function unblockStmt(db: D1Database, proofId: string): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE tasks SET status = 'open'
        WHERE proof_id = ? AND status = 'blocked'
          AND NOT EXISTS (
            SELECT 1 FROM json_each(tasks.deps) d
             WHERE NOT EXISTS (SELECT 1 FROM tasks t2 WHERE t2.id = d.value AND t2.status = 'done'))`,
    )
    .bind(proofId);
}

export async function unblockDrafts(db: D1Database, proofId: string): Promise<number> {
  return (await unblockStmt(db, proofId).run()).meta.changes;
}

export async function onMerged(db: D1Database, ev: MergedEvent, now: number): Promise<void> {
  const seen = await db.prepare('SELECT 1 FROM merged_events WHERE lease_id = ?').bind(ev.leaseId).first();
  if (seen) return;
  const lease = await getLease(db, ev.leaseId);
  if (!lease) throw new DeskError('not_found', `lease ${ev.leaseId} not found`);
  // The event must be the merge of the PR the gate accepted for this lease, by its holder.
  if (lease.status !== 'submitted') throw new DeskError('lease_not_active', `lease ${lease.id} is ${lease.status}`);
  if (lease.prNumber !== ev.prNumber) throw new DeskError('bad_request', `lease ${lease.id} belongs to PR ${lease.prNumber}`);
  const author = ev.author.toLowerCase();
  if (author !== lease.githubUser) throw new DeskError('bad_request', `${ev.author} does not hold lease ${lease.id}`);
  const task = lease.task;
  const proof = await getProof(db, task.proofId);
  if (!proof) throw new DeskError('not_found', `proof ${task.proofId} not found`);

  // `merged_events` goes first: its primary key makes a concurrent duplicate fail the whole batch.
  const stmts: D1PreparedStatement[] = [
    db.prepare('INSERT INTO merged_events (lease_id) VALUES (?)').bind(ev.leaseId),
    db.prepare(`UPDATE leases SET status = 'completed' WHERE id = ? AND status = 'submitted'`).bind(ev.leaseId),
  ];

  // Extract and verify advance the proof only once: this merge must be the one that closes the task
  // (recorded in done_by), and the proof must still be in the matching stage. Every advancing statement
  // re-checks this inside the batch, so a concurrent merge or withdrawal cannot be overwritten.
  const stage = task.type === 'extract' ? 'extracting' : task.type === 'verify' ? 'verifying' : 'drafting';
  const claim = db
    .prepare(
      `UPDATE tasks SET status = 'done', done_by = ?1
        WHERE id = ?2 AND status IN ('open','blocked')
          AND (SELECT status FROM proofs WHERE id = ?3) = ?4`,
    )
    .bind(ev.leaseId, task.id, proof.id, stage);
  const ours = `EXISTS (SELECT 1 FROM tasks WHERE id = '${task.id.replace(/'/g, "''")}' AND done_by = '${ev.leaseId.replace(/'/g, "''")}')`;
  const guarded = (s: { sql: string; args: unknown[] }) => db.prepare(s.sql.replace('/*GUARD*/', `AND ${ours}`)).bind(...s.args);
  const guardedInsert = (t: Parameters<typeof insertTaskStmt>[1], id?: string) => {
    const { task: nt } = insertTaskStmt(db, t, now, id);
    return db
      .prepare(
        `INSERT INTO tasks (id, proof_id, type, node_id, level, status, max_leases, exclude_users, deps, created_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${ours}`,
      )
      .bind(nt.id, nt.proofId, nt.type, nt.nodeId, nt.level, nt.status, nt.maxLeases, JSON.stringify(nt.excludeUsers), JSON.stringify(nt.deps), now);
  };

  switch (task.type) {
    case 'extract': {
      if (!ev.graphSha) throw new DeskError('bad_request', 'extract event needs graphSha');
      stmts.push(
        claim,
        guarded({
          sql: `UPDATE proofs SET status = 'verifying', graph_sha = ?, extract_user = ? WHERE id = ? AND status = 'extracting' /*GUARD*/`,
          args: [ev.graphSha, author, proof.id],
        }),
        guardedInsert({ proofId: proof.id, type: 'verify', status: 'open', excludeUsers: [author] }),
      );
      break;
    }
    case 'verify': {
      if (!ev.graphSha) throw new DeskError('bad_request', 'verify event needs graphSha');
      stmts.push(claim);
      if (ev.graphSha === proof.graph_sha) {
        if (!ev.graph) throw new DeskError('bad_request', 'matching verify event needs graph');
        const drafts = draftTaskSpecs(proof.id, ev.graph);
        stmts.push(
          guarded({ sql: `UPDATE proofs SET status = 'drafting' WHERE id = ? AND status = 'verifying' /*GUARD*/`, args: [proof.id] }),
          ...drafts.map((d) => guardedInsert(d.spec, d.id)),
        );
      } else {
        const prior = await db
          .prepare(
            `SELECT DISTINCT l.github_user AS u FROM leases l JOIN tasks t ON t.id = l.task_id
              WHERE t.proof_id = ? AND t.type = 'verify' AND l.status = 'completed'`,
          )
          .bind(proof.id)
          .all<{ u: string }>();
        const exclude = [...new Set([proof.extract_user, author, ...prior.results.map((r) => r.u)].filter((u): u is string => !!u))];
        const { task: nt } = insertTaskStmt(db, { proofId: proof.id, type: 'verify', status: 'open', excludeUsers: exclude }, now);
        stmts.push(
          guarded({ sql: `UPDATE proofs SET mismatches = mismatches + 1 WHERE id = ? AND status = 'verifying' /*GUARD*/`, args: [proof.id] }),
          db
            .prepare(
              `INSERT INTO tasks (id, proof_id, type, node_id, level, status, max_leases, exclude_users, deps, created_at)
               SELECT ?, ?, 'verify', NULL, NULL, 'open', ?, ?, '[]', ?
                WHERE ${ours} AND (SELECT mismatches FROM proofs WHERE id = ?) < 2 AND (SELECT status FROM proofs WHERE id = ?) = 'verifying'`,
            )
            .bind(nt.id, proof.id, nt.maxLeases, JSON.stringify(nt.excludeUsers), now, proof.id, proof.id),
          guarded({
            sql: `UPDATE tasks SET status = 'cancelled' WHERE proof_id = ? AND status IN ('open','blocked') AND id != ?
                    AND (SELECT mismatches FROM proofs WHERE id = ?) >= 2 AND (SELECT status FROM proofs WHERE id = ?) = 'verifying' /*GUARD*/`,
            args: [proof.id, task.id, proof.id, proof.id],
          }),
          guarded({ sql: `UPDATE proofs SET status = 'frozen' WHERE id = ? AND status = 'verifying' AND mismatches >= 2 /*GUARD*/`, args: [proof.id] }),
        );
      }
      break;
    }
    case 'draft': {
      // Drafts never race destructively: later merges are alternative versions of a done task.
      stmts.push(
        db.prepare(`UPDATE tasks SET status = 'done', done_by = ? WHERE id = ? AND status IN ('open','blocked')`).bind(ev.leaseId, task.id),
        unblockStmt(db, proof.id),
        db
          .prepare(
            `UPDATE proofs SET status = 'drafted'
              WHERE id = ?1 AND status = 'drafting'
                AND NOT EXISTS (SELECT 1 FROM tasks WHERE proof_id = ?1 AND type = 'draft' AND status != 'done')`,
          )
          .bind(proof.id),
      );
      break;
    }
  }
  await db.batch(stmts);
}

export async function withdrawProof(db: D1Database, proofId: string, _reason: string, _now: number): Promise<void> {
  await db.batch([
    db.prepare(`INSERT INTO proofs (id, status) VALUES (?, 'withdrawn') ON CONFLICT(id) DO UPDATE SET status = 'withdrawn'`).bind(proofId),
    db
      .prepare(
        `UPDATE leases SET status = 'released'
          WHERE status IN ('active','submitted') AND task_id IN (SELECT id FROM tasks WHERE proof_id = ?)`,
      )
      .bind(proofId),
    db.prepare(`UPDATE tasks SET status = 'cancelled' WHERE proof_id = ? AND status IN ('open','blocked')`).bind(proofId),
  ]);
}
