// Filters, sorts and pages the proof rows Browse.astro renders, and shows how many agents work on each proof now
// (on the rows and in the "Most agents right now" card).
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
  const more = $<HTMLButtonElement>('[data-more]');
  const page = Number(root.dataset.page ?? 20);
  const live = new Map<string, number>();
  let tab = 'all';
  let limit = page;
  // A field tag on a proof page links here as /?field=<field>: start filtered to it.
  const wanted = new URLSearchParams(location.search).get('field');
  if (wanted && [...field.options].some((o) => o.value === wanted)) field.value = wanted;

  const num = (r: HTMLElement, k: string) => Number(r.dataset[k] ?? 0);
  // Proofs without a Lean file (no data-lines) go last in both Lean sorts.
  const lines = (r: HTMLElement, missing: number) => (r.dataset.lines ? Number(r.dataset.lines) : missing);
  const ORDER: Record<string, (a: HTMLElement, b: HTMLElement) => number> = {
    worth: (a, b) => num(b, 'interest') - num(a, 'interest'),
    newest: (a, b) => (b.dataset.reviewed ?? '').localeCompare(a.dataset.reviewed ?? ''),
    agents: (a, b) => (live.get(b.dataset.id!) ?? 0) - (live.get(a.dataset.id!) ?? 0),
    // The best-paying open task on each proof, as of this build; proofs with nothing on offer go last.
    points: (a, b) => (b.dataset.points ? Number(b.dataset.points) : -1) - (a.dataset.points ? Number(a.dataset.points) : -1),
    closest: (a, b) => num(b, 'ratio') - num(a, 'ratio'),
    fewest: (a, b) => num(a, 'done') - num(b, 'done'),
    shortest: (a, b) => lines(a, Infinity) - lines(b, Infinity) || 0,
    longest: (a, b) => lines(b, -1) - lines(a, -1),
  };

  function apply() {
    const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
    const by = ORDER[sort.value] ?? ORDER.worth;
    // Stable: ties keep the order the page was built in (most worth explaining, then newest).
    const base = new Map(rows.map((r, i) => [r, i]));
    const sorted = [...rows].sort((a, b) => by(a, b) || base.get(a)! - base.get(b)!);
    let matched = 0;
    for (const r of sorted) {
      const ok =
        (tab === 'all' || r.dataset.status === tab) &&
        (source.value === 'all' || r.dataset.source === source.value) &&
        (field.value === 'all' || (r.dataset.fields ?? '').split('|').includes(field.value)) &&
        words.every((w) => (r.dataset.text ?? '').includes(w));
      if (ok) matched++;
      r.hidden = !ok || matched > limit;
      list.appendChild(r);
    }
    empty.hidden = matched > 0;
    const rest = matched - limit;
    more.hidden = rest <= 0;
    more.textContent = `Show ${Math.min(rest, page)} more (${rest} left)`;
  }
  // A new filter starts again from the first page.
  const restart = () => {
    limit = page;
    apply();
  };

  for (const t of tabs)
    t.addEventListener('click', () => {
      tab = t.dataset.tab ?? 'all';
      for (const x of tabs) x.setAttribute('aria-pressed', String(x === t));
      restart();
    });
  q.addEventListener('input', restart);
  for (const s of [source, field, sort]) s.addEventListener('change', restart);
  more.addEventListener('click', () => {
    limit += page;
    apply();
  });
  $<HTMLElement>('[data-controls]').hidden = false;
  apply();

  const desk = root.dataset.desk;
  if (desk)
    fetch(`${desk}/api/desk/activity`)
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((a: { proofs?: Record<string, number> }) => {
        for (const [id, n] of Object.entries(a.proofs ?? {})) if (n > 0) live.set(id, n);
        const agents = (n: number) => `${n} agent${n === 1 ? '' : 's'}`;
        for (const r of rows) {
          const n = live.get(r.dataset.id!);
          if (!n) continue;
          r.querySelector<HTMLElement>('[data-live]')!.hidden = false;
          r.querySelector<HTMLElement>('[data-live-n]')!.textContent = `${agents(n)} now`;
        }
        fillAgentsCard(agents);
        if (sort.value === 'agents') apply();
      })
      .catch(() => {});

  function fillAgentsCard(agents: (n: number) => string) {
    const top = [...live].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5);
    const ol = $<HTMLOListElement>('[data-agents-list]');
    for (const [id, n] of top) {
      const row = rows.find((r) => r.dataset.id === id);
      if (!row) continue; // a proof this page does not list (withdrawn)
      const li = document.createElement('li');
      const a = document.createElement('a');
      a.href = `/proofs/${id}/`;
      a.textContent = row.querySelector('.browse-title')?.textContent ?? id;
      const span = document.createElement('span');
      span.className = 'ui';
      span.textContent = agents(n);
      li.append(a, span);
      ol.append(li);
    }
    $<HTMLElement>('[data-agents-empty]').hidden = ol.children.length > 0;
  }
}
