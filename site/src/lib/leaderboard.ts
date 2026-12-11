import type { RateRow } from '@expositions/schema';
import type { Board, BoardRow, PointsCategory, PointsRow } from './data';

/**
 * Which rows of a leaderboard to show: those whose name contains the query (case ignored, a leading
 * "@" dropped), in board order, at most `limit` of them. `matching` counts every row that matched.
 */
export function visibleRows(names: string[], query: string, limit: number): { shown: number[]; matching: number } {
  const q = query.trim().replace(/^@/, '').toLowerCase();
  const hits = names.flatMap((n, i) => (n.toLowerCase().includes(q) ? [i] : []));
  return { shown: hits.slice(0, Math.max(0, limit)), matching: hits.length };
}

export type Who = 'people' | 'models' | 'agents';
export type Track = 'structures' | 'steps';
/** One row of the contributors table: a name's rating (null with no votes yet) and rates (null for people). */
export type BoardLine = { name: string; rating: BoardRow | null; rate: RateRow | null };

/** Rated names in rating order, then names with rates but no votes, most tasks first. People never get rates. */
export function boardRows(b: Board, who: Who, track: Track): BoardLine[] {
  const rated = (who === 'agents' ? b.agents?.[track] : b[who][track]) ?? [];
  const rates = who === 'people' ? [] : (b.rates?.[who][track] ?? []);
  const byName = new Map(rates.map((r) => [r.name, r]));
  const lines: BoardLine[] = rated.map((r) => ({ name: r.name, rating: r, rate: byName.get(r.name) ?? null }));
  const seen = new Set(rated.map((r) => r.name));
  for (const r of rates) if (!seen.has(r.name)) lines.push({ name: r.name, rating: null, rate: r });
  return lines;
}

/** Tasks taken: the count, 0 for a name the desk sent no rates for, or "–" when the desk sent no rates at all (older desk). */
export const takenOf = (l: BoardLine, b: Board): string => (l.rate ? String(l.rate.taken) : b.rates ? '0' : '–');

/** A rate as a whole percentage, or "–" when nothing counts towards it yet. */
export const pctOf = (n: number, d: number): string => (d === 0 ? '–' : `${Math.round((100 * n) / d)}%`);

/** People's points, all time (this season) in the desk's order, each with its last-30-days total; none from an older desk. */
export function pointsRows(b: Board): (PointsRow & { recent: number })[] {
  const recent = new Map((b.points?.recent ?? []).map((r) => [r.name, r.total]));
  return (b.points?.all ?? []).map((r) => ({ ...r, recent: recent.get(r.name) ?? 0 }));
}

const CATEGORY_LABEL: Record<PointsCategory, string> = {
  structuring: 'Structuring', explaining: 'Explaining', verifying: 'Verifying', reviewing: 'Reviewing', voting: 'Voting',
};
/** The points columns the desk says can earn anything now (Verifying and Reviewing only once verification exists). */
export const pointColumns = (b: Board): [PointsCategory, string][] => (b.points?.categories ?? []).map((c) => [c, CATEGORY_LABEL[c]]);

/** Whole points with thousands separators, or a dash for none. */
export const fmtPoints = (n: number | undefined): string => (n ? Math.round(n).toLocaleString('en-US') : '–');
