// Client island: draws a proof's declaration graph into every [data-graph] element. drawGraph is also
// used by the compare page, which draws a structure's graph only once that version is on screen.
import cytoscape from 'cytoscape';
import dagre from 'cytoscape-dagre';

cytoscape.use(dagre);

export type GraphData = { root: string; nodes: { id: string; deps: string[]; drafted: boolean; label: string; hover?: string }[] };

const css = getComputedStyle(document.documentElement);
const v = (name: string) => css.getPropertyValue(name).trim();

for (const el of document.querySelectorAll<HTMLElement>('[data-graph]')) drawGraph(el, JSON.parse(el.dataset.graph!) as GraphData);

export function drawGraph(el: HTMLElement, data: GraphData): void {
  const elements: cytoscape.ElementDefinition[] = [
    ...data.nodes.map((n) => ({
      data: { id: n.id, label: n.label, hover: n.hover ?? '' },
      classes: [n.id === data.root ? 'root' : '', n.drafted ? 'drafted' : 'open'].join(' '),
    })),
    ...data.nodes.flatMap((n) => n.deps.map((d) => ({ data: { id: `${n.id}->${d}`, source: n.id, target: d } }))),
  ];
  // A node's kind and title, beside it on hover (or tap, on a touch screen).
  el.style.position = 'relative';
  const tip = document.createElement('div');
  tip.className = 'graph-tip';
  tip.setAttribute('role', 'tooltip');
  Object.assign(tip.style, {
    position: 'absolute', zIndex: '10', display: 'none', maxWidth: '260px', padding: '6px 9px', pointerEvents: 'none',
    background: v('--ink'), color: v('--paper'), font: '13px/1.4 "IBM Plex Sans", sans-serif',
  });
  el.appendChild(tip);
  const cy = cytoscape({
    container: el,
    elements,
    userZoomingEnabled: false,
    maxZoom: 1.6, // a one- or two-step graph stays node-sized instead of filling the box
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
  const show = (n: cytoscape.NodeSingular) => {
    const text = n.data('hover') as string;
    if (!text) return;
    tip.textContent = text;
    tip.style.display = 'block';
    const p = n.renderedPosition();
    // Beside the node, kept inside the box.
    const left = Math.min(Math.max(p.x + 14, 0), Math.max(el.clientWidth - tip.offsetWidth, 0));
    tip.style.left = `${left}px`;
    tip.style.top = `${Math.max(p.y - tip.offsetHeight - 10, 0)}px`;
  };
  const hide = () => (tip.style.display = 'none');
  cy.on('mouseover tap', 'node', (e) => show(e.target));
  cy.on('mouseout', 'node', hide);
  cy.on('tap', (e) => e.target === cy && hide());
}
