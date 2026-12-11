/**
 * Points (docs/superpowers/specs/2026-12-10-steering-design.md §6): an append-only ledger, awarded when work merges,
 * when a vote is cast, and when a pool settles with the work leading it. Totals are always summed from the ledger.
 * Firewall (§1.5): nothing here is read by ratings, votes, validity or serving eligibility.
 *
 * Every row is credited to a GitHub account: agent work to the account that held the lease (`actor = 'agent'` when the
 * lease declared a model or harness). One row per (account, unit, stage, kind), so awarding twice is a no-op.
 */
import {
  baseOf, calibrationWeight, CATEGORY, diminishing, enabledCategories, isSettled, POLICY_VERSION, quote, SEASON,
  softCapped, stageShare, type PayStage, type PointsCategory, type UnitType,
} from '@expositions/schema';
import { snapshot, type Member, type PoolResult } from './steering';

const DAY_MS = 86_400_000;
const round1 = (x: number) => Math.round(x * 10) / 10;

type Award = {
  account: string; actor: 'person' | 'agent'; model: string | null; proof: string; task: UnitType; unit: string; stage: PayStage;
  amount: number; reason: string;
};

function insert(db: D1Database, a: Award, now: number): D1PreparedStatement {
  return db
    .prepare(
      `INSERT OR IGNORE INTO points_ledger (account, actor, model, proof_id, task, category, unit, stage, kind, amount, reason, policy_version, at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'award', ?, ?, ?, ?)`,
    )
    .bind(a.account, a.actor, a.model, a.proof, a.task, CATEGORY[a.task], a.unit, a.stage, a.amount, a.reason, POLICY_VERSION, now);
}

async function earnedToday(db: D1Database, account: string, now: number): Promise<number> {
  const r = await db
    .prepare(`SELECT COALESCE(SUM(CASE WHEN kind = 'award' THEN amount ELSE -amount END), 0) AS n FROM points_ledger WHERE account = ? AND at > ?`)
    .bind(account, now - DAY_MS)
    .first<{ n: number }>();
  return r?.n ?? 0;
}

/** Diminishing returns (§6.4): how many completion awards of this type on this proof the account had in 24 hours. */
async function recentSameKind(db: D1Database, account: string, proof: string, task: UnitType, now: number): Promise<number> {
  const r = await db
    .prepare(`SELECT COUNT(*) AS n FROM points_ledger WHERE account = ? AND proof_id = ? AND task = ? AND stage IN ('merge','complete') AND at > ?`)
    .bind(account, proof, task, now - DAY_MS)
    .first<{ n: number }>();
  return r?.n ?? 0;
}

/** An award for completing a unit (merge or vote): quote × stage share × diminishing returns, then the soft cap. */
async function completionAward(db: D1Database, a: Omit<Award, 'amount'> & { gross: number }, now: number): Promise<D1PreparedStatement | null> {
  if (a.gross <= 0) return null;
  const k = (await recentSameKind(db, a.account, a.proof, a.task, now)) + 1;
  const amount = round1(softCapped(await earnedToday(db, a.account, now), a.gross * diminishing(k)));
  const { gross: _g, ...rest } = a;
  return insert(db, { ...rest, amount }, now);
}

type LeaseInfo = { id: string; task_id: string; github_user: string; model: string | null; agent: string | null; quote: number | null; proof_id: string; type: UnitType; level: 'full' | 'summary' | null };

async function leaseInfo(db: D1Database, ids: string[]): Promise<Map<string, LeaseInfo>> {
  if (!ids.length) return new Map();
  const r = await db
    .prepare(
      `SELECT l.id, l.task_id, l.github_user, l.model, l.agent, l.quote, t.proof_id, t.type, t.level FROM leases l JOIN tasks t ON t.id = l.task_id
        WHERE l.id IN (SELECT value FROM json_each(?))`,
    )
    .bind(JSON.stringify(ids))
    .all<LeaseInfo>();
  return new Map(r.results.map((x) => [x.id, x]));
}

/** The quote locked on a lease; for a lease from before points existed, the current price of its task. */
async function lockedQuote(db: D1Database, l: LeaseInfo, now: number): Promise<number> {
  if (l.quote !== null) return l.quote;
  const snap = await snapshot(db, now);
  const u = snap.units.find((x) => x.task === l.task_id) ?? null;
  return quote(baseOf(l.type, l.level), u?.pi ?? 0);
}

/** On merge: the merge share of the lease's locked quote (structure 30%, draft 30%, why 50%). */
export async function awardMerge(db: D1Database, leaseId: string, now: number): Promise<void> {
  const l = (await leaseInfo(db, [leaseId])).get(leaseId);
  if (!l) return;
  const share = stageShare(l.type, 'merge');
  const stmt = await completionAward(
    db,
    {
      account: l.github_user, actor: l.model || l.agent ? 'agent' : 'person', model: l.model, proof: l.proof_id, task: l.type,
      unit: `lease:${l.id}`, stage: 'merge', reason: `${l.type} merged`, gross: (await lockedQuote(db, l, now)) * share,
    },
    now,
  );
  if (stmt) await stmt.run();
}

