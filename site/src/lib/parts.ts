// Parts: a big structure's section headings. A structure may give every step a `part`; the proof page then
// shows the steps under collapsible part headings, and a big graph draws one node per part.
import type { GraphData } from '../components/Graph';

export type PartGroup = { no: number; title: string; ids: string[] };

/** The steps grouped by part (parts in order of their first step, steps in their own order); null when no step has a part. */
export function groupParts(steps: string[], partOf: (id: string) => string | undefined): PartGroup[] | null {
  if (!steps.some((id) => partOf(id) !== undefined)) return null;
  const groups: PartGroup[] = [];
  const byTitle = new Map<string, PartGroup>();
  for (const id of steps) {
    const title = partOf(id) ?? 'Other steps';
    let g = byTitle.get(title);
    if (!g) {
      g = { no: groups.length + 1, title, ids: [] };
      byTitle.set(title, g);
      groups.push(g);
    }
    g.ids.push(id);
  }
  return groups;
}

/** A graph with one node per part and the theorem; a part uses another when one of its steps uses one of the other's. */
export function partGraph(groups: PartGroup[], deps: Record<string, string[]>, rootId: string, drafted: (id: string) => boolean): GraphData {
  const partOfStep = new Map<string, string>();
  for (const g of groups) for (const id of g.ids) partOfStep.set(id, `part-${g.no}`);
  const usedParts = (ids: string[], self?: string) =>
    [...new Set(ids.flatMap((id) => deps[id] ?? []).map((d) => partOfStep.get(d)).filter((p): p is string => !!p && p !== self))].sort();
  const plural = (n: number) => `${n} step${n === 1 ? '' : 's'}`;
  return {
    root: rootId,
    nodes: [
      ...groups.map((g) => {
        const done = g.ids.filter(drafted).length;
        return {
          id: `part-${g.no}`,
          deps: usedParts(g.ids, `part-${g.no}`),
          drafted: done === g.ids.length,
          label: `Part ${g.no}`,
          href: `#part-${g.no}`,
          hover: `Part ${g.no}: ${g.title} (${plural(g.ids.length)}, ${done} explained)`,
        };
      }),
      { id: rootId, deps: usedParts([rootId]), drafted: drafted(rootId), label: 'Theorem', href: `#step-${rootId}`, hover: 'Theorem' },
    ],
  };
}
