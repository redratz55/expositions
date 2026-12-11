/**
 * Pairwise voting on the desk (docs/superpowers/specs/2026-12-06-pairwise-voting-design.md).
 * Pools come from the desk's own records: live structures, their nodes, and merged drafts.
 * Ratings are recomputed from the votes whenever they are read.
 */
import { board, leaders, MAX_VOTES_PER_DAY, ratesFrom, ratings, type Authorship, type Board, type LeaseOutcome, type Rates, type Rating, type Vote } from '@expositions/schema';
import type { Voter } from './auth';
import { DeskError } from './types';

type Member = { id: string; author: string };
const DAY_MS = 86_400_000;

/** The proof a pool belongs to: `s:<proof>`, `t:<proof>:<key>`, `d:<proof>:<key>:<level>` or `w:<proof>`. */
export function poolProof(pool: string): string | null {
  const m = /^(?:s:([A-Za-z0-9._-]+)|t:([A-Za-z0-9._-]+):[0-9a-f]{16}|d:([A-Za-z0-9._-]+):[0-9a-f]{16}:(?:full|summary)|w:([A-Za-z0-9._-]+))$/.exec(pool);
  return m ? (m[1] ?? m[2] ?? m[3] ?? m[4]) : null;
}

/** pool key → its current members, for one proof. */
export async function proofPools(db: D1Database, proofId: string): Promise<Map<string, Member[]>> {
  const [structs, nodes, drafts, whys] = await db.batch<Record<string, string>>([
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
    db
      .prepare(
        `SELECT l.id, l.github_user FROM leases l JOIN tasks t ON t.id = l.task_id
          WHERE t.proof_id = ? AND t.type = 'why' AND l.status = 'completed' ORDER BY l.id`,
      )
      .bind(proofId),
  ]);
  const pools = new Map<string, Member[]>();
  const add = (pool: string, m: Member) => (pools.get(pool) ?? pools.set(pool, []).get(pool)!).push(m);
  for (const r of structs.results) add(`s:${proofId}`, { id: `s:${r.lease_id}`, author: r.github_user });
  for (const r of nodes.results) add(`t:${proofId}:${r.node_key}`, { id: `t:${r.lease_id}:${r.node_key}`, author: r.github_user });
  for (const r of drafts.results) add(`d:${proofId}:${r.node_key}:${r.level}`, { id: `d:${r.id}`, author: r.github_user });
  for (const r of whys.results) add(`w:${proofId}`, { id: `w:${r.id}`, author: r.github_user });
  return pools;
}

const pairKey = (pool: string, a: string, b: string) => `${pool} ${a < b ? a : b} ${a < b ? b : a}`;

