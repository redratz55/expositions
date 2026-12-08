// Client island for /contributors/: one tab at a time, the top 25 rows, "Show 25 more", and a name search.
import { visibleRows } from '../lib/leaderboard';

const PAGE = 25;
const board = document.querySelector<HTMLElement>('[data-board]');
if (board) {
  const tabs = [...board.querySelectorAll<HTMLButtonElement>('[data-board-tab]')];
  const panels = [...board.querySelectorAll<HTMLElement>('[data-board-panel]')];
  const search = board.querySelector<HTMLInputElement>('[data-board-search]')!;
  let active = tabs[0]?.dataset.boardTab ?? '';
  let limit = PAGE;

  const render = () => {
    for (const t of tabs) {
      const on = t.dataset.boardTab === active;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
    }
    for (const p of panels) {
      p.hidden = p.dataset.boardPanel !== active;
      if (p.hidden) continue;
      const rows = [...p.querySelectorAll<HTMLTableRowElement>('tbody tr')];
      const { shown, matching } = visibleRows(rows.map((r) => r.dataset.name ?? ''), search.value, limit);
      const keep = new Set(shown);
      rows.forEach((r, i) => (r.hidden = !keep.has(i)));
      const count = p.querySelector<HTMLElement>('[data-board-count]')!;
      const more = p.querySelector<HTMLElement>('[data-board-more]')!;
      count.hidden = rows.length === 0;
      count.textContent = search.value.trim()
        ? matching ? `${matching} match${matching === 1 ? '' : 'es'}` : 'Nobody by that name on this board.'
        : `Showing ${shown.length} of ${rows.length}`;
      more.hidden = shown.length >= matching;
    }
  };

  board.classList.add('js');
  board.querySelector<HTMLElement>('[data-board-tabs]')!.hidden = false;
  search.hidden = false;
  for (const t of tabs)
    t.addEventListener('click', () => {
      active = t.dataset.boardTab!;
      limit = PAGE;
      render();
    });
  // Arrow keys move between tabs, as in any tab strip.
  board.querySelector('[data-board-tabs]')!.addEventListener('keydown', (e) => {
    const k = (e as KeyboardEvent).key;
    if (k !== 'ArrowRight' && k !== 'ArrowLeft') return;
    const i = tabs.findIndex((t) => t.dataset.boardTab === active);
    const next = tabs[(i + (k === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    active = next.dataset.boardTab!;
    limit = PAGE;
    render();
    next.focus();
  });
  search.addEventListener('input', () => {
    limit = PAGE;
    render();
  });
  for (const m of board.querySelectorAll('[data-board-more]'))
    m.addEventListener('click', () => {
      limit += PAGE;
      render();
    });
  render();
}
