/**
 * Steering on the desk (docs/superpowers/specs/2026-12-10-steering-design.md): the state of every open proof, every
 * unit of work with its priority π, and serving agents by it (§5). The pure formulas live in @expositions/schema
 * (steering.ts); this file only reads the desk and applies them.
 *
 * Reading the whole desk costs a handful of whole-table selects, so the result (a "snapshot") is kept for 5 minutes in
 * `cached` and dropped whenever something merges. Lease counts and the asking account's own work are read fresh on
 * every serve, so caps and own-work rules never act on stale data.
 */
import {
  exploreSlots, FEATURES, POLICY_VERSION, pickTopK, progress, proofUnits, quote, baseOf, ratings, seededRandom,
  servingScore, stageCompletion, EXPLORE_RATE, wipMax, newLeaseId,
  type Features, type Level, type PoolStat, type ProofState, type TaskType, type Unit, type Vote,
} from '@expositions/schema';
import { nextTask } from './leases';
import { settleOutcomes } from './points';
import { toTask, type Task, type TaskRow } from './types';

export const SNAPSHOT_TTL_MS = 5 * 60_000;
export const INTEREST_TTL_MS = 6 * 3600_000;
export const DEFAULT_INTEREST = 50;
const DAY_MS = 86_400_000;
/** Concurrent live leases per unit (§5.5), and per account per proof. */
export const UNIT_CAP: Record<TaskType, number> = { structure: 2, draft: 2, why: 1 };
export const ACCOUNT_PROOF_CAP = 2;

export type ServePolicy = 'v0' | 'v1';
/** `alternate` (the P1 rollout check) serves v1 on even UTC days and v0 on odd ones; unset means v1. */
export function policyFor(setting: string | undefined, now: number): ServePolicy {
  if (setting === 'v0') return 'v0';
  if (setting === 'alternate') return Math.floor(now / DAY_MS) % 2 === 0 ? 'v1' : 'v0';
  return 'v1';
}

/** A pool member: its item id, the lease behind it, and the account that wrote it. */
export type Member = { pool: string; item: string; lease: string; author: string };
/** One pool's contenders by rating among current members. */
export type PoolResult = PoolStat & { leader: string | null; runnerUp: string | null };
/** A unit with the task it maps to (agent units) and its proof's interest. */
export type SUnit = { task: string | null; proof: string; unit: string; type: Unit['type']; m: number; pi: number; interest: number };
export type ProofMeta = { started: boolean; mature: boolean; explore: boolean; lastMerge: number | null; progress: number };
export type Snapshot = {
  at: number;
  wip: number;
  units: SUnit[];
  proofs: Record<string, ProofMeta>;
};

// ---- Reading the desk ---------------------------------------------------------------------------------------------

/** Every current pool member on the desk with its lease and author. */
export async function poolMembers(db: D1Database): Promise<Member[]> {
  const r = await db
    .prepare(
      `SELECT 's:' || proof_id AS pool, 's:' || lease_id AS item, lease_id AS lease, github_user AS author FROM structures WHERE status = 'live'
       UNION ALL
       SELECT 't:' || s.proof_id || ':' || sn.node_key, 't:' || sn.lease_id || ':' || sn.node_key, sn.lease_id, s.github_user
         FROM structure_nodes sn JOIN structures s ON s.lease_id = sn.lease_id WHERE s.status = 'live'
       UNION ALL
       SELECT 'd:' || t.proof_id || ':' || t.node_key || ':' || t.level, 'd:' || l.id, l.id, l.github_user
         FROM leases l JOIN tasks t ON t.id = l.task_id WHERE t.type = 'draft' AND l.status = 'completed'
       UNION ALL
       SELECT 'w:' || t.proof_id, 'w:' || l.id, l.id, l.github_user
         FROM leases l JOIN tasks t ON t.id = l.task_id WHERE t.type = 'why' AND l.status = 'completed'`,
    )
    .all<Member>();
  return r.results;
}

