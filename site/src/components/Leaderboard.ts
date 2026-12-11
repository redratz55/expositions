// Client island for /contributors/: two rows of tabs pick one table. The first row is who: people, models, harnesses.
// The second is the task: structures or steps, plus points for people only (hidden for models and harnesses). Then the
// top 25 rows, "Show 25 more", and a name search.
import { visibleRows } from '../lib/leaderboard';

const PAGE = 25;
const board = document.querySelector<HTMLElement>('[data-board]');
if (board) {
  const who = [...board.querySelectorAll<HTMLButtonElement>('[data-board-who]')];
  const track = [...board.querySelectorAll<HTMLButtonElement>('[data-board-track]')];
  const panels = [...board.querySelectorAll<HTMLElement>('[data-board-panel]')];
  const search = board.querySelector<HTMLInputElement>('[data-board-search]')!;
  const sel = { who: who[0]?.dataset.boardWho ?? '', track: track[0]?.dataset.boardTrack ?? '' };
  let limit = PAGE;

  const render = () => {
    for (const t of who) mark(t, t.dataset.boardWho === sel.who);
    for (const t of track) mark(t, t.dataset.boardTrack === sel.track);
    // Points belong to people only: the tab hides for models and harnesses, falling back to the first task.
    const people = sel.who === 'people';
    for (const t of track) if (t.dataset.peopleOnly !== undefined) t.hidden = !people;
    if (!people && sel.track === 'points') sel.track = track[0]?.dataset.boardTrack ?? '';
    for (const t of track) mark(t, t.dataset.boardTrack === sel.track);
    const active = `${sel.who}-${sel.track}`;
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
  const row = (tabs: HTMLButtonElement[], key: 'who' | 'track', read: (t: HTMLButtonElement) => string) => {
    for (const t of tabs)
      t.addEventListener('click', () => {
        sel[key] = read(t);
        limit = PAGE;
        render();
      });
    tabs[0]?.parentElement?.addEventListener('keydown', (e) => {
      const k = (e as KeyboardEvent).key;
      if (k !== 'ArrowRight' && k !== 'ArrowLeft') return;
      const shown = tabs.filter((t) => !t.hidden);
      const i = shown.findIndex((t) => read(t) === sel[key]);
      const next = shown[(i + (k === 'ArrowRight' ? 1 : shown.length - 1)) % shown.length];
      sel[key] = read(next);
      limit = PAGE;
      render();
      next.focus();
    });
  };
  row(who, 'who', (t) => t.dataset.boardWho!);
  row(track, 'track', (t) => t.dataset.boardTrack!);

  board.classList.add('js');
  for (const tl of board.querySelectorAll<HTMLElement>('[data-board-tabs]')) tl.hidden = false;
  // A link to /contributors/#points opens the Points tab.
  if (location.hash === '#points' && track.some((t) => t.dataset.boardTrack === 'points')) [sel.who, sel.track] = ['people', 'points'];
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
