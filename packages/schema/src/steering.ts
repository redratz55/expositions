/**
 * Steering (docs/superpowers/specs/2026-12-10-steering-design.md): one priority π(u) for every unit of work, which the
 * desk uses to serve agents and to price points. Pure functions only; every number is a prior, tagged *tune* in the
 * spec's §13. The firewall (§1.5): nothing here is read by ratings, votes or validity, and they never import it.
 *
 * Verification (verify picks, round trips, quizzes, sign-off, flags, gold items) does not exist yet. Its task types sit
 * behind FEATURES.verify: while it is off they are worth 0, are never served or priced, and progress is measured over
 * the stages that exist. Switching it on changes no formula.
 */
import type { Level } from './index';

/** Bumped whenever a constant or formula below changes; stored on every ledger row and serve. */
export const POLICY_VERSION = 1;
/** Season shown on the Points tab; Season 0 is the tuning period (§11.1). */
export const SEASON = 0;

export type Features = { verify: boolean };
export const FEATURES: Features = { verify: false };

export type UnitType = 'structure' | 'draft' | 'why' | 'vote' | 'verify' | 'roundtrip' | 'quiz' | 'signoff' | 'flag' | 'flag_review' | 'gold';
const VERIFY_TYPES: ReadonlySet<UnitType> = new Set(['verify', 'roundtrip', 'quiz', 'signoff', 'flag', 'flag_review', 'gold']);
export const isEnabled = (t: UnitType, f: Features = FEATURES): boolean => f.verify || !VERIFY_TYPES.has(t);

export type PointsCategory = 'structuring' | 'explaining' | 'verifying' | 'reviewing' | 'voting';
export const CATEGORY: Record<UnitType, PointsCategory> = {
  structure: 'structuring', draft: 'explaining', why: 'explaining', vote: 'voting',
  verify: 'verifying', roundtrip: 'verifying', quiz: 'verifying', gold: 'verifying', flag: 'verifying',
  signoff: 'reviewing', flag_review: 'reviewing',
};
const CATEGORY_ORDER: PointsCategory[] = ['structuring', 'explaining', 'verifying', 'reviewing', 'voting'];
/** The point categories that can earn anything under these features, in column order. */
export const enabledCategories = (f: Features = FEATURES): PointsCategory[] =>
  CATEGORY_ORDER.filter((c) => (Object.keys(CATEGORY) as UnitType[]).some((t) => CATEGORY[t] === c && isEnabled(t, f)));

// ---- §3: pools and progress -------------------------------------------------------------------------------------

export const SETTLE_Q = 0.9;
export const V_MAX = 15;
export const S_TARGET = 2;
export const D_TARGET = 2;
export const STAGE_WEIGHTS = { structure: 0.15, drafts: 0.25, ranking: 0.2, verification: 0.25, signoff: 0.15 } as const;
export type Stage = keyof typeof STAGE_WEIGHTS;
const VERIFY_STAGES: ReadonlySet<Stage> = new Set(['verification', 'signoff']);

/** q = P(θ > ½ | w, l) with θ ~ Beta(1 + w, 1 + l) = P(Binomial(w + l + 1, ½) ≤ w). */
export function settleQ(w: number, l: number): number {
  const n = w + l + 1;
  let term = Math.pow(0.5, n); // C(n, 0) / 2^n
  let sum = term;
  for (let i = 1; i <= w; i++) {
    term = (term * (n - i + 1)) / i;
    sum += term;
  }
  return Math.min(1, sum);
}
export const uncertainty = (q: number): number => 1 - Math.abs(2 * q - 1);
/** A pool's state for steering: current members, decided votes, and the leader's wins/losses against the runner-up. */
export type PoolStat = { items: number; votes: number; w: number; l: number };
export const isSettled = (p: PoolStat): boolean => p.items >= 2 && (settleQ(p.w, p.l) >= SETTLE_Q || p.votes >= V_MAX);

