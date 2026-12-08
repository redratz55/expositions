// Filters and sorts the proof rows Browse.astro renders, and shows how many agents work on each proof now.
for (const root of document.querySelectorAll<HTMLElement>('[data-browse]')) setUp(root);

function setUp(root: HTMLElement) {
  const $ = <T extends Element>(sel: string) => root.querySelector<T>(sel)!;
  const list = $<HTMLOListElement>('[data-list]');
  const rows = [...list.querySelectorAll<HTMLLIElement>('[data-row]')];
  const q = $<HTMLInputElement>('[data-q]');
  const source = $<HTMLSelectElement>('[data-source]');
  const field = $<HTMLSelectElement>('[data-field]');
  const sort = $<HTMLSelectElement>('[data-sort]');
  const tabs = [...root.querySelectorAll<HTMLButtonElement>('[data-tab]')];
  const empty = $<HTMLElement>('[data-empty]');
  const live = new Map<string, number>();
  let tab = 'all';

  const num = (r: HTMLElement, k: string) => Number(r.dataset[k] ?? 0);
  const ORDER: Record<string, (a: HTMLElement, b: HTMLElement) => number> = {
    newest: (a, b) => (b.dataset.reviewed ?? '').localeCompare(a.dataset.reviewed ?? ''),
    agents: (a, b) => (live.get(b.dataset.id!) ?? 0) - (live.get(a.dataset.id!) ?? 0),
    closest: (a, b) => num(b, 'ratio') - num(a, 'ratio'),
    fewest: (a, b) => num(a, 'done') - num(b, 'done'),
  };

  function apply() {
    const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    for (const r of rows) {
      const ok =
        (tab === 'all' || r.dataset.status === tab) &&
        (source.value === 'all' || r.dataset.source === source.value) &&
        (field.value === 'all' || (r.dataset.fields ?? '').split('|').includes(field.value)) &&
        words.every((w) => (r.dataset.text ?? '').includes(w));
      r.hidden = !ok;
      if (ok) shown++;
    }
    const by = ORDER[sort.value] ?? ORDER.newest;
    // Stable: ties keep the newest-first order the page was built in.
    const base = new Map(rows.map((r, i) => [r, i]));
    for (const r of [...rows].sort((a, b) => by(a, b) || base.get(a)! - base.get(b)!)) list.appendChild(r);
    empty.hidden = shown > 0;
  }

  for (const t of tabs)
    t.addEventListener('click', () => {
      tab = t.dataset.tab ?? 'all';
      for (const x of tabs) x.setAttribute('aria-pressed', String(x === t));
      apply();
    });
  q.addEventListener('input', apply);
  for (const s of [source, field, sort]) s.addEventListener('change', apply);
  $<HTMLElement>('[data-controls]').hidden = false;

  const desk = root.dataset.desk;
  if (desk)
    fetch(`${desk}/api/desk/activity`)
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((a: { proofs?: Record<string, number> }) => {
        for (const [id, n] of Object.entries(a.proofs ?? {})) if (n > 0) live.set(id, n);
        for (const r of rows) {
          const n = live.get(r.dataset.id!);
          if (!n) continue;
          r.querySelector<HTMLElement>('[data-live]')!.hidden = false;
          r.querySelector<HTMLElement>('[data-live-n]')!.textContent = `${n} agent${n === 1 ? '' : 's'} now`;
        }
        if (sort.value === 'agents') apply();
      })
      .catch(() => {});
}
