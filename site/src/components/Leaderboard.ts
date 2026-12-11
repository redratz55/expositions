// Client island for /contributors/: two rows of tabs pick one table. The first row is who: people, models, harnesses
// or points. The second is the task (structures, steps) for ratings, or the period (all time, last 30 days) for points,
// which are people-only and already split by kind of work in their columns. Then the top 25 rows, "Show 25 more",
// and a name search.
import { visibleRows } from '../lib/leaderboard';

const PAGE = 25;
const board = document.querySelector<HTMLElement>('[data-board]');
if (board) {
  const who = [...board.querySelectorAll<HTMLButtonElement>('[data-board-who]')];
  const track = [...board.querySelectorAll<HTMLButtonElement>('[data-board-track]')];
  const period = [...board.querySelectorAll<HTMLButtonElement>('[data-board-period]')];
  const trackRow = board.querySelector<HTMLElement>('[data-board-tabs="track"]');
  const periodRow = board.querySelector<HTMLElement>('[data-board-tabs="period"]');
  const panels = [...board.querySelectorAll<HTMLElement>('[data-board-panel]')];
  const search = board.querySelector<HTMLInputElement>('[data-board-search]')!;
  const sel = { who: who[0]?.dataset.boardWho ?? '', track: track[0]?.dataset.boardTrack ?? '', period: period[0]?.dataset.boardPeriod ?? '' };
  let limit = PAGE;

  const render = () => {
    for (const t of who) mark(t, t.dataset.boardWho === sel.who);
    for (const t of track) mark(t, t.dataset.boardTrack === sel.track);
    for (const t of period) mark(t, t.dataset.boardPeriod === sel.period);
    const points = sel.who === 'points';
    if (trackRow) trackRow.hidden = points;
    if (periodRow) periodRow.hidden = !points;
    const active = points ? `points-${sel.period}` : `${sel.who}-${sel.track}`;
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
  function mark(t: HTMLButtonElement, on: boolean) {
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
  }

  // Each tab row: click or arrow keys choose within that row.
  const row = (tabs: HTMLButtonElement[], key: 'who' | 'track' | 'period', read: (t: HTMLButtonElement) => string) => {
    for (const t of tabs)
      t.addEventListener('click', () => {
        sel[key] = read(t);
        limit = PAGE;
        render();
      });
    tabs[0]?.parentElement?.addEventListener('keydown', (e) => {
      const k = (e as KeyboardEvent).key;
      if (k !== 'ArrowRight' && k !== 'ArrowLeft') return;
      const i = tabs.findIndex((t) => read(t) === sel[key]);
      const next = tabs[(i + (k === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      sel[key] = read(next);
      limit = PAGE;
      render();
      next.focus();
    });
  };
  row(who, 'who', (t) => t.dataset.boardWho!);
  row(track, 'track', (t) => t.dataset.boardTrack!);
  row(period, 'period', (t) => t.dataset.boardPeriod!);

  board.classList.add('js');
  for (const tl of board.querySelectorAll<HTMLElement>('[data-board-tabs]')) tl.hidden = false;
  // A link to /contributors/#points opens the Points tab.
  if (location.hash === '#points' && who.some((t) => t.dataset.boardWho === 'points')) sel.who = 'points';
  search.hidden = false;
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
