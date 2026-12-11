import type { RateRow } from '@expositions/schema';
import path from 'node:path';
import { loadProofs, mergedAtFromGit, type Leaders, type ProofView } from './content';

/** CONTENT_DIR is resolved from the site directory; default is the repo's content/. */
export const CONTENT_DIR = path.resolve(process.cwd(), process.env.CONTENT_DIR ?? '../content');

export const DESK_URL = (import.meta.env.PUBLIC_DESK_URL ?? '').replace(/\/$/, '');

/** The rated leader of each pool, read from the desk at build time; without the desk, none (earliest leads). */
async function fetchLeaders(): Promise<Leaders> {
  if (!DESK_URL) return {};
  try {
    const r = await fetch(`${DESK_URL}/api/votes/leaders`, { signal: AbortSignal.timeout(15_000) });
    const l = r.ok ? ((await r.json()) as { leaders?: unknown }).leaders : null;
    if (l && typeof l === 'object') return Object.fromEntries(Object.entries(l).filter(([, v]) => typeof v === 'string')) as Leaders;
  } catch (e) {
    console.warn(`votes: could not read leaders from the desk (${(e as Error).message}); the earliest versions lead`);
  }
  return {};
}

/** "Want this explained" counts, read from the desk once per build; without the desk, none (every proof 0). */
export async function interestCounts(): Promise<Record<string, number>> {
  if (!DESK_URL) return {};
  try {
    const r = await fetch(`${DESK_URL}/api/interest/counts`, { signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const c = ((await r.json()) as { counts?: unknown }).counts;
    if (c && typeof c === 'object')
      return Object.fromEntries(Object.entries(c).filter(([, v]) => typeof v === 'number' && Number.isFinite(v) && v > 0)) as Record<string, number>;
  } catch (e) {
    console.warn(`interest: could not read want counts from the desk (${(e as Error).message}); every proof counts 0`);
  }
  return {};
}

let cache: Promise<ProofView[]> | null = null;
export function proofs(): Promise<ProofView[]> {
  return (cache ??= Promise.all([fetchLeaders(), interestCounts()]).then(([leaders, wants]) =>
    loadProofs(CONTENT_DIR, mergedAtFromGit(path.dirname(CONTENT_DIR)), leaders, wants),
  ));
}

export const isHttpUrl = (s: string) => /^https?:\/\/[^\s]+$/.test(s);

export type BoardRow = { name: string; rating: number; matches: number; wins: number; provisional: boolean };
export type Board = {
  people: Record<'structures' | 'steps', BoardRow[]>;
  models: Record<'structures' | 'steps', BoardRow[]>;
  /** Harness ratings; absent from an older desk. */
  agents?: Record<'structures' | 'steps', BoardRow[]>;
  /** Model and harness rates (counts); absent from an older desk. */
  rates?: { models: Record<'structures' | 'steps', RateRow[]>; agents: Record<'structures' | 'steps', RateRow[]> };
  versions: Record<string, { rating: number; votes: number }>;
  /** The model each version's lease declared (lease id → model); absent from an older desk. */
  leaseModels?: Record<string, string>;
  /** People's points (GitHub accounts only), all time and the last 30 days; absent from an older desk. */
  points?: PointsBoard;
  /** Every open task's priority π (proof → unit → π), for 'about N points' and 'Needed now'; absent from an older desk. */
  steer?: { at: number; priorities: Record<string, Record<string, number>> };
};

export type PointsCategory = 'structuring' | 'explaining' | 'verifying' | 'reviewing' | 'voting';
export type PointsRow = { name: string; total: number; by: Partial<Record<PointsCategory, number>> };
export type PointsBoard = { season: number; policyVersion: number; categories: PointsCategory[]; all: PointsRow[]; recent: PointsRow[] };

let boardCache: Promise<Board | null> | null = null;
/** Ratings of people, models and versions from the desk's /api/votes/board at build time; null without the desk. */
export function board(): Promise<Board | null> {
  return (boardCache ??= (async () => {
    if (!DESK_URL) return null;
    try {
      const r = await fetch(`${DESK_URL}/api/votes/board`, { signal: AbortSignal.timeout(15_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const b = (await r.json()) as Board;
      return b && b.people && b.models && b.versions ? b : null;
    } catch (e) {
      console.warn(`ratings: could not read the board from the desk (${(e as Error).message})`);
      return null;
    }
  })());
}
