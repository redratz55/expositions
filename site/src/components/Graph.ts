// Client island: draws a proof's declaration graph into every [data-graph] element. drawGraph is also
// used by the compare page, which draws a structure's graph only once that version is on screen.
import cytoscape from 'cytoscape';
import dagre from 'cytoscape-dagre';

cytoscape.use(dagre);

export type GraphData = { root: string; nodes: { id: string; deps: string[]; drafted: boolean; label: string; hover?: string; href?: string }[] };

const css = getComputedStyle(document.documentElement);
const v = (name: string) => css.getPropertyValue(name).trim();

for (const el of document.querySelectorAll<HTMLElement>('[data-graph]')) drawGraph(el, JSON.parse(el.dataset.graph!) as GraphData);

export function drawGraph(el: HTMLElement, data: GraphData): void {
  const big = el.hasAttribute('data-big');
  const elements: cytoscape.ElementDefinition[] = [
    ...data.nodes.map((n) => ({
      data: { id: n.id, label: n.label, hover: n.hover ?? '', href: n.href ?? '' },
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
    userPanningEnabled: big, // a big graph can be dragged around; the wheel still scrolls the page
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
  // A node with a link jumps to its step: at once with a mouse, on the second tap on a touch screen
  // (the first shows its title).
  let shown = '';
  cy.on('tap', 'node', (e) => {
    const n = e.target as cytoscape.NodeSingular;
    const href = n.data('href') as string;
    const touch = (e.originalEvent as PointerEvent | undefined)?.pointerType === 'touch';
    if (href && (!touch || shown === n.id())) location.hash = href;
    shown = n.id();
  });
  if (href0(data)) el.style.cursor = 'pointer';
  if (big) addZoomButtons(el, cy);
  cy.on('tap', (e) => e.target === cy && hide());
}

function href0(d: GraphData): boolean {
  return d.nodes.some((n) => n.href);
}

/** Zoom in, zoom out and fit-to-box buttons in the graph's top-right corner. */
function addZoomButtons(el: HTMLElement, cy: cytoscape.Core): void {
  const bar = document.createElement('div');
  bar.className = 'graph-zoom ui';
  Object.assign(bar.style, { position: 'absolute', top: '6px', right: '6px', zIndex: '5', display: 'flex', gap: '4px' });
  const at = (factor: number) => {
    const w = el.clientWidth / 2, h = el.clientHeight / 2;
    cy.zoom({ level: Math.min(Math.max(cy.zoom() * factor, 0.15), 2.5), renderedPosition: { x: w, y: h } });
  };
  const buttons: [string, string, () => void][] = [
    ['+', 'Zoom in', () => at(1.3)],
    ['−', 'Zoom out', () => at(1 / 1.3)],
    ['Fit', 'Show the whole graph', () => cy.fit(undefined, 12)],
  ];
  for (const [text, label, act] of buttons) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.setAttribute('aria-label', label);
    b.title = label;
    Object.assign(b.style, {
      minWidth: '28px', height: '26px', padding: '0 7px', border: `1px solid ${v('--rule')}`, borderRadius: '13px',
      background: v('--paper'), color: v('--ink'), font: '500 12px/1 "IBM Plex Sans", sans-serif', cursor: 'pointer',
    });
    b.addEventListener('click', act);
    bar.appendChild(b);
  }
  el.appendChild(bar);
  const hint = document.createElement('p');
  hint.className = 'ui';
  hint.textContent = 'Drag to move around; click a node to go to its step.';
  Object.assign(hint.style, { position: 'absolute', left: '6px', bottom: '2px', margin: '0', fontSize: '11px', color: v('--muted'), pointerEvents: 'none' });
  el.appendChild(hint);
}
