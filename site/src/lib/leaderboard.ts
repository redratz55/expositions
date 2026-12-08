/**
 * Which rows of a leaderboard to show: those whose name contains the query (case ignored, a leading
 * "@" dropped), in board order, at most `limit` of them. `matching` counts every row that matched.
 */
export function visibleRows(names: string[], query: string, limit: number): { shown: number[]; matching: number } {
  const q = query.trim().replace(/^@/, '').toLowerCase();
  const hits = names.flatMap((n, i) => (n.toLowerCase().includes(q) ? [i] : []));
  return { shown: hits.slice(0, Math.max(0, limit)), matching: hits.length };
}