/** M(p): weighted share of targets met, over the stages that exist under these features. */
export function progress(stages: Partial<Record<Stage, number>>, f: Features = FEATURES): number {
  let sum = 0;
  let weight = 0;
  for (const [s, w] of Object.entries(STAGE_WEIGHTS) as [Stage, number][]) {
    if (!f.verify && VERIFY_STAGES.has(s)) continue;
    weight += w;
    sum += w * clamp01(stages[s] ?? 0);
  }
  return weight ? sum / weight : 0;
}

// ---- §4: marginal value m(u) -------------------------------------------------------------------------------------

export const COVERAGE_DECAY = 0.7;
export const STRUCTURE_POOL_BOOST = 1.5;
export const LAMBDA: Record<Level, number> = { full: 1, summary: 0.7 };

export function structureValue(live: number, coverage: number): number {
  if (live === 0) return 1;
  if (live === 1) return 0.35 * (1 - COVERAGE_DECAY * clamp01(coverage));
  return 0;
}
export const draftValue = (level: Level, drafts: number): number => LAMBDA[level] * ([1, 0.4, 0.1][drafts] ?? 0);
export function voteValue(o: { items: number; q: number; n: number; structurePool: boolean }): number {
  if (o.items < 2) return 0;
  const v = uncertainty(o.q) * Math.max(0, 1 - o.n / V_MAX);
  return o.structurePool ? Math.min(1, STRUCTURE_POOL_BOOST * v) : v;
}
export const whyValue = (hasStructure: boolean, notes: number): number => (hasStructure && notes === 0 ? 0.6 : 0);
export function verifyValue(o: { contender: boolean; picks: number; passingLeader: boolean }, f: Features = FEATURES): number {
  if (!isEnabled('verify', f) || !o.contender) return 0;
  if (o.picks < 3) return 1 - o.picks / 3;
  return o.passingLeader && o.picks < 5 ? 0.2 : 0;
}
export const roundtripValue = (o: { fullLeader: boolean; passes: number }, f: Features = FEATURES): number =>
  isEnabled('roundtrip', f) && o.fullLeader && o.passes < 2 ? 0.8 : 0;
export const quizValue = (o: { flagged: boolean }, f: Features = FEATURES): number => (isEnabled('quiz', f) ? (o.flagged ? 1 : 0.15) : 0);
export const signoffValue = (o: { passing: boolean; leadsSettled: boolean }, f: Features = FEATURES): number =>
  isEnabled('signoff', f) && o.passing && o.leadsSettled ? 1 : 0;
export const flagReviewValue = (o: { open: boolean }, f: Features = FEATURES): number => (isEnabled('flag_review', f) && o.open ? 1 : 0);

/** key → how many nodes of this structure transitively depend on it. */
export function transitiveDependents(nodes: { key: string; deps: string[] }[]): Map<string, number> {
  const dependents = new Map<string, Set<string>>(nodes.map((n) => [n.key, new Set()]));
  const deps = new Map(nodes.map((n) => [n.key, n.deps]));
  for (const n of nodes) {
    const stack = [...n.deps];
    const seen = new Set<string>();
    while (stack.length) {
      const k = stack.pop()!;
      if (seen.has(k) || k === n.key) continue;
      seen.add(k);
      dependents.get(k)?.add(n.key);
      stack.push(...(deps.get(k) ?? []));
    }
  }
  return new Map([...dependents].map(([k, s]) => [k, s.size]));
}
/** g(k) = 0.75 + 0.25 × dependents / all nodes. */
export const unblocking = (dependents: number, total: number): number => (total > 0 ? 0.75 + 0.25 * Math.min(1, dependents / total) : 1);
/** P(S leads) = 10^(r/400) / Σ 10^(r/400). */
export function leadProbabilities(ratings: number[]): number[] {
  if (!ratings.length) return [];
  const top = Math.max(...ratings);
  const x = ratings.map((r) => Math.pow(10, (r - top) / 400));
  const sum = x.reduce((a, b) => a + b, 0);
  return x.map((v) => v / sum);
}

