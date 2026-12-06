// Client island: draws a proof's declaration graph into every [data-graph] element.
import cytoscape from 'cytoscape';
import dagre from 'cytoscape-dagre';

cytoscape.use(dagre);

type GraphData = { root: string; nodes: { id: string; deps: string[]; drafted: boolean; label: string }[] };

const css = getComputedStyle(document.documentElement);
const v = (name: string) => css.getPropertyValue(name).trim();

for (const el of document.querySelectorAll<HTMLElement>('[data-graph]')) {
  const data = JSON.parse(el.dataset.graph!) as GraphData;
  const elements: cytoscape.ElementDefinition[] = [
    ...data.nodes.map((n) => ({
      data: { id: n.id, label: n.label },
      classes: [n.id === data.root ? 'root' : '', n.drafted ? 'drafted' : 'open'].join(' '),
    })),
    ...data.nodes.flatMap((n) => n.deps.map((d) => ({ data: { id: `${n.id}->${d}`, source: n.id, target: d } }))),
  ];
  cytoscape({
    container: el,
    elements,
    userZoomingEnabled: false,
    userPanningEnabled: false,
    boxSelectionEnabled: false,
    autoungrabify: true,
    layout: { name: 'dagre', rankDir: 'TB', nodeSep: 30, rankSep: 50 } as cytoscape.LayoutOptions,
    style: [
      {
        selector: 'node',
        style: {
          width: 20, height: 20, 'border-width': 2, 'border-color': v('--accent'), 'background-color': v('--paper'),
          label: 'data(label)', 'font-family': 'IBM Plex Sans, sans-serif', 'font-size': 11, color: v('--ink'),
          'text-valign': 'bottom', 'text-margin-y': 6,
        },
      },
      { selector: 'node.drafted', style: { 'background-color': v('--accent') } },
      { selector: 'node.root', style: { width: 28, height: 28, 'border-color': v('--ink') } },
      { selector: 'node.root.drafted', style: { 'background-color': v('--ink') } },
      { selector: 'edge', style: { width: 1.3, 'line-color': '#B9B09B', 'curve-style': 'bezier' } },
    ],
  });
}
