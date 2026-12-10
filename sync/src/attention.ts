// How well known each problem is, from LeftToSolve's catalogue (the same four files as fields.ts):
//   catalog, extra: { problems: [{ id, source, prize, stars, cites, forumPosts, erdosState, decl, kind }] }
//   extra2:         { sources: string[], rows: [[id, title, sourceIndex, fields, statement, ref, authors, fame, difficulty, tags, area, posts]] }
//   extra3:         { rows: [[mathoverflowNumber, title, fields, tags, score, views, answers, asked, author, text]] }
// Spec: docs/superpowers/specs/2026-12-09-interest-ranking-design.md (Signals) and 2026-12-10-proof-value-scoring-design.md.
// Anything in another shape is skipped, never fatal, and a malformed value is dropped rather than turned into NaN.
import { Attention } from '@expositions/schema';
import type { CatalogFiles } from './fields';

const listOf = (file: unknown, key: 'problems' | 'rows'): unknown[] => {
  const v = file && typeof file === 'object' ? (file as Record<string, unknown>)[key] : undefined;
  return Array.isArray(v) ? v : [];
};
const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : undefined);
const num = (v: unknown, min = -Infinity) => (typeof v === 'number' && Number.isFinite(v) && v >= min ? v : undefined);
const int = (v: unknown, min = -Infinity) => {
  const n = num(v, min);
  return n === undefined ? undefined : Math.round(n);
};
const clampFame = (f: number) => Math.max(0, Math.min(100, Math.round(f)));

// ---- Ported from LeftToSolve's scripts/build_data.mjs (lefttosolve2/open-math-agents, Apache-2.0): fameOf, lg and
// prizeUsd, with the base table and adjustments kept verbatim. Inputs are type-checked here; upstream trusts them.
const MILLENNIUM_RELATED = 'Related to the Millennium Prize problems';
const FAME_BASE: Record<string, number> = {
  'Millennium Prize': 100, [MILLENNIUM_RELATED]: 90, "Hilbert's Problems": 95, 'Wikipedia': 85, "Green's 100 Open Problems": 78, 'Kourovka Notebook': 60,
  'MathOverflow': 58, 'Erdős Problems': 62, 'OEIS': 42, 'Wikipedia list (not formalized)': 80, 'Open Problem Garden': 45,
  'Erdős Problems (not formalized)': 58,
};
const lg = (x: number) => Math.log10(1 + x);
const prizeUsd = (p: string) => {
  const m = p.replace(/,/g, '').match(/[$£](\d+)/);
  return m ? Number(m[1]) : 0;
};

export type FameInput = {
  source?: string; prize?: string | null; stars?: number | null; cites?: number | null; forumPosts?: number | null; decl?: string; kind?: string;
};

/** LeftToSolve's fame of a catalog/extra problem, 1–100. */
export function fameOf(p: FameInput): number {
  let f = (p.source !== undefined ? FAME_BASE[p.source] : undefined) ?? 50;
  if (p.prize) f += Math.min(18, 4 * lg(prizeUsd(p.prize)));
  if (p.stars) f += 8 * p.stars;
  if (p.cites) f += Math.min(10, 3 * lg(p.cites));
  if (p.forumPosts) f += Math.min(6, p.forumPosts / 5);
  if (/\.variants?\.|\.parts?\./.test(p.decl ?? '')) f -= 8;
  if (p.kind === 'warmup') f -= 20;
  return Math.max(1, Math.min(100, Math.round(f)));
}
// ---- end of the port.

/** extra3's fame, as LeftToSolve computes it for the MathOverflow long tail. */
const moFame = (score: number) => 25 + Math.min(35, Math.floor(score / 4)) + 8;

/** Drop undefined keys and keep the record only if it fits the schema. */
function tidy(a: Record<string, unknown>): Attention | null {
  const o = Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined));
  const r = Attention.safeParse(o);
  return r.success ? r.data : null;
}

/** Problem id → its attention. The first file that lists a problem wins (catalog, extra, extra2, extra3). */
export function attentionIndex(files: CatalogFiles): Map<string, Attention> {
  const ix = new Map<string, Attention>();
  const add = (id: unknown, a: Record<string, unknown> | null) => {
    if (typeof id !== 'string' || !id || ix.has(id) || !a) return;
    const t = tidy(a);
    if (t) ix.set(id, t);
  };

  for (const file of [files.catalog, files.extra])
    for (const p of listOf(file, 'problems')) {
      if (!p || typeof p !== 'object') continue;
      const r = p as Record<string, unknown>;
      const signals = {
        source: str(r.source, 120),
        prize: str(r.prize, 200),
        stars: num(r.stars, 0) !== undefined && (r.stars as number) <= 5 ? (r.stars as number) : undefined,
        cites: int(r.cites, 0),
        forumPosts: int(r.forumPosts, 0),
        erdosState: str(r.erdosState, 120),
      };
      const fame = fameOf({ ...signals, decl: str(r.decl, 1000), kind: str(r.kind, 40) });
      add(r.id, { fame, ...signals });
    }

  const e2 = files.extra2 && typeof files.extra2 === 'object' ? (files.extra2 as Record<string, unknown>) : {};
  const e2sources = Array.isArray(e2.sources) ? e2.sources : [];
  for (const r of listOf(files.extra2, 'rows')) {
    if (!Array.isArray(r)) continue;
    const fame = num(r[7]);
    if (fame === undefined) continue;
    const si = int(r[2], 0);
    add(r[0], { fame: clampFame(fame), source: si !== undefined ? str(e2sources[si], 120) : undefined, forumPosts: int(r[11], 0) || undefined });
  }

  for (const r of listOf(files.extra3, 'rows')) {
    if (!Array.isArray(r) || !(typeof r[0] === 'number' || (typeof r[0] === 'string' && /^[0-9]+$/.test(r[0])))) continue;
    const score = int(r[4]);
    const views = int(r[5], 0);
    const answers = int(r[6], 0);
    if (score === undefined || views === undefined || answers === undefined) continue;
    const asked = typeof r[7] === 'string' && /^\d{4}-\d{2}-\d{2}/.test(r[7]) ? r[7].slice(0, 10) : undefined;
    add(`mo-${r[0]}`, { fame: clampFame(moFame(score)), source: 'MathOverflow', mo: Object.fromEntries(Object.entries({ score, views, answers, asked }).filter(([, v]) => v !== undefined)) });
  }
  return ix;
}

function canonical(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return '{' + Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + canonical(o[k])).join(',') + '}';
  }
  return JSON.stringify(v);
}

/** Same attention, by value. */
export const sameAttention = (a: Attention | undefined, b: Attention | undefined) => canonical(a ?? null) === canonical(b ?? null);