/** Pool stats from the votes: members, decided votes among them, and leader vs runner-up head to head (§3). */
export function poolResults(votes: Vote[], members: Member[], rated = ratings(votes)): Record<string, PoolResult> {
  const byPool = new Map<string, Set<string>>();
  for (const m of members) (byPool.get(m.pool) ?? byPool.set(m.pool, new Set()).get(m.pool)!).add(m.item);
  const out: Record<string, PoolResult> = {};
  for (const [pool, items] of byPool) {
    const r = rated[pool] ?? {};
    const sorted = [...items].sort((a, b) => (r[b]?.rating ?? 1500) - (r[a]?.rating ?? 1500) || a.localeCompare(b));
    const [leader = null, runnerUp = null] = sorted;
    let n = 0;
    let w = 0;
    let l = 0;
    for (const v of votes) {
      if (v.pool !== pool || !items.has(v.a) || !items.has(v.b)) continue;
      n++;
      const pair = (v.a === leader && v.b === runnerUp) || (v.b === leader && v.a === runnerUp);
      if (pair) v.winner === leader ? w++ : l++;
    }
    out[pool] = { items: items.size, votes: n, w, l, leader: items.size >= 1 ? leader : null, runnerUp };
  }
  return out;
}

/** Interest scores (0–100) by proof, as the cron last read them from the site's /interest.json. */
export async function interestScores(db: D1Database): Promise<Record<string, number>> {
  const hit = await db.prepare(`SELECT value FROM cached WHERE key = 'interest_scores'`).first<{ value: string }>();
  if (!hit) return {};
  try {
    return (JSON.parse(hit.value) as { scores?: Record<string, number> }).scores ?? {};
  } catch {
    return {};
  }
}

/** Cron: re-read the site's interest scores at most every 6 hours (one outbound fetch, no Worker request). */
export async function refreshInterest(db: D1Database, url: string, now: number, fetcher: typeof fetch = fetch): Promise<boolean> {
  const hit = await db.prepare(`SELECT at FROM cached WHERE key = 'interest_scores'`).first<{ at: number }>();
  if (hit && hit.at > now - INTEREST_TTL_MS) return false;
  let scores: Record<string, number> | null = null;
  try {
    const r = await fetcher(url, { signal: AbortSignal.timeout(10_000) });
    if (r.ok) {
      const body = (await r.json()) as { proofs?: { id?: unknown; score?: unknown }[] };
      scores = {};
      for (const p of body.proofs ?? [])
        if (typeof p.id === 'string' && typeof p.score === 'number' && Number.isFinite(p.score)) scores[p.id] = Math.max(0, Math.min(100, p.score));
    }
  } catch (e) {
    console.warn(`steering: could not read interest scores (${(e as Error).message})`);
  }
  // Keep the last good scores on a failure, but record the attempt so a down site is not asked every 5 minutes.
  const keep = scores ?? (await interestScores(db));
  await db
    .prepare(`INSERT INTO cached (key, value, at) VALUES ('interest_scores', ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, at = excluded.at`)
    .bind(JSON.stringify({ scores: keep }), now)
    .run();
  // New scores change every priority: drop the cached snapshot so the next request prices with them.
  if (scores) await db.prepare(`DELETE FROM cached WHERE key = 'steer'`).run();
  return scores !== null;
}

type Loaded = {
  states: Map<string, ProofState>;
  pools: Record<string, PoolResult>;
  members: Member[];
  interest: Record<string, number>;
  proofs: Record<string, ProofMeta>;
  tasks: Task[];
  wip: number;
};