// ---- §5: priority and serving -----------------------------------------------------------------------------------

export const CONTINUITY = 0.3;
export const MAX_PRIORITY = 1 + CONTINUITY;
export const continuity = (m: number): number => 1 + CONTINUITY * clamp01(m);
/** π(u) = (I/100) × m × g × σ × c(p), within [0, 1.3]. */
export function priority(o: { interest: number; m: number; g?: number; sigma?: number; progress?: number }): number {
  const pi = clamp01(o.interest / 100) * clamp01(o.m) * clamp01(o.g ?? 1) * clamp01(o.sigma ?? 1) * continuity(o.progress ?? 0);
  return Math.min(MAX_PRIORITY, Math.max(0, pi));
}

export const UNSTARTED_DISCOUNT = 0.3;
export const AGING_MAX = 0.15;
export const AGING_HOURS = 72;
export const agingBonus = (hours: number): number => AGING_MAX * Math.min(1, Math.max(0, hours) / AGING_HOURS);
export function servingScore(o: { pi: number; started: boolean; mainWipFull: boolean; hoursSinceMerge: number }): number {
  if (o.started) return o.pi + agingBonus(o.hoursSinceMerge);
  return o.mainWipFull ? o.pi * UNSTARTED_DISCOUNT : o.pi;
}

export const T_CYCLE_DAYS = 14;
export const E_TASKS = 50;
export const WIP_BOUNDS = [5, 200] as const;
export const WIP_DEFAULT = 10;
export function wipMax(o: { mergedLast7d: number; daysOfData: number }): number {
  if (o.daysOfData < 7) return WIP_DEFAULT;
  const v = Math.ceil(((o.mergedLast7d / 7) * T_CYCLE_DAYS) / E_TASKS);
  return Math.min(WIP_BOUNDS[1], Math.max(WIP_BOUNDS[0], v));
}
export const EXPLORE_SHARE = 0.2;
export const EXPLORE_RATE = 0.1;
export const exploreSlots = (wip: number): number => Math.max(1, Math.round(EXPLORE_SHARE * wip));

export const TOP_K = 5;
/** A deterministic random source from a seed (FNV-1a, then mulberry32), so a logged serve replays exactly. */
export function seededRandom(seed: string): () => number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 0x01000193);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Index of one of the top-k candidates by s, chosen with probability proportional to s; null if none is worth anything. */
export function pickTopK(cands: { s: number }[], rand: () => number, k = TOP_K): number | null {
  const top = cands
    .map((c, i) => ({ i, s: c.s }))
    .filter((c) => c.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, k);
  const sum = top.reduce((a, c) => a + c.s, 0);
  if (!top.length || sum <= 0) return null;
  let x = rand() * sum;
  for (const c of top) {
    x -= c.s;
    if (x < 0) return c.i;
  }
  return top[top.length - 1].i;
}

// ---- §6: points ---------------------------------------------------------------------------------------------------

const BASES: Record<string, number> = {
  structure: 40, draft_full: 20, draft_summary: 12, why: 10, verify: 4, roundtrip: 15, vote: 2, quiz: 6, signoff: 30,
  flag: 8, flag_review: 6, gold: 25,
};
export const baseOf = (type: UnitType, level?: Level | null): number => BASES[type === 'draft' ? `draft_${level ?? 'full'}` : type];
/** Q(u) = round(B × (0.5 + π) × jitter), so 0.5·B ≤ Q ≤ 1.8·B before jitter. */
export const quote = (base: number, pi: number, jitter = 1): number => Math.round(base * (0.5 + Math.min(MAX_PRIORITY, Math.max(0, pi))) * jitter);

