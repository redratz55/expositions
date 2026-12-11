import { drawGraph, type GraphData } from './Graph';

// Client island for /proofs/<id>/compare/: signs the reader in, asks the desk for a pair, shows the two
// versions (pre-rendered in hidden [data-item] elements) in random order, and records the choice.
const root = document.querySelector<HTMLElement>('[data-compare]');
if (root) void run(root);

async function run(root: HTMLElement) {
  const desk = root.dataset.desk ?? '';
  const proof = root.dataset.proof ?? '';
  const pools = JSON.parse(root.dataset.pools ?? '{}') as Record<string, string>;
  const status = root.querySelector<HTMLElement>('[data-status]')!;
  const poolEl = root.querySelector<HTMLElement>('[data-pool]')!;
  const pairEl = root.querySelector<HTMLElement>('[data-pair]')!;
  const actions = root.querySelector<HTMLElement>('[data-actions]')!;
  const sides = [0, 1].map((i) => root.querySelector<HTMLElement>(`[data-side="${i}"]`)!);
  const contextSlot = root.querySelector<HTMLElement>('[data-context-slot]')!;
  const skip = new Set<string>();
  // ?focus=s (structures) or ?focus=<node key> (one step): compare only that part of the proof.
  const focus = new URLSearchParams(location.search).get('focus');
  let current: { pool: string; shown: [string, string] } | null = null;

  const say = (text: string, link?: { href: string; label: string }) => {
    status.textContent = text;
    if (link) {
      const a = document.createElement('a');
      a.href = link.href;
      a.textContent = link.label;
      status.append(' ', a);
    }
    status.hidden = false;
  };
  const show = (on: boolean) => {
    poolEl.hidden = pairEl.hidden = actions.hidden = !on;
    if (!on) contextSlot.hidden = true;
  };

  if (!desk) return say('Voting is not available on this copy of the site.');
  const signin = new URLSearchParams(location.search).get('signin');
  if (signin === 'too_new') return say('Sorry: GitHub accounts younger than 30 days cannot vote yet.');
  // Signing in comes back to this same part (?focus=…), e.g. from a vote on the home page's "Needed now" list.
  const back = () => {
    const q = new URLSearchParams(location.search);
    q.delete('signin');
    const s = q.toString();
    return location.pathname + (s ? `?${s}` : '');
  };
  const signInLink = () => ({ href: `${desk}/api/auth/login?return=${encodeURIComponent(back())}`, label: 'Sign in with GitHub' });

  const me = await fetch(`${desk}/api/auth/me`, { credentials: 'include' }).catch(() => null);
  if (!me || me.status === 401)
    return say(signin === 'failed' ? 'Sign-in did not complete. Try again:' : 'Sign in to compare versions.', signInLink());
  if (!me.ok) return say('The desk is not answering. Try again later.');
  showWhoami(((await me.json().catch(() => ({}))) as { user?: string }).user ?? '');

  // "Signed in as @you · Sign out": signing out ends the session on the desk, then offers sign-in again.
  function showWhoami(user: string) {
    const who = root.querySelector<HTMLElement>('[data-whoami]');
    if (!who) return;
    const out = document.createElement('button');
    out.type = 'button';
    out.className = 'link-button';
    out.textContent = 'Sign out';
    out.addEventListener('click', async () => {
      out.disabled = true;
      const r = await fetch(`${desk}/api/auth/logout`, { method: 'POST', credentials: 'include' }).catch(() => null);
      if (!r || !r.ok) {
        out.disabled = false;
        out.textContent = 'Sign out failed; try again';
        return;
      }
      who.hidden = true;
      show(false);
      say('You are signed out.', signInLink());
    });
    who.replaceChildren(user ? `Signed in as @${user} · ` : 'Signed in · ', out);
    who.hidden = false;
  }

  const template = (id: string) => document.querySelector<HTMLElement>(`[data-item="${CSS.escape(id)}"]`);

  async function nextPair(tries = 0): Promise<void> {
    show(false);
    say('Loading…');
    const q = new URLSearchParams({ proof });
    if (skip.size) q.set('skip', [...skip].slice(-50).join(';'));
    if (focus) q.set('focus', focus);
    const r = await fetch(`${desk}/api/votes/next?${q}`, { credentials: 'include' }).catch(() => null);
    if (!r || !r.ok) return say('The desk is not answering. Try again later.');
    if (r.status === 204)
      return focus
        ? say('You have compared every version of this part. Thank you!', { href: location.pathname, label: 'Compare the rest of the proof' })
        : say('You have compared everything here. Thank you!', { href: `/proofs/${proof}/`, label: 'Back to the proof' });
    const { pool, a, b } = (await r.json()) as { pool: string; a: string; b: string };
    const ta = template(a);
    const tb = template(b);
    if (!ta || !tb) {
      // This page was built before one of the versions merged; skip the pair.
      skip.add(`${a},${b}`);
      return tries < 5 ? nextPair(tries + 1) : say('This page is out of date; reload it in a few minutes.');
    }
    const shown: [string, string] = Math.random() < 0.5 ? [a, b] : [b, a];
    shown.forEach((id, i) => sides[i].replaceChildren(...[...(id === a ? ta : tb).childNodes].map((n) => n.cloneNode(true))));
    current = { pool, shown };
    poolEl.textContent = pools[pool] ?? 'Compare';
    const ctx = document.querySelector<HTMLElement>(`[data-context="${CSS.escape(pool)}"]`);
    contextSlot.replaceChildren(...(ctx ? [...ctx.childNodes].map((n) => n.cloneNode(true)) : []));
    status.hidden = true;
    show(true);
    contextSlot.hidden = !ctx;
    // Graphs are drawn once their side is on screen: a hidden box has no size to lay out in.
    for (const g of root.querySelectorAll<HTMLElement>('[data-side] [data-graph-src]'))
      drawGraph(g, JSON.parse(g.dataset.graphSrc!) as GraphData);
  }

  let busy = false;
  actions.addEventListener('click', async (e) => {
    const choice = (e.target as HTMLElement).closest<HTMLElement>('[data-choose]')?.dataset.choose;
    if (!choice || !current || busy) return;
    busy = true;
    try {
      await choose(choice);
    } finally {
      busy = false;
    }
  });

  async function choose(choice: string): Promise<void> {
    if (!current) return;
    const [x, y] = current.shown;
    const [a, b] = [x, y].sort();
    if (choice === 'skip') {
      skip.add(`${a},${b}`);
      return nextPair();
    }
    const winner = current.shown[Number(choice)];
    const r = await fetch(`${desk}/api/votes`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pool: current.pool, a, b, winner }),
    }).catch(() => null);
    if (r?.status === 401) {
      show(false);
      return say('Your session has ended. Sign in again to keep comparing:', signInLink());
    }
    if (r?.status === 429) {
      show(false);
      return say('That is the most votes for today. Thank you!');
    }
    if (!r || !r.ok) skip.add(`${a},${b}`);
    return nextPair();
  }

  await nextPair();
}