/** Everything steering reads, in one batch. */
export async function loadDesk(db: D1Database, now: number, f: Features = FEATURES): Promise<Loaded> {
  const [proofRows, structs, nodes, voteRows, merges, thru, taskRows] = await db.batch<Record<string, unknown>>([
    db.prepare(`SELECT id, explore FROM proofs WHERE status = 'open'`),
    db.prepare(`SELECT lease_id, proof_id, root_key FROM structures WHERE status = 'live' ORDER BY merged_at, lease_id`),
    db.prepare(`SELECT sn.lease_id, sn.node_key, sn.deps FROM structure_nodes sn JOIN structures s ON s.lease_id = sn.lease_id WHERE s.status = 'live'`),
    db.prepare(`SELECT pool, a, b, winner FROM votes ORDER BY id`),
    db.prepare(
      `SELECT t.proof_id AS proof_id, COUNT(*) AS n, MAX(m.at) AS last FROM leases l JOIN tasks t ON t.id = l.task_id
        LEFT JOIN merged_events m ON m.lease_id = l.id WHERE l.status = 'completed' GROUP BY t.proof_id`,
    ),
    db.prepare(`SELECT COUNT(CASE WHEN at > ?1 THEN 1 END) AS week, MIN(at) AS first FROM merged_events WHERE at IS NOT NULL`).bind(now - 7 * DAY_MS),
    db.prepare(`SELECT t.* FROM tasks t JOIN proofs p ON p.id = t.proof_id WHERE p.status = 'open' AND t.status IN ('open','done')`),
  ]);
  const members = await poolMembers(db);
  const interest = await interestScores(db);
  const votes = voteRows.results as Vote[];
  const rated = ratings(votes);
  const pools = poolResults(votes, members, rated);

  const states = new Map<string, ProofState>();
  for (const p of proofRows.results as { id: string }[]) states.set(p.id, { id: p.id, structures: [], drafts: {}, whys: 0, pools: {} });
  const nodesOf = new Map<string, { key: string; deps: string[] }[]>();
  for (const n of nodes.results as { lease_id: string; node_key: string; deps: string }[]) {
    let deps: string[] = [];
    try {
      deps = JSON.parse(n.deps) as string[];
    } catch {
      /* a malformed row counts as no dependencies */
    }
    (nodesOf.get(n.lease_id) ?? nodesOf.set(n.lease_id, []).get(n.lease_id)!).push({ key: n.node_key, deps });
  }
  for (const s of structs.results as { lease_id: string; proof_id: string; root_key: string }[]) {
    const st = states.get(s.proof_id);
    if (!st) continue;
    const rating = rated[`s:${s.proof_id}`]?.[`s:${s.lease_id}`]?.rating ?? 1500;
    st.structures.push({ id: s.lease_id, rootKey: s.root_key, rating, nodes: nodesOf.get(s.lease_id) ?? [] });
  }
  for (const [pool, r] of Object.entries(pools)) {
    const proof = pool.split(':')[1];
    const st = states.get(proof);
    if (!st) continue;
    st.pools[pool] = { items: r.items, votes: r.votes, w: r.w, l: r.l };
    if (pool.startsWith('d:')) {
      const [, , key, level] = pool.split(':');
      st.drafts[`${key}:${level}`] = r.items;
    }
    if (pool.startsWith('w:')) st.whys = r.items;
  }

  const mergedBy = new Map((merges.results as { proof_id: string; n: number; last: number | null }[]).map((r) => [r.proof_id, r]));
  const t = thru.results[0] as { week: number; first: number | null } | undefined;
  const wip = wipMax({ mergedLast7d: t?.week ?? 0, daysOfData: t?.first ? (now - t.first) / DAY_MS : 0 });
  const proofs: Record<string, ProofMeta> = {};
  for (const p of proofRows.results as { id: string; explore: number }[]) {
    const m = mergedBy.get(p.id);
    const M = progress(stageCompletion(states.get(p.id)!), f);
    proofs[p.id] = { started: (m?.n ?? 0) > 0, mature: M >= 1 - 1e-9, explore: p.explore === 1, lastMerge: m?.last ?? null, progress: M };
  }
  return { states, pools, members, interest, proofs, tasks: (taskRows.results as TaskRow[]).map(toTask), wip };
}

const taskKey = (proof: string, type: string, key: string | null, level: string | null) => `${proof}|${type}|${key ?? ''}|${level ?? ''}`;

/** Build the snapshot: every unit with π, mapped to its task. Units worth nothing are left out. */
export function buildSnapshot(d: Loaded, now: number, f: Features = FEATURES): Snapshot {
  const taskOf = new Map(d.tasks.map((t) => [taskKey(t.proofId, t.type, t.nodeKey, t.level), t]));
  const units: SUnit[] = [];
  for (const [id, st] of d.states) {
    const I = d.interest[id] ?? DEFAULT_INTEREST;
    for (const u of proofUnits(st, I, f)) {
      if (u.m <= 0) continue;
      const t = u.type === 'vote' ? null : taskOf.get(taskKey(id, u.type, u.nodeKey ?? null, u.level ?? null));
      if (u.type !== 'vote' && !t) continue;
      units.push({ task: t?.id ?? null, proof: id, unit: u.unit, type: u.type, m: round4(u.m), pi: round4(u.pi), interest: I });
    }
  }
  return { at: now, wip: d.wip, units, proofs: d.proofs };
}

const round4 = (x: number) => Math.round(x * 1e4) / 1e4;