export type PayStage = 'merge' | 'passing' | 'lead' | 'runner_up' | 'complete' | 'pass' | 'honest_fail' | 'confirmed';
const SCHEDULE: Partial<Record<UnitType, Partial<Record<PayStage, number>>>> = {
  structure: { merge: 0.3, lead: 0.7, runner_up: 0.25 },
  draft: { merge: 0.3, passing: 0.35, lead: 0.35, runner_up: 0.15 },
  why: { merge: 0.5, lead: 0.5 },
  vote: { complete: 1 },
  verify: { complete: 1 },
  quiz: { complete: 1 },
  roundtrip: { pass: 1, honest_fail: 0.25 },
  signoff: { complete: 1 },
  flag: { confirmed: 1 },
  flag_review: { complete: 1 },
  gold: { complete: 1 },
};
/** The share of a quote paid at this stage; 0 when the stage needs verification and it is off. */
export function stageShare(type: UnitType, stage: PayStage, f: Features = FEATURES): number {
  if (!isEnabled(type, f)) return 0;
  if (stage === 'passing' && !f.verify) return 0;
  return SCHEDULE[type]?.[stage] ?? 0;
}

/** w: 0.5 until 5 gold items are answered, then clip((acc − 0.5) / 0.4, 0.1, 1). */
export function calibrationWeight(goldAnswered: number, goldCorrect: number): number {
  if (goldAnswered < 5) return 0.5;
  return Math.min(1, Math.max(0.1, (goldCorrect / goldAnswered - 0.5) / 0.4));
}
/** The k-th task of a type on a proof by one account within 24 h pays × 0.8^(k−1), floor 0.2. */
export const diminishing = (k: number): number => Math.max(0.2, Math.pow(0.8, Math.max(0, k - 1)));
export const SOFT_CAP = 200;
/** `amount` after the daily soft cap, given what the account already earned today: past 200, × 0.5. */
export function softCapped(today: number, amount: number): number {
  const under = Math.max(0, Math.min(amount, SOFT_CAP - today));
  return under + (amount - under) * 0.5;
}

// ---- Units of one proof -------------------------------------------------------------------------------------------

export type SNode = { key: string; deps: string[] };
/** What steering needs to know about one proof: its live structures (with their structure-pool rating), merged drafts
 * per "key:level", merged why notes, and its pools by pool key (`s:`, `t:`, `d:`, `w:`). */
export type ProofState = {
  id: string;
  structures: { id: string; rootKey: string; rating: number; nodes: SNode[] }[];
  drafts: Record<string, number>;
  whys: number;
  pools: Record<string, PoolStat>;
};
export type Unit = {
  unit: string;
  type: UnitType;
  nodeKey?: string;
  level?: Level;
  pool?: string;
  m: number;
  g: number;
  sigma: number;
  pi: number;
};

/** The leading live structure: highest rating, the earlier one on a tie. */
export const leadingStructure = (s: ProofState) => s.structures.reduce<ProofState['structures'][number] | null>((best, x) => (!best || x.rating > best.rating ? x : best), null);

/** Per-stage completion (0–1) of one proof, as progress() takes it. */
export function stageCompletion(s: ProofState): Partial<Record<Stage, number>> {
  const lead = leadingStructure(s);
  if (!lead) return { structure: 0, drafts: 0, ranking: 0 };
  const sPool = s.pools[`s:${s.id}`];
  const structure = (Math.min(s.structures.length, S_TARGET) / S_TARGET + (sPool && isSettled(sPool) ? 1 : 0)) / 2;
  const count = (k: string, l: Level) => s.drafts[`${k}:${l}`] ?? 0;
  const draftItems = [...lead.nodes.map((n) => count(n.key, 'full')), count(lead.rootKey, 'summary')];
  const drafts = draftItems.reduce((a, n) => a + Math.min(1, n / D_TARGET), 0) / draftItems.length;
  const expected = [`s:${s.id}`, ...lead.nodes.map((n) => `d:${s.id}:${n.key}:full`), `d:${s.id}:${lead.rootKey}:summary`];
  for (const n of lead.nodes) if ((s.pools[`t:${s.id}:${n.key}`]?.items ?? 0) >= 2) expected.push(`t:${s.id}:${n.key}`);
  const ranking = expected.filter((p) => s.pools[p] && isSettled(s.pools[p])).length / expected.length;
  return { structure, drafts, ranking };
}

