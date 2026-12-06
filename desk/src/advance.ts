import type { MergedEvent } from '@exposition/schema';
import { getLease, insertTaskStmt, newTaskId } from './leases';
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

/** Statements creating one `full` draft task per node and a `summary` task for the root. */
function draftTaskStmts(
  db: D1Database,
  proofId: string,
  graph: { root: string; nodes: { id: string; deps: string[] }[] },
  now: number,
): D1PreparedStatement[] {
  const fullId = new Map(graph.nodes.map((n) => [n.id, newTaskId()]));
  if (!fullId.has(graph.root)) throw new DeskError('bad_request', `graph root ${graph.root} is not a node`);
  const stmts = graph.nodes.map((n) => {
    const deps = n.deps.map((d) => {
      const id = fullId.get(d);
      if (!id) throw new DeskError('bad_request', `node ${n.id} depends on unknown ${d}`);
      return id;
    });
    return insertTaskStmt(
      db,
      { proofId, type: 'draft', nodeId: n.id, level: 'full', status: deps.length ? 'blocked' : 'open', deps },
      now,
      fullId.get(n.id),
    ).stmt;
  });
  stmts.push(
    insertTaskStmt(
      db,
      { proofId, type: 'draft', nodeId: graph.root, level: 'summary', status: 'blocked', deps: [fullId.get(graph.root)!] },
      now,
    ).stmt,
  );
  return stmts;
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

export async function onMerged(db: D1Database, ev: MergedEvent, _now: number): Promise<void> {
  const seen = await db.prepare('SELECT 1 FROM merged_events WHERE lease_id = ?').bind(ev.leaseId).first();
  if (seen) return;
  const lease = await getLease(db, ev.leaseId);
  if (!lease) throw new DeskError('not_found', `lease ${ev.leaseId} not found`);
  const task = lease.task;
  const proof = await getProof(db, task.proofId);
  if (!proof) throw new DeskError('not_found', `proof ${task.proofId} not found`);
  const author = ev.author.toLowerCase();

  // `merged_events` goes first: its primary key makes a concurrent duplicate fail the whole batch.
  const stmts: D1PreparedStatement[] = [
    db.prepare('INSERT INTO merged_events (lease_id) VALUES (?)').bind(ev.leaseId),
    db.prepare(`UPDATE leases SET status = 'completed', pr_number = ? WHERE id = ?`).bind(ev.prNumber, ev.leaseId),
  ];
  const taskDone = db.prepare(`UPDATE tasks SET status = 'done' WHERE id = ? AND status IN ('open','blocked')`).bind(task.id);
  const setProof = (status: ProofStatus) => db.prepare('UPDATE proofs SET status = ? WHERE id = ?').bind(status, proof.id);

  // A withdrawn or frozen proof keeps its record of merges but does not advance.
  if (proof.status === 'withdrawn' || proof.status === 'frozen') {
    await db.batch(stmts);
    return;
  }

  switch (task.type) {
    case 'extract': {
      if (!ev.graphSha) throw new DeskError('bad_request', 'extract event needs graphSha');
      stmts.push(
        db.prepare(`UPDATE proofs SET status = 'verifying', graph_sha = ?, extract_user = ? WHERE id = ?`).bind(ev.graphSha, author, proof.id),
        taskDone,
        insertTaskStmt(db, { proofId: proof.id, type: 'verify', status: 'open', excludeUsers: [author] }, _now).stmt,
      );
      break;
    }
    case 'verify': {
      if (!ev.graphSha) throw new DeskError('bad_request', 'verify event needs graphSha');
      stmts.push(taskDone);
      if (ev.graphSha === proof.graph_sha) {
        if (!ev.graph) throw new DeskError('bad_request', 'matching verify event needs graph');
        stmts.push(setProof('drafting'), ...draftTaskStmts(db, proof.id, ev.graph, _now));
      } else {
        const mismatches = proof.mismatches + 1;
        stmts.push(db.prepare('UPDATE proofs SET mismatches = ? WHERE id = ?').bind(mismatches, proof.id));
        if (mismatches < 2) {
          const prior = await db
            .prepare(
              `SELECT DISTINCT l.github_user AS u FROM leases l JOIN tasks t ON t.id = l.task_id
                WHERE t.proof_id = ? AND t.type = 'verify' AND l.status = 'completed'`,
            )
            .bind(proof.id)
            .all<{ u: string }>();
          const exclude = [...new Set([proof.extract_user, author, ...prior.results.map((r) => r.u)].filter((u): u is string => !!u))];
          stmts.push(insertTaskStmt(db, { proofId: proof.id, type: 'verify', status: 'open', excludeUsers: exclude }, _now).stmt);
        } else {
          stmts.push(
            setProof('frozen'),
            db.prepare(`UPDATE tasks SET status = 'cancelled' WHERE proof_id = ? AND status IN ('open','blocked') AND id != ?`).bind(proof.id, task.id),
          );
        }
      }
      break;
    }
    case 'draft': {
      stmts.push(
        taskDone,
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
          WHERE status = 'active' AND task_id IN (SELECT id FROM tasks WHERE proof_id = ?)`,
      )
      .bind(proofId),
    db.prepare(`UPDATE tasks SET status = 'cancelled' WHERE proof_id = ? AND status IN ('open','blocked')`).bind(proofId),
  ]);
}