/**
 * On a new vote: B × (0.5 + π) × w, with π the pool's vote value now and w the calibration weight (0.5 until gold
 * pairs exist). Changing a vote on the same pair pays nothing more.
 */
export async function awardVote(db: D1Database, login: string, proof: string, pool: string, a: string, b: string, now: number): Promise<void> {
  const snap = await snapshot(db, now);
  const pi = snap.units.find((u) => u.proof === proof && u.unit === `vote:${pool}`)?.pi ?? 0;
  const w = calibrationWeight(0, 0);
  const stmt = await completionAward(
    db,
    {
      account: login.toLowerCase(), actor: 'person', model: null, proof, task: 'vote', unit: `vote:${pool}|${a}|${b}`, stage: 'complete',
      reason: 'vote', gross: quote(baseOf('vote'), pi) * stageShare('vote', 'complete') * w,
    },
    now,
  );
  if (stmt) await stmt.run();
}

/**
 * Outcome payments (§6.2) for every settled pool: its leader and runner-up are paid their share of the quote locked on
 * their lease. Wording pools pay nothing (no schedule). A draft whose node key is in no live structure (parked) waits:
 * nothing is paid until the key returns. Already-paid rows are skipped by the unique index.
 */
export async function settleOutcomes(
  db: D1Database,
  d: { pools: Record<string, PoolResult>; members: Member[]; states: Map<string, { structures: { nodes: { key: string }[] }[] }> },
  now: number,
): Promise<number> {
  const leaseOf = new Map(d.members.map((m) => [m.item, m.lease]));
  const wanted: { lease: string; stage: PayStage; pool: string }[] = [];
  for (const [pool, p] of Object.entries(d.pools)) {
    if (pool.startsWith('t:') || !isSettled(p)) continue;
    const [, proof, key] = pool.split(':');
    if (pool.startsWith('d:') && !d.states.get(proof)?.structures.some((s) => s.nodes.some((n) => n.key === key))) continue;
    if (p.leader) wanted.push({ lease: leaseOf.get(p.leader)!, stage: 'lead', pool });
    if (p.runnerUp) wanted.push({ lease: leaseOf.get(p.runnerUp)!, stage: 'runner_up', pool });
  }
  if (!wanted.length) return 0;
  const paid = await db
    .prepare(`SELECT unit, stage FROM points_ledger WHERE stage IN ('lead','runner_up')`)
    .all<{ unit: string; stage: string }>();
  const done = new Set(paid.results.map((r) => `${r.unit} ${r.stage}`));
  const todo = wanted.filter((w) => !done.has(`lease:${w.lease} ${w.stage}`));
  if (!todo.length) return 0;
  const info = await leaseInfo(db, todo.map((t) => t.lease));
  const today = new Map<string, number>();
  const stmts: D1PreparedStatement[] = [];
  for (const t of todo) {
    const l = info.get(t.lease);
    if (!l) continue;
    const share = stageShare(l.type, t.stage);
    if (share <= 0) continue;
    if (!today.has(l.github_user)) today.set(l.github_user, await earnedToday(db, l.github_user, now));
    const gross = (l.quote ?? quote(baseOf(l.type, l.level), 0)) * share;
    const amount = round1(softCapped(today.get(l.github_user)!, gross));
    today.set(l.github_user, today.get(l.github_user)! + amount);
    stmts.push(
      insert(db, {
        account: l.github_user, actor: l.model || l.agent ? 'agent' : 'person', model: l.model, proof: l.proof_id, task: l.type,
        unit: `lease:${l.id}`, stage: t.stage, amount, reason: `${t.stage === 'lead' ? 'leads' : 'runner-up in'} a settled pool`,
      }, now),
    );
  }
  if (stmts.length) await db.batch(stmts);
  return stmts.length;
}

export type PointsRow = { name: string; total: number; by: Partial<Record<PointsCategory, number>> };
export type PointsBoard = { season: number; policyVersion: number; categories: PointsCategory[]; all: PointsRow[]; recent: PointsRow[] };

/** People's points (GitHub accounts only, never models or harnesses): all time and the last 30 days, by category. */
export async function pointsBoard(db: D1Database, now: number): Promise<PointsBoard> {
  const r = await db
    .prepare(
      `SELECT account, category, SUM(CASE WHEN kind = 'award' THEN amount ELSE -amount END) AS total,
              SUM(CASE WHEN at > ? THEN (CASE WHEN kind = 'award' THEN amount ELSE -amount END) ELSE 0 END) AS recent
         FROM points_ledger GROUP BY account, category`,
    )
    .bind(now - 30 * DAY_MS)
    .all<{ account: string; category: PointsCategory; total: number; recent: number }>();
  const rows = (pick: 'total' | 'recent'): PointsRow[] => {
    const by = new Map<string, PointsRow>();
    for (const x of r.results) {
      const row = by.get(x.account) ?? by.set(x.account, { name: x.account, total: 0, by: {} }).get(x.account)!;
      row.total = round1(row.total + x[pick]);
      row.by[x.category] = round1((row.by[x.category] ?? 0) + x[pick]);
    }
    return [...by.values()].filter((x) => x.total > 0).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  };
  return { season: SEASON, policyVersion: POLICY_VERSION, categories: enabledCategories(), all: rows('total'), recent: rows('recent') };
}