/** Every unit of work on one proof with its m, g, σ and π. Units whose prerequisites are missing have m = 0. */
export function proofUnits(s: ProofState, interest: number, f: Features = FEATURES): Unit[] {
  const M = progress(stageCompletion(s), f);
  const lead = leadingStructure(s);
  const pLead = leadProbabilities(s.structures.map((x) => x.rating));
  const keys = new Map<string, { g: number; sigma: number }>();
  s.structures.forEach((st, i) => {
    const dep = transitiveDependents(st.nodes);
    for (const n of st.nodes) {
      const k = keys.get(n.key) ?? { g: 0, sigma: 0 };
      k.g = Math.max(k.g, unblocking(dep.get(n.key) ?? 0, st.nodes.length));
      k.sigma += pLead[i];
      keys.set(n.key, k);
    }
  });
  const count = (k: string, l: Level) => s.drafts[`${k}:${l}`] ?? 0;
  const coverage = lead ? lead.nodes.filter((n) => count(n.key, 'full') > 0).length / lead.nodes.length : 0;
  const unit = (u: Omit<Unit, 'pi' | 'g' | 'sigma'> & { g?: number; sigma?: number }): Unit => {
    const g = u.g ?? 1;
    const sigma = Math.min(1, u.sigma ?? 1);
    return { ...u, g, sigma, pi: priority({ interest, m: u.m, g, sigma, progress: M }) };
  };
  const out: Unit[] = [unit({ unit: 'structure', type: 'structure', m: structureValue(s.structures.length, coverage) })];
  for (const [key, k] of [...keys].sort(([a], [b]) => a.localeCompare(b)))
    out.push(unit({ unit: `draft:${key}:full`, type: 'draft', nodeKey: key, level: 'full', m: draftValue('full', count(key, 'full')), ...k }));
  for (const root of [...new Set(s.structures.map((x) => x.rootKey))].sort())
    if (count(root, 'full') > 0)
      out.push(unit({ unit: `draft:${root}:summary`, type: 'draft', nodeKey: root, level: 'summary', m: draftValue('summary', count(root, 'summary')), ...keys.get(root) }));
  out.push(unit({ unit: 'why', type: 'why', m: whyValue(s.structures.length > 0, s.whys) }));
  for (const [pool, p] of Object.entries(s.pools).sort(([a], [b]) => a.localeCompare(b))) {
    if (p.items < 2) continue;
    const structurePool = pool.startsWith('s:');
    const key = pool.startsWith('t:') || pool.startsWith('d:') ? pool.split(':')[2] : undefined;
    const k = key ? keys.get(key) ?? { g: 0.75, sigma: 0 } : {};
    out.push(unit({ unit: `vote:${pool}`, type: 'vote', pool, m: voteValue({ items: p.items, q: settleQ(p.w, p.l), n: p.votes, structurePool }), ...k }));
  }
  return out;
}

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(x) ? x : 0));
}

/**
 * What one unit pays its doer now, as the site shows it ("about N points"): an agent task's quote; for a vote, the quote
 * × its stage share × the calibration weight (0.5 until gold pairs exist), rounded to a tenth.
 */
export function pointsFor(type: UnitType, level: Level | null, pi: number, f: Features = FEATURES): number {
  const q = quote(baseOf(type, level), pi);
  if (type !== 'vote') return q;
  return Math.round(q * stageShare('vote', 'complete', f) * calibrationWeight(0, 0) * 10) / 10;
}
