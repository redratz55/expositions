/**
 * How much a proof is worth explaining: computation share, tangle and the interest score.
 *
 * Spec: docs/superpowers/specs/2026-12-10-proof-value-scoring-design.md
 * (supersedes the score in docs/superpowers/specs/2026-12-09-interest-ranking-design.md).
 *
 * Everything here is pure: the site computes it at build time from original.lean, declarations.json,
 * source.json attention and the desk's want counts.
 */
import { z } from 'zod';

// ---------------------------------------------------------------- data

const count = z.number().int().min(0);
/** How well known a problem is, copied by sync from LeftToSolve's catalogue into source.json. */
export const Attention = z.object({
  /** 0–100: LeftToSolve's own fame, or its formula (sync/src/attention.ts). */
  fame: z.number().int().min(0).max(100),
  /** The catalogue's source name, e.g. "Open Problem Garden". */
  source: z.string().min(1).max(120).optional(),
  prize: z.string().min(1).max(200).optional(),
  /** Open Problem Garden importance stars. */
  stars: z.number().min(0).max(5).optional(),
  cites: count.optional(),
  forumPosts: count.optional(),
  erdosState: z.string().min(1).max(120).optional(),
  /** MathOverflow question signals (long-tail catalogue). */
  mo: z.object({ score: z.number().int(), views: count, answers: count, asked: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).optional(),
});
export type Attention = z.infer<typeof Attention>;

/** Most entries content/featured.json may list. */
export const MAX_FEATURED = 20;
/** content/featured.json: the owner's picks, in display order. */
export const Featured = z.object({
  featured: z.array(z.object({ id: z.string().min(1).max(200), note: z.string().min(1).max(280).optional() })).max(MAX_FEATURED),
});
export type Featured = z.infer<typeof Featured>;

/** Tactics that settle goals by computation. A proof made mostly of these has little idea to explain. */
export const COMPUTE_TACTICS = ['decide', 'native_decide', 'norm_num', 'omega', 'interval_cases', 'fin_cases', 'simp_arith'] as const;
/** "Mostly computation" label threshold. */
export const MOSTLY_COMPUTATION = 0.3;

/** Tactics that split a goal into cases the reader has to track. Computation splits are left out on purpose. */
export const BRANCH_TACTICS = ['cases', "cases'", 'rcases', 'split_ifs', 'by_cases', 'induction', "induction'", 'match'] as const;
/** Automation that closes a step without showing why. Computation tactics are left out on purpose. */
export const OPAQUE_TACTICS = ['aesop', 'nlinarith', 'polyrith', 'positivity', 'tauto', 'grind', 'simp_all'] as const;
/** A `simp` call with at least this many lemmas counts as opaque. */
export const LONG_SIMP = 5;

/** Weights of the tangle signals. They sum to 1. */
export const TANGLE_WEIGHTS = { depth: 0.35, branchPer100: 0.3, opaqueShare: 0.2, opaqueNames: 0.15 } as const;
/** Tangle used when a proof has no score (no original.lean). Also the percentile of an unknown signal. */
export const NEUTRAL_TANGLE = 0.5;
/** A signal at or above this percentile is named on the proof page. */
export const TAG_PERCENTILE = 0.8;
const TAG_TEXT: Record<keyof TangleRaw, string> = {
  depth: 'deeply nested',
  branchPer100: 'many case splits',
  opaqueShare: 'heavy automation',
  opaqueNames: 'cryptic names',
};

/** Interest score weights. They sum to 1, so the score is at most 100. */
export const INTEREST_WEIGHTS = { attention: 0.6, tangle: 0.1, synergy: 0.1, demand: 0.2 } as const;
/** Fame when LeftToSolve's catalogue doesn't list the problem. */
export const DEFAULT_FAME = 50;
/** Wants at which demand is full: log2(1 + 15) / 4 = 1. */
export const FULL_DEMAND_WANTS = 15;

// ---------------------------------------------------------------- reading Lean

/** Code lines of a Lean file: block comments, line comments and blank lines removed, each line trimmed. */
export function leanCode(text: string): string[] {
  return text
    .replace(/\/-[\s\S]*?-\//g, '')
    .split('\n')
    .map((l) => l.replace(/--.*$/, '').trim())
    .filter(Boolean);
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Whole-word match that also refuses dotted names (`Nat.decide`) and primes (`decide'`). */
const wordRe = (words: readonly string[]) => new RegExp(`(?<![\\w.'])(?:${words.map(escape).join('|')})(?![\\w'])`);
const COMPUTE_RE = wordRe(COMPUTE_TACTICS);
const BRANCH_RE = wordRe(BRANCH_TACTICS);
const OPAQUE_RE = wordRe(OPAQUE_TACTICS);
const SIMP_LIST_RE = /(?<![\w.'])simp(?:_all)?(?:\s+only)?\s*\[([^\]]*)\]/g;

function longSimp(line: string): boolean {
  for (const m of line.matchAll(SIMP_LIST_RE)) {
    if (m[1].split(',').filter((s) => s.trim()).length >= LONG_SIMP) return true;
  }
  return false;
}

/** Share of code lines that use a computation tactic. Null without a file; 0 for a file with no code. */
export function computeShare(text: string | null): number | null {
  if (text === null) return null;
  const code = leanCode(text);
  if (code.length === 0) return 0;
  return code.filter((l) => COMPUTE_RE.test(l)).length / code.length;
}

// ---------------------------------------------------------------- declarations

export type DeclGraph = { root: string; nodes: { id: string; deps: string[] }[] };

function reachable(g: DeclGraph): Set<string> {
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  const seen = new Set<string>();
  const stack = byId.has(g.root) ? [g.root] : [];
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const d of byId.get(id)!.deps) if (byId.has(d) && !seen.has(d)) stack.push(d);
  }
  return seen;
}

/**
 * Longest chain of local dependencies below the root, in edges. Dependencies that aren't declarations of this
 * proof (Mathlib, the statement file) are ignored. A cycle can't extend a chain. 0 when the root is missing.
 */
export function dependencyDepth(g: DeclGraph): number {
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  if (!byId.has(g.root)) return 0;
  const onPath = new Set<string>();
  const memo = new Map<string, number>();
  const visit = (id: string): number => {
    const known = memo.get(id);
    if (known !== undefined) return known;
    onPath.add(id);
    let best = 0;
    for (const d of byId.get(id)!.deps) {
      if (!byId.has(d) || onPath.has(d)) continue;
      best = Math.max(best, 1 + visit(d));
    }
    onPath.delete(id);
    // Lean declarations can't depend on each other in a cycle (mutual blocks aside); the onPath guard only
    // keeps malformed input from looping. Memoizing is exact for the acyclic case.
    memo.set(id, best);
    return best;
  };
  return visit(g.root);
}

const OPAQUE_NAME_RES = [
  /^[a-z]{1,3}\d+$/i, // Q6, h3, sm2, L12
  /^(aux|key|helper|claim|lem|step|part|this)([_'\d].*)?$/i, // aux, key_lemma, step4
  /^_/, // _private, _proof_2
  /^(match|proof|eq)_\d+$/, // compiler-generated
];

/** A declaration name that tells a reader nothing about what it says. Judged on the last dotted segment. */
export function isOpaqueName(id: string): boolean {
  const last = id.split('.').pop() ?? id;
  return OPAQUE_NAME_RES.some((re) => re.test(last));
}

// ---------------------------------------------------------------- tangle

/** Raw tangle signals of one proof. Null fields are unknown (no declarations.json). */
export type TangleRaw = {
  /** Longest local dependency chain below the root. */
  depth: number | null;
  /** Code lines with a case split, per 100 code lines. */
  branchPer100: number;
  /** Share of code lines using opaque automation or a long simp list. */
  opaqueShare: number;
  /** Share of reachable non-root declarations with opaque names. */
  opaqueNames: number | null;
};

/** Raw tangle signals from original.lean and, when present, declarations.json. Null without a file. */
export function tangleRaw(text: string | null, decls: DeclGraph | null): TangleRaw | null {
  if (text === null) return null;
  const code = leanCode(text);
  const n = code.length;
  const branch = code.filter((l) => BRANCH_RE.test(l)).length;
  const opaque = code.filter((l) => OPAQUE_RE.test(l) || longSimp(l)).length;
  let opaqueNames: number | null = null;
  if (decls) {
    const named = [...reachable(decls)].filter((id) => id !== decls.root);
    opaqueNames = named.length ? named.filter(isOpaqueName).length / named.length : null;
  }
  return {
    depth: decls ? dependencyDepth(decls) : null,
    branchPer100: n ? (100 * branch) / n : 0,
    opaqueShare: n ? opaque / n : 0,
    opaqueNames,
  };
}

/** Share of `sorted` below x, plus half the ties. 0..1. */
function percentile(x: number, sorted: number[]): number {
  if (sorted.length === 0) return NEUTRAL_TANGLE;
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  const below = lo;
  let end = lo;
  while (end < sorted.length && sorted[end] === x) end++;
  return (below + 0.5 * (end - below)) / sorted.length;
}

export type TangleScore = { score: number; tags: string[] };

/**
 * Tangle of every proof, 0..1: the weighted percentile of each raw signal across all proofs given. Percentiles
 * keep one outlier from stretching the scale. An unknown signal counts as the middle. A proof without a file
 * stays null. Tags name the signals at or above the 80th percentile, for the "Why it ranks here" line.
 */
export function tangleScores(raws: Record<string, TangleRaw | null>): Record<string, TangleScore | null> {
  const keys = Object.keys(TANGLE_WEIGHTS) as (keyof TangleRaw)[];
  const sorted = {} as Record<keyof TangleRaw, number[]>;
  for (const k of keys) {
    sorted[k] = Object.values(raws)
      .map((r) => r?.[k])
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
      .sort((a, b) => a - b);
  }
  const out: Record<string, TangleScore | null> = {};
  for (const [id, raw] of Object.entries(raws)) {
    if (!raw) {
      out[id] = null;
      continue;
    }
    let score = 0;
    const tags: string[] = [];
    for (const k of keys) {
      const v = raw[k];
      const p = typeof v === 'number' && Number.isFinite(v) ? percentile(v, sorted[k]) : NEUTRAL_TANGLE;
      score += TANGLE_WEIGHTS[k] * p;
      if (typeof v === 'number' && p >= TAG_PERCENTILE) tags.push(TAG_TEXT[k]);
    }
    out[id] = { score: Math.min(1, Math.max(0, score)), tags };
  }
  return out;
}

// ---------------------------------------------------------------- interest

export type InterestInput = {
  /** 0–100 from source.json attention. Default 50. Values outside are clamped. */
  fame?: number;
  /** 0–1. Null or missing counts as 0. */
  computeShare: number | null;
  /** 0–1 from tangleScores. Null or missing counts as the middle. */
  tangle?: number | null;
  /** "Want this explained" count. */
  wants: number;
};

export type InterestScore = {
  /** 0–100, rounded. */
  score: number;
  /** Points each term contributes, before rounding. They sum to the score. */
  parts: { attention: number; tangle: number; synergy: number; demand: number };
};

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/**
 * interest = round(100 × [0.60·A + 0.10·T + 0.10·A·T + 0.20·D])
 *   A = (fame / 100) × (1 − 0.5 × computeShare)
 *   T = tangle
 *   D = min(1, log2(1 + wants) / 4)
 */
export function interestScore(i: InterestInput): InterestScore {
  const fame = clamp01((Number.isFinite(i.fame) ? (i.fame as number) : DEFAULT_FAME) / 100);
  const c = clamp01(i.computeShare ?? 0);
  const A = fame * (1 - 0.5 * c);
  const T = clamp01(i.tangle ?? NEUTRAL_TANGLE);
  const D = clamp01(Math.log2(1 + Math.max(0, i.wants || 0)) / Math.log2(1 + FULL_DEMAND_WANTS));
  const W = INTEREST_WEIGHTS;
  const parts = {
    attention: 100 * W.attention * A,
    tangle: 100 * W.tangle * T,
    synergy: 100 * W.synergy * A * T,
    demand: 100 * W.demand * D,
  };
  return { score: Math.round(parts.attention + parts.tangle + parts.synergy + parts.demand), parts };
}