/** The pair `user` may vote on with the fewest votes overall, ties at random; null if none. */
export async function nextPair(
  db: D1Database,
  proofId: string,
  voter: Voter,
  skip: Set<string>,
  focus?: string,
): Promise<{ pool: string; a: string; b: string } | null> {
  const pools = await proofPools(db, proofId);
  const inFocus = (pool: string) =>
    focus === undefined ? true : focus === 's' ? pool === `s:${proofId}` : focus === 'w' ? pool === `w:${proofId}` : pool === `t:${proofId}:${focus}` || pool.startsWith(`d:${proofId}:${focus}:`);
  const [counts, mine] = await db.batch<{ pool: string; a: string; b: string; n: number }>([
    db.prepare('SELECT pool, a, b, COUNT(*) AS n FROM votes WHERE proof_id = ? GROUP BY pool, a, b').bind(proofId),
    db.prepare('SELECT pool, a, b, 1 AS n FROM votes WHERE proof_id = ? AND voter_id = ?').bind(proofId, voter.id),
  ]);
  const count = new Map(counts.results.map((r) => [pairKey(r.pool, r.a, r.b), r.n]));
  const voted = new Set(mine.results.map((r) => pairKey(r.pool, r.a, r.b)));
  let best: { pool: string; a: string; b: string }[] = [];
  let bestN = Infinity;
  for (const [pool, members] of pools) {
    if (!inFocus(pool)) continue;
    const ok = members.filter((m) => !voter.logins.has(m.author));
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

/** Records a vote; `fresh` is false when it replaced this voter's earlier vote on the same pair. */
export async function castVote(db: D1Database, voter: Voter, v: Vote, now: number): Promise<{ fresh: boolean; proofId: string; a: string; b: string }> {
  const proofId = poolProof(v.pool);
  if (!proofId || v.a === v.b || (v.winner !== v.a && v.winner !== v.b)) throw new DeskError('bad_request', 'bad vote');
  const members = (await proofPools(db, proofId)).get(v.pool) ?? [];
  const a = members.find((m) => m.id === v.a);
  const b = members.find((m) => m.id === v.b);
  if (!a || !b) throw new DeskError('bad_request', 'both versions must be current members of the pool');
  if (voter.logins.has(a.author) || voter.logins.has(b.author)) throw new DeskError('own_work');
  const today = await db
    .prepare('SELECT COUNT(*) AS n FROM votes WHERE voter_id = ? AND created_at > ?')
    .bind(voter.id, now - DAY_MS)
    .first<{ n: number }>();
  if ((today?.n ?? 0) >= MAX_VOTES_PER_DAY) throw new DeskError('too_many_votes');
  const [lo, hi] = [v.a, v.b].sort();
  const again = await db.prepare('SELECT 1 AS x FROM votes WHERE voter_id = ? AND pool = ? AND a = ? AND b = ?').bind(voter.id, v.pool, lo, hi).first();
  await db
    .prepare(
      `INSERT INTO votes (proof_id, pool, a, b, winner, voter_id, github_user, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (voter_id, pool, a, b) DO UPDATE SET winner = excluded.winner, github_user = excluded.github_user, created_at = excluded.created_at`,
    )
    .bind(proofId, v.pool, lo, hi, v.winner, voter.id, voter.login, now)
    .run();
  return { fresh: !again, proofId, a: lo, b: hi };
}

async function votesWhere(db: D1Database, where: string, ...args: unknown[]): Promise<Vote[]> {
  return (await db.prepare(`SELECT pool, a, b, winner FROM votes ${where} ORDER BY id`).bind(...args).all<Vote>()).results;
}

export async function proofRatings(db: D1Database, proofId: string) {
  return ratings(await votesWhere(db, 'WHERE proof_id = ?', proofId));
}

/** Every current pool member on the desk, as "<pool> <item>". */
async function allMembers(db: D1Database): Promise<Set<string>> {
  const rows = await db
    .prepare(
      `SELECT 's:' || proof_id AS pool, 's:' || lease_id AS item FROM structures WHERE status = 'live'
       UNION ALL
       SELECT 't:' || s.proof_id || ':' || sn.node_key, 't:' || sn.lease_id || ':' || sn.node_key
         FROM structure_nodes sn JOIN structures s ON s.lease_id = sn.lease_id WHERE s.status = 'live'
       UNION ALL
       SELECT 'd:' || t.proof_id || ':' || t.node_key || ':' || t.level, 'd:' || l.id
         FROM leases l JOIN tasks t ON t.id = l.task_id WHERE t.type = 'draft' AND l.status = 'completed'
       UNION ALL
       SELECT 'w:' || t.proof_id, 'w:' || l.id
         FROM leases l JOIN tasks t ON t.id = l.task_id WHERE t.type = 'why' AND l.status = 'completed'`,
    )
    .all<{ pool: string; item: string }>();
  return new Set(rows.results.map((r) => `${r.pool} ${r.item}`));
}

export const LEADERS_TTL_MS = 5 * 60_000;

/**
 * The leader of every pool among its current versions. Reading every vote is the expensive part, so the
 * result is kept for 5 minutes in `cached`: a public endpoint called in a loop costs one read.
 */
export async function allLeaders(db: D1Database, now: number): Promise<Record<string, string>> {
  const hit = await db.prepare(`SELECT value, at FROM cached WHERE key = 'leaders'`).first<{ value: string; at: number }>();
  if (hit && hit.at > now - LEADERS_TTL_MS) return JSON.parse(hit.value) as Record<string, string>;
  const members = await allMembers(db);
  const value = leaders(await votesWhere(db, ''), (pool, item) => members.has(`${pool} ${item}`));
  await db
    .prepare(`INSERT INTO cached (key, value, at) VALUES ('leaders', ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, at = excluded.at`)
    .bind(JSON.stringify(value), now)
    .run();
  return value;
}

export const BOARD_TTL_MS = 5 * 60_000;
export type DeskBoard = Board & { versions: Record<string, Rating>; leaseModels: Record<string, string>; rates: Rates };

/**
 * Ratings of people and models per track (docs/superpowers/specs/2026-12-08-ratings-design.md), and of
 * every version within its pool. A version's author is its structure's or its lease's GitHub account; its
 * model is the one declared on its lease. Kept for 5 minutes in `cached`, like the leaders.
 */
export async function deskBoard(db: D1Database, now: number): Promise<DeskBoard> {
  const hit = await db.prepare(`SELECT value, at FROM cached WHERE key = 'board'`).first<{ value: string; at: number }>();
  if (hit && hit.at > now - BOARD_TTL_MS) return JSON.parse(hit.value) as DeskBoard;
  const votes = await votesWhere(db, '');
  const rows = await db
    .prepare(
      `SELECT s.lease_id AS id, s.github_user AS author, l.model AS model, l.agent AS agent FROM structures s LEFT JOIN leases l ON l.id = s.lease_id
       UNION ALL
       SELECT l.id, l.github_user, l.model, l.agent FROM leases l JOIN tasks t ON t.id = l.task_id WHERE t.type IN ('draft', 'why')`,
    )
    .all<{ id: string; author: string; model: string | null; agent: string | null }>();
  const byLease = new Map(rows.results.map((r) => [r.id, { author: r.author, model: r.model, agent: r.agent } as Authorship]));
  // Item ids are "s:<lease>", "t:<lease>:<key>", "d:<lease>" or "w:<lease>".
  const of = (item: string) => byLease.get(item.split(':')[1] ?? '') ?? null;
  const versions: Record<string, Rating> = {};
  for (const pool of Object.values(ratings(votes))) Object.assign(versions, pool);
  // The model each version's lease declared, for the "AI draft" badge, whether or not it has votes.
  const leaseModels: Record<string, string> = {};
  for (const r of rows.results) if (r.model) leaseModels[r.id] = r.model;
  // Model and harness rates (never per person): one row per lease that declared either.
  const outcomes = await db
    .prepare(
      `SELECT t.type AS type, l.status AS status, l.model AS model, l.agent AS agent, l.pr_number IS NOT NULL AS submitted,
              COALESCE(g.n, 0) AS failed
       FROM leases l JOIN tasks t ON t.id = l.task_id
       LEFT JOIN (SELECT lease_id, COUNT(*) AS n FROM gate_results GROUP BY lease_id) g ON g.lease_id = l.id
       WHERE l.model IS NOT NULL OR l.agent IS NOT NULL`,
    )
    .all<Omit<LeaseOutcome, 'submitted'> & { submitted: number }>();
  const value: DeskBoard = { ...board(votes, of), versions, leaseModels, rates: ratesFrom(outcomes.results.map((o) => ({ ...o, submitted: o.submitted === 1 }))) };
  await db
    .prepare(`INSERT INTO cached (key, value, at) VALUES ('board', ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, at = excluded.at`)
    .bind(JSON.stringify(value), now)
    .run();
  return value;
}