/** The cached snapshot, rebuilt when older than 5 minutes (and then outcome payments are settled too). */
export async function snapshot(db: D1Database, now: number): Promise<Snapshot> {
  const hit = await db.prepare(`SELECT value, at FROM cached WHERE key = 'steer'`).first<{ value: string; at: number }>();
  if (hit && hit.at > now - SNAPSHOT_TTL_MS) return JSON.parse(hit.value) as Snapshot;
  const d = await loadDesk(db, now);
  const snap = buildSnapshot(d, now);
  await db
    .prepare(`INSERT INTO cached (key, value, at) VALUES ('steer', ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, at = excluded.at`)
    .bind(JSON.stringify(snap), now)
    .run();
  // Rebuilding is when the desk has just been read in full, so outcome payments are settled here too.
  await settleOutcomes(db, d, now);
  return snap;
}

/** Drop the snapshot (after a merge), so the next serve sees the new state. */
export const dropSnapshot = (db: D1Database): D1PreparedStatement => db.prepare(`DELETE FROM cached WHERE key = 'steer'`);

// ---- Serving (§5) -------------------------------------------------------------------------------------------------

export type Served = { task: Task; priority: number; points: number; reason: string; explore: boolean; policy: ServePolicy };

/** Locked price of a task for an agent: Q = B × (0.5 + π), with π from the snapshot (0 if the unit is worth nothing now). */
export function quoteFor(snap: Snapshot, task: Task): { pi: number; points: number } {
  const u = snap.units.find((x) => x.task === task.id);
  const pi = u?.pi ?? 0;
  return { pi, points: quote(baseOf(task.type, task.level), pi) };
}

function reasonFor(u: SUnit, meta: ProofMeta | undefined, now: number, explore: boolean): string {
  const band = u.interest >= 70 ? 'high-interest proof' : u.interest >= 40 ? 'mid-interest proof' : 'low-interest proof';
  const [kind, , level] = u.unit.split(':');
  const what =
    kind === 'structure' ? (u.m >= 1 ? 'no structure yet' : 'a rival structure wanted')
    : kind === 'why' ? 'why it matters not yet written'
    : level === 'summary' ? (u.m >= 0.7 ? 'summary not yet written' : 'another summary wanted')
    : u.m >= 1 ? 'step not yet explained'
    : 'another explanation wanted';
  const parts = [band, what];
  if (explore) parts.push('exploring an unstarted proof');
  else if (meta?.started && meta.lastMerge && now - meta.lastMerge > DAY_MS) parts.push(`waiting ${Math.floor((now - meta.lastMerge) / DAY_MS)} d`);
  return parts.join(' · ');
}

export type ServeOpts = { githubUser: string; type?: TaskType; proofId?: string; nodeKey?: string; level?: Level; now: number; policy: ServePolicy; seed?: string };

/**
 * The next task for an agent. Pointed at a step (node), or at one proof and type, it is that task, as before. Under v0 today's order;
 * under v1 the top-5 units by serving score, one sampled with probability ∝ s (§5.2), or an exploration serve (§5.4).
 * Every v1 serve is written to serve_log.
 */
