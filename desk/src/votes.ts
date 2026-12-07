/**
 * Pairwise voting on the desk (docs/superpowers/specs/2026-12-06-pairwise-voting-design.md).
 * Pools come from the desk's own records: live structures, their nodes, and merged drafts.
 * Ratings are recomputed from the votes whenever they are read.
 */
import { leaders, MAX_VOTES_PER_DAY, ratings, type Vote } from '@exposition/schema';
import { DeskError } from './types';

type Member = { id: string; author: string };
const DAY_MS = 86_400_000;

/** The proof a pool belongs to: `s:<proof>`, `t:<proof>:<key>` or `d:<proof>:<key>:<level>`. */
export function poolProof(pool: string): string | null {
  const m = /^(?:s:([A-Za-z0-9._-]+)|t:([A-Za-z0-9._-]+):[0-9a-f]{16}|d:([A-Za-z0-9._-]+):[0-9a-f]{16}:(?:full|summary))$/.exec(pool);
  return m ? (m[1] ?? m[2] ?? m[3]) : null;
}

/** pool key → its current members, for one proof. */
export async function proofPools(db: D1Database, proofId: string): Promise<Map<string, Member[]>> {
  const [structs, nodes, drafts] = await db.batch<Record<string, string>>([
    db.prepare(`SELECT lease_id, github_user FROM structures WHERE proof_id = ? AND status = 'live' ORDER BY lease_id`).bind(proofId),
    db
      .prepare(
        `SELECT sn.lease_id, sn.node_key, s.github_user FROM structure_nodes sn JOIN structures s ON s.lease_id = sn.lease_id
          WHERE s.proof_id = ? AND s.status = 'live' ORDER BY sn.lease_id`,
      )
      .bind(proofId),
    db
      .prepare(
        `SELECT l.id, l.github_user, t.node_key, t.level FROM leases l JOIN tasks t ON t.id = l.task_id
          WHERE t.proof_id = ? AND t.type = 'draft' AND l.status = 'completed' ORDER BY l.id`,
      )
      .bind(proofId),
  ]);
  const pools = new Map<string, Member[]>();
  const add = (pool: string, m: Member) => (pools.get(pool) ?? pools.set(pool, []).get(pool)!).push(m);
  for (const r of structs.results) add(`s:${proofId}`, { id: `s:${r.lease_id}`, author: r.github_user });
  for (const r of nodes.results) add(`t:${proofId}:${r.node_key}`, { id: `t:${r.lease_id}:${r.node_key}`, author: r.github_user });
  for (const r of drafts.results) add(`d:${proofId}:${r.node_key}:${r.level}`, { id: `d:${r.id}`, author: r.github_user });
  return pools;
}

const pairKey = (pool: string, a: string, b: string) => `${pool} ${a < b ? a : b} ${a < b ? b : a}`;

/** The pair `user` may vote on with the fewest votes overall, ties at random; null if none. */
export async function nextPair(
  db: D1Database,
  proofId: string,
  user: string,
  skip: Set<string>,
): Promise<{ pool: string; a: string; b: string } | null> {
  const pools = await proofPools(db, proofId);
  const [counts, mine] = await db.batch<{ pool: string; a: string; b: string; n: number }>([
    db.prepare('SELECT pool, a, b, COUNT(*) AS n FROM votes WHERE proof_id = ? GROUP BY pool, a, b').bind(proofId),
    db.prepare('SELECT pool, a, b, 1 AS n FROM votes WHERE proof_id = ? AND github_user = ?').bind(proofId, user),
  ]);
  const count = new Map(counts.results.map((r) => [pairKey(r.pool, r.a, r.b), r.n]));
  const voted = new Set(mine.results.map((r) => pairKey(r.pool, r.a, r.b)));
  let best: { pool: string; a: string; b: string }[] = [];
  let bestN = Infinity;
  for (const [pool, members] of pools) {
    const ok = members.filter((m) => m.author !== user);
    for (let i = 0; i < ok.length; i++)
      for (let j = i + 1; j < ok.length; j++) {
        const [a, b] = [ok[i].id, ok[j].id].sort();
        const k = pairKey(pool, a, b);
        if (voted.has(k) || skip.has(`${a},${b}`)) continue;
        const n = count.get(k) ?? 0;
        if (n < bestN) [best, bestN] = [[], n];
        if (n === bestN) best.push({ pool, a, b });
      }
  }
  return best.length ? best[Math.floor(Math.random() * best.length)] : null;
}

export async function castVote(db: D1Database, user: string, v: Vote, now: number): Promise<void> {
  const proofId = poolProof(v.pool);
  if (!proofId || v.a === v.b || (v.winner !== v.a && v.winner !== v.b)) throw new DeskError('bad_request', 'bad vote');
  const members = (await proofPools(db, proofId)).get(v.pool) ?? [];
  const a = members.find((m) => m.id === v.a);
  const b = members.find((m) => m.id === v.b);
  if (!a || !b) throw new DeskError('bad_request', 'both versions must be current members of the pool');
  if (a.author === user || b.author === user) throw new DeskError('own_work');
  const today = await db
    .prepare('SELECT COUNT(*) AS n FROM votes WHERE github_user = ? AND created_at > ?')
    .bind(user, now - DAY_MS)
    .first<{ n: number }>();
  if ((today?.n ?? 0) >= MAX_VOTES_PER_DAY) throw new DeskError('too_many_votes');
  const [lo, hi] = [v.a, v.b].sort();
  await db
    .prepare(
      `INSERT INTO votes (proof_id, pool, a, b, winner, github_user, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (github_user, pool, a, b) DO UPDATE SET winner = excluded.winner, created_at = excluded.created_at`,
    )
    .bind(proofId, v.pool, lo, hi, v.winner, user, now)
    .run();
}

async function votesWhere(db: D1Database, where: string, ...args: unknown[]): Promise<Vote[]> {
  return (await db.prepare(`SELECT pool, a, b, winner FROM votes ${where} ORDER BY id`).bind(...args).all<Vote>()).results;
}

export async function proofRatings(db: D1Database, proofId: string) {
  return ratings(await votesWhere(db, 'WHERE proof_id = ?', proofId));
}

export async function allLeaders(db: D1Database): Promise<Record<string, string>> {
  return leaders(await votesWhere(db, ''));
}
