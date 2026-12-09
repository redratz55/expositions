/** Above this many nodes a graph is "big": a taller box, zoom buttons and dragging. */
export const BIG_GRAPH = 12;

/** The graph box's height in pixels: 300 for small graphs, 12px more per node above BIG_GRAPH, at most 640. */
export function graphHeight(nodes: number): number {
  return nodes <= BIG_GRAPH ? 300 : Math.min(300 + (nodes - BIG_GRAPH) * 12, 640);
}