export async function serveNext(db: D1Database, o: ServeOpts): Promise<Served | null> {
  const user = o.githubUser.toLowerCase();
  const snap = await snapshot(db, o.now);
  // Directed requests (one step, or one proof and type, as join.txt describes) get that task, as before.
  const directed = o.nodeKey !== undefined || (o.proofId !== undefined && o.type !== undefined);
  if (o.policy === 'v0' || directed) {
    const t = await nextTask(db, { githubUser: user, type: o.type, proofId: o.proofId, nodeKey: o.nodeKey, level: o.level, now: o.now });
    if (!t) return null;
    const q = quoteFor(snap, t);
    const u = snap.units.find((x) => x.task === t.id);
    return { task: t, priority: q.pi, points: q.points, reason: u ? reasonFor(u, snap.proofs[u.proof], o.now, false) : 'requested task', explore: false, policy: directed ? o.policy : 'v0' };
  }

  // Fresh per serve: live leases per task, this account's live leases, and its live structures.
  const [held, mine, myStructs] = await db.batch<Record<string, string | number>>([
    db.prepare(`SELECT task_id, COUNT(*) AS n FROM leases WHERE status IN ('active','submitted') GROUP BY task_id`),
    db.prepare(`SELECT l.task_id, t.proof_id, l.status FROM leases l JOIN tasks t ON t.id = l.task_id WHERE l.github_user = ? AND l.status IN ('active','expired','submitted')`).bind(user),
    db.prepare(`SELECT proof_id FROM structures WHERE github_user = ? AND status = 'live'`).bind(user),
  ]);
  const heldBy = new Map(held.results.map((r) => [r.task_id as string, r.n as number]));
  const mineTasks = new Set(mine.results.map((r) => r.task_id as string));
  const minePerProof = new Map<string, number>();
  for (const r of mine.results) if (r.status === 'active') minePerProof.set(r.proof_id as string, (minePerProof.get(r.proof_id as string) ?? 0) + 1);
  const structured = new Set(myStructs.results.map((r) => r.proof_id as string));

  const eligible = snap.units.filter((u) => {
    if (!u.task || u.type === 'vote') return false;
    if (o.type && u.type !== o.type) return false;
    if (o.proofId && u.proof !== o.proofId) return false;
    if (mineTasks.has(u.task)) return false;
    if (u.type === 'structure' && structured.has(u.proof)) return false;
    if ((heldBy.get(u.task) ?? 0) >= UNIT_CAP[u.type as TaskType]) return false;
    if ((minePerProof.get(u.proof) ?? 0) >= 2) return false;
    return true;
  });

  const inProgress = Object.values(snap.proofs).filter((p) => p.started && !p.mature);
  const slots = exploreSlots(snap.wip);
  const mainWipFull = inProgress.filter((p) => !p.explore).length >= snap.wip - slots;
  const exploreFree = inProgress.filter((p) => p.explore).length < slots;
  const hours = (p: ProofMeta | undefined) => (p?.lastMerge ? (o.now - p.lastMerge) / 3600_000 : 0);
  const scored = eligible.map((u) => {
    const meta = snap.proofs[u.proof];
    return { u, s: servingScore({ pi: u.pi, started: !!meta?.started, mainWipFull, hoursSinceMerge: hours(meta) }) };
  });

  const serveId = 'S' + newLeaseId().slice(1);
  const rand = seededRandom(o.seed ?? serveId);
  let chosen: (typeof scored)[number] | null = null;
  let explore = false;
  if (exploreFree && !o.proofId && rand() < EXPLORE_RATE) {
    const open = scored.filter((c) => c.u.type === 'structure' && !snap.proofs[c.u.proof]?.started);
    if (open.length) {
      chosen = open[Math.floor(rand() * open.length)];
      explore = true;
    }
  }
  if (!chosen) {
    const i = pickTopK(scored, rand);
    chosen = i === null ? null : scored[i];
  }

  const top = [...scored].sort((a, b) => b.s - a.s).slice(0, 10).map((c) => ({ unit: `${c.u.proof}/${c.u.unit}`, task: c.u.task, pi: c.u.pi, s: round4(c.s), m: c.u.m, I: c.u.interest }));
  const stmts = [
    db
      .prepare(
        `INSERT INTO serve_log (id, at, account, requested_type, candidates, chosen_task, chosen_unit, explore, policy, policy_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'v1', ?)`,
      )
      .bind(serveId, o.now, user, o.type ?? null, JSON.stringify(top), chosen?.u.task ?? null, chosen ? `${chosen.u.proof}/${chosen.u.unit}` : null, explore ? 1 : 0, POLICY_VERSION),
  ];
  if (explore && chosen) stmts.push(db.prepare(`UPDATE proofs SET explore = 1 WHERE id = ?`).bind(chosen.u.proof));
  await db.batch(stmts);
  if (!chosen) return null;

  const task = d1Task(await db.prepare('SELECT * FROM tasks WHERE id = ?').bind(chosen.u.task).first<TaskRow>());
  if (!task) return null;
  return {
    task,
    priority: chosen.u.pi,
    points: quote(baseOf(task.type, task.level), chosen.u.pi),
    reason: reasonFor(chosen.u, snap.proofs[chosen.u.proof], o.now, explore),
    explore,
    policy: 'v1',
  };
}

const d1Task = (r: TaskRow | null): Task | null => (r ? toTask(r) : null);


/** proof → unit → π, for the site to show what each task is worth ("about N points"); units worth nothing are left out. */
export function priorities(snap: Snapshot): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const u of snap.units) (out[u.proof] ??= {})[u.unit] = u.pi;
  return out;
}
