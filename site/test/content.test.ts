import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Structure } from '@expositions/schema';
import { STATUS_VECTORS } from '@expositions/schema/status-vectors';
import { browseStatus, currentVerification, explainedSnapshot, loadProofs, stepsProgress, orderNodes, structureStatuses, type ProofView } from '../src/lib/content';
import { renderMarkdown } from '../src/lib/markdown';

const SITE = path.resolve(__dirname, '..');
const FIXTURE = path.join(__dirname, 'fixtures', 'content');
const KR = 'd7fa99dc6e1d0c9a';
const KA = 'd2a4b37cac0a57e4';

// Merge times by lease id (the part of the file name after the author).
const TIMES: Record<string, number> = {
  Laaaaaaaaaaaa: 100, Lbbbbbbbbbbbb: 200, Lcccccccccccc: 300, Ldddddddddddd: 50, Lffffffffffff: 400, Lgggggggggggg: 10,
  Lhhhhhhhhhhhh: 200, Liiiiiiiiiiii: 100, Ljjjjjjjjjjjj: 100, Lkkkkkkkkkkkk: 100, Lmmmmmmmmmmmm: 1,
};
const mergedAt = async (rel: string) => TIMES[/-(L[a-z2-7]{12})\./.exec(rel)?.[1] ?? ''] ?? 999;
const load = async () => (await loadProofs(FIXTURE, mergedAt))[0];

describe('structures', () => {
  it('loads declarations and the valid structures', async () => {
    const demo = await load();
    expect(demo.id).toBe('demo');
    expect(demo.declarations?.root).toBe('R');
    expect(demo.structures.map((s) => `${s.author}-${s.leaseId}`)).toEqual([
      'dave-Ldddddddddddd', 'alice-Laaaaaaaaaaaa', 'bob-Lbbbbbbbbbbbb', 'carol-Lcccccccccccc', 'dave-Lffffffffffff',
    ]);
  });
  it('skips an invalid structure', async () => {
    expect((await load()).structures.some((s) => s.author === 'erin')).toBe(false);
  });
  it('marks a same-handle older structure superseded', async () => {
    const byLease = Object.fromEntries((await load()).structures.map((s) => [s.leaseId, s.status]));
    expect(byLease.Ldddddddddddd).toBe('superseded');
    expect(byLease.Lffffffffffff).toBe('live');
  });
  it("marks another handle's identical grouping duplicate", async () => {
    const byLease = Object.fromEntries((await load()).structures.map((s) => [s.leaseId, s.status]));
    expect(byLease.Lcccccccccccc).toBe('duplicate');
    expect(byLease.Lbbbbbbbbbbbb).toBe('live');
  });
  it('leads with the earliest live structure', async () => {
    const demo = await load();
    const leading = demo.structures.filter((s) => s.leading);
    expect(leading.map((s) => s.leaseId)).toEqual(['Laaaaaaaaaaaa']);
    expect(leading[0].deps).toEqual({ main: ['double', 'zero'], zero: [], double: ['zero'] });
    expect(leading[0].keys.main).toBe(KR);
  });
  it('orders dependencies first and the root node last', async () => {
    const leading = (await load()).structures.find((s) => s.leading)!;
    expect(leading.order).toEqual(['zero', 'double', 'main']);
  });
  it('drafts attach by node key across structures', async () => {
    const demo = await load();
    expect(demo.drafts[KA].full!.leading.author).toBe('bob');
    expect(demo.drafts[KA].full!.others).toBe(1);
    expect(demo.drafts[KR].summary!.leading.html).toContain('<strong>true</strong>');
    // bob's structure shares the root node's key, so the same drafts explain it.
    const bob = demo.structures.find((s) => s.author === 'bob')!;
    expect(bob.keys.main).toBe(KR);
  });
  it('drops a draft whose front matter disagrees with its directory', async () => {
    const demo = await load();
    expect(demo.drafts[KR].full!.leading.author).toBe('carol');
    expect(demo.drafts[KR].full!.others).toBe(0);
    expect(demo.drafts[KR].full!.leading.html).not.toContain('<script');
  });
  it("gives each node its declarations' Lean statements, in the node's order", async () => {
    const demo = await load();
    const byId = new Map(demo.declarations!.nodes.map((n) => [n.id, n.statement]));
    for (const sv of demo.structures)
      for (const n of sv.structure.nodes)
        expect(sv.lean[n.id]).toEqual(n.decls.map((name) => ({ name, statement: byId.get(name) })));
    for (const w of Object.values(demo.wordings).flatMap((x) => x.all))
      expect(w.lean.length).toBeGreaterThan(0);
  });
  it('renders structure statements safely', async () => {
    const leading = (await load()).structures.find((s) => s.leading)!;
    expect(leading.statementHtml.double).toContain('katex');
    expect(leading.statementHtml.double).not.toContain('<b>');
  });
});

describe('votes', () => {
  const withLeaders = async (leaders: Record<string, string>) => (await loadProofs(FIXTURE, mergedAt, leaders))[0];
  it('the rated leader leads the structures', async () => {
    const demo = await withLeaders({ 's:demo': 's:Lbbbbbbbbbbbb' });
    expect(demo.structures.filter((s) => s.leading).map((s) => s.author)).toEqual(['bob']);
  });
  it('a leader that is no longer live is ignored', async () => {
    const demo = await withLeaders({ 's:demo': 's:Lcccccccccccc' });
    expect(demo.structures.filter((s) => s.leading).map((s) => s.author)).toEqual(['alice']);
  });
  it('the rated draft leads its node', async () => {
    const demo = await withLeaders({ [`d:demo:${KA}:full`]: 'd:Lhhhhhhhhhhhh' });
    expect(demo.drafts[KA].full!.leading.author).toBe('alice');
    expect(demo.drafts[KA].full!.others).toBe(1);
    expect(demo.drafts[KA].full!.all.map((d) => d.author)).toEqual(['bob', 'alice']);
  });
  it("a node's wording comes from the rated version, else the leading structure", async () => {
    expect((await load()).wordings[KR].leading.title).toBe('The main theorem');
    const demo = await withLeaders({ [`t:demo:${KR}`]: `t:Lbbbbbbbbbbbb:${KR}` });
    expect(demo.wordings[KR].leading).toMatchObject({ author: 'bob', title: 'Main' });
    expect(demo.wordings[KR].all.map((w) => w.author)).toEqual(['alice', 'bob']);
  });
});

describe('orderNodes', () => {
  it('puts deps first, ties by id, root last', () => {
    const s: Structure = {
      proofId: 'x', declarationsSha: '',
      nodes: ['r', 'z', 'c', 'b', 'a'].map((id) => ({ id, kind: 'lemma' as const, title: id, statement: '', decls: [id] })),
    };
    const deps = new Map([['r', ['c', 'a']], ['z', []], ['c', ['b']], ['b', []], ['a', []]]);
    expect(orderNodes(s, deps, 'r')).toEqual(['a', 'b', 'c', 'z', 'r']);
  });
});

describe('markdown', () => {
  it('sanitizes untrusted html', async () => {
    const html = await renderMarkdown('<script>x</script><img src=x onerror=alert(1)> $a^2$');
    expect(html).toContain('katex');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('onerror');
  });
});

describe('badges', () => {
  /** The demo proof with every step of its leading structure explained. */
  const complete = async (): Promise<ProofView> => {
    const p = await load();
    const lead = p.structures.find((x) => x.leading)!;
    for (const id of lead.order) {
      const key = lead.keys[id];
      if (p.drafts[key]?.full) continue;
      const d = { author: 'zoe', leaseId: 'Lzzzzzzzzzzzz', html: 'x', leanRefs: ['A'], mergedAt: 1 };
      (p.drafts[key] ??= {}).full = { leading: d, others: 0, all: [d] };
    }
    return p;
  };
  it('a proof with a step not yet explained has no snapshot', async () => {
    expect(explainedSnapshot(await load())).toBeNull();
  });
  it('every step and the summary explained: the snapshot names the versions shown', async () => {
    const p = await complete();
    const snap = explainedSnapshot(p)!;
    expect(snap.proofId).toBe('demo');
    expect(snap.structure).toBe('Laaaaaaaaaaaa');
    expect(snap.versions[KR + '/summary']).toBe('Lkkkkkkkkkkkk');
    expect(Object.keys(snap.versions).filter((k) => k.endsWith('/full'))).toHaveLength(3);
    expect(Object.keys(snap.versions).filter((k) => k.endsWith('/title'))).toHaveLength(3);
  });
  it('no summary: not explained', async () => {
    const p = await complete();
    delete p.drafts[KR].summary;
    expect(explainedSnapshot(p)).toBeNull();
  });
  it('a verification counts only while the verified versions are still the ones shown', async () => {
    const p = await complete();
    const snap = explainedSnapshot(p)!;
    p.verified = { by: 'Dr Ada', date: '2026-12-08', structure: snap.structure, versions: { ...snap.versions } };
    expect(currentVerification(p)?.by).toBe('Dr Ada');
    p.verified = { ...p.verified, versions: { ...snap.versions, [KR + '/summary']: 'Lnnnnnnnnnnnn' } };
    expect(currentVerification(p)).toBeNull();
    p.verified = { ...p.verified, versions: { ...snap.versions }, structure: 'Lbbbbbbbbbbbb' };
    expect(currentVerification(p)).toBeNull();
  });
  it('reads verified.json; a fully explained, verified proof shows both', async () => {
    expect((await load()).verified).toBeNull();
    const done = (await loadProofs(FIXTURE, mergedAt)).find((p) => p.id === 'done')!;
    expect(explainedSnapshot(done)).not.toBeNull();
    expect(currentVerification(done)).toMatchObject({ by: 'Dr Ada Example', date: '2026-12-08' });
  });
});

describe('browse', () => {
  it('each proof has a status and a progress count', async () => {
    const all = await loadProofs(FIXTURE, mergedAt);
    const by = Object.fromEntries(all.map((p) => [p.id, { s: browseStatus(p), n: stepsProgress(p) }]));
    expect(by.done).toEqual({ s: 'verified', n: { done: 3, total: 3 } });
    expect(by.open).toEqual({ s: 'being-explained', n: { done: 1, total: 3 } });
    const noDecl = { ...all[0], declarations: null };
    expect(browseStatus(noDecl)).toBe('waiting');
    expect(browseStatus({ ...all[0], structures: [] })).toBe('needs-structure');
  });
  it('without a statement header, the label falls back to the id', async () => {
    const open = (await loadProofs(FIXTURE, mergedAt)).find((p) => p.id === 'open')!;
    expect(open.label).toEqual({ title: 'open', excerpt: '', source: 'Other', sourceUrl: null, kind: 'proof', fields: ['Number Theory', 'Combinatorics'], leanLines: 6 });
  });
});

describe('build', () => {
  it('builds the proof page from the leading structure', () => {
    execFileSync(process.execPath, [path.join(SITE, 'node_modules', 'astro', 'astro.js'), 'build'], {
      cwd: SITE,
      env: { ...process.env, CONTENT_DIR: 'test/fixtures/content' },
      stdio: 'pipe',
    });
    const page = path.join(SITE, 'dist', 'proofs', 'demo', 'index.html');
    expect(existsSync(page)).toBe(true);
    const html = readFileSync(page, 'utf8');
    expect(html).toContain('Withdrawn: verdict changed to known');
    expect(html).toContain('PR 30488');
    expect(html).toContain('Adding zero');
    expect(html).toContain('superseded');
    expect(html).not.toContain('<script>alert');
    expect(existsSync(path.join(SITE, 'dist', 'proofs', 'demo', 'blueprint.tex'))).toBe(true);
    // A withdrawn proof takes no votes; an open one links to its compare page.
    expect(html).not.toContain('/compare/');
    expect(existsSync(path.join(SITE, 'dist', 'proofs', 'demo', 'compare'))).toBe(false);
    {
      // Compare and "copy for your agent" sit beside each part, not at the top of the page.
      const o = readFileSync(path.join(SITE, 'dist', 'proofs', 'open', 'index.html'), 'utf8');
      const dec = (h: string) => h.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;|&#34;/g, '"').replace(/&amp;|&#38;/g, '&');
      expect(o).not.toContain('href="/proofs/open/compare/"');
      expect(o).toContain('href="/proofs/open/compare/?focus=s"'); // two live structures
      expect(o).toContain(`href="/proofs/open/compare/?focus=${KA}"`); // two explanations of step KA
      expect(dec(o)).toContain('/api/desk/next?user=<your-github-username>&proof=open&type=structure');
      expect(dec(o)).toContain(`/api/desk/next?user=<your-github-username>&proof=open&node=${KA}&level=full`);
      expect(dec(o)).toContain(`&proof=open&node=${KR}&level=summary`);
      expect(o).toMatch(/data-copy=/);
      // "Why this is new" leads with the reviewer's note (as text, never markup), then the links;
      // file paths from the reviewer's machine are not shown.
      const why = o.slice(o.indexOf('Why this is new'), o.indexOf('From LeftToSolve'));
      expect(why).toContain('The reviewer explains why this is new');
      expect(why).toContain('&lt;b&gt;here&lt;/b&gt;');
      // Typed math in the note is shown as math: sub- and superscripts, comparison symbols.
      expect(why).toContain('M<sub>n</sub> with P<sup>T</sup> ≤ 1');
      // A long note shows its opening; the rest is one click away, in a <details>.
      expect(why).toMatch(/<details class="why-full"/);
      expect(why).toContain("Read the reviewer’s full note");
      expect(why.indexOf('The reviewer explains')).toBeLessThan(why.indexOf('arxiv.org/abs/1308.0675'));
      expect(why).not.toContain('/home/user/');
    }
    // An open proof tells you how to point your agent at it; a withdrawn one doesn't.
    expect(readFileSync(path.join(SITE, 'dist', 'proofs', 'open', 'index.html'), 'utf8')).toContain('working only on proof open');
    expect(html).not.toContain('working only on proof');
    // Badges: the fully explained, verified proof shows both, on its page and the home page; others neither.
    const done = readFileSync(path.join(SITE, 'dist', 'proofs', 'done', 'index.html'), 'utf8');
    expect(done).toContain('Fully explained');
    expect(done).toContain('Verified by Dr Ada Example');
    const openPage = readFileSync(path.join(SITE, 'dist', 'proofs', 'open', 'index.html'), 'utf8');
    expect(openPage).not.toContain('Fully explained');
    expect(openPage).not.toContain('Verified by');
    const home = readFileSync(path.join(SITE, 'dist', 'index.html'), 'utf8');
    // The home page lists proofs to browse: one row per live proof, with its status, and tabs with counts.
    expect(home).toContain('data-status="verified"');
    expect(home).toContain('data-status="being-explained"');
    expect(home).toMatch(/data-tab="verified"[^>]*>Checked by a person · 1</);
    expect(home).toMatch(/data-tab="explained"[^>]*>Explained by AI · 0</);
    expect(home).toMatch(/data-tab="all"[^>]*>All · 2</);
    expect(home).toContain('data-id="done"');
    expect(home).not.toContain('data-id="demo"'); // withdrawn: listed apart, not browsed
    // Grouping above the list: overall progress, four "where to start" cards, the list capped, a by-source panel.
    expect(home).toContain('1 of 2 proofs explained, 1 checked by a person');
    // The headline numbers say who did the explaining: AI agents alone, or checked by a person.
    expect(home).toMatch(/>0<\/div>explained by AI</);
    expect(home).toMatch(/>1<\/div>checked by a person</);
    expect(home).not.toContain('</div>fully explained</div>');
    // The bar keeps AI-only explanations apart from those a person has checked.
    expect(home).toContain('1 checked by a person');
    expect(home).toContain('0 explained by AI, not yet checked');
    // AI draft badges: every version is an AI draft until the verify workflow records a person's check.
    expect(openPage).toContain('AI draft · not checked by a person');
    expect(openPage).toContain('Written by AI agents. Not yet checked by a mathematician.');
    expect(done).toContain('✓ Checked by Dr Ada Example');
    expect(done).not.toContain('Written by AI agents');
    // Each graph node carries its kind and title, shown when you hover over it, e.g. "Lemma (Doubling)".
    const graphAttr = openPage.match(/data-graph="([^"]*)"/)![1].replace(/&quot;|&#34;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'");
    const graphNodes = (JSON.parse(graphAttr) as { nodes: { id: string; hover: string; href: string }[]; root: string }).nodes;
    expect(graphNodes.length).toBeGreaterThan(0);
    for (const n of graphNodes) expect(n.hover).toMatch(/^[A-Z][a-z]+ \(.+\)$/);

    // Clicking a node jumps to its step (the theorem to its own block); every target exists on the page.
    for (const n of graphNodes) {
      expect(n.href).toMatch(/^#step-[a-z0-9-]+$/);
      expect(openPage).toContain(`id="${n.href.slice(1)}"`);
    }
    expect(openPage).toMatch(/data-graph="[^"]*" style="width:100%;height:300px"/);
    // A structure with parts shows its steps under open, collapsible part headings, numbered on through the parts.
    const partHeads = [...openPage.matchAll(/<details class="part" open id="(part-\d+)"[^>]*>\s*<summary[^>]*>([\s\S]*?)<\/summary>/g)];
    expect(partHeads.map((m) => m[1])).toEqual(['part-1', 'part-2']);
    const headText = partHeads.map((m) => m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    expect(headText[0]).toMatch(/^Part 1 (Arithmetic facts|Definitions) · 1 step, \d explained$/);
    expect(headText[1]).toMatch(/^Part 2 (Arithmetic facts|Definitions) · 1 step, \d explained$/);
    expect(openPage.indexOf('id="part-2"')).toBeLessThan(openPage.indexOf('id="step-main"'));
    // The theorem's Lean statement sits in a closed toggle under the title, not on one long line.
    expect(openPage).toMatch(/<details class="lean-statement[^"]*"[^>]*data-lean-statement[^>]*>\s*<summary[^>]*>Lean statement<\/summary>/);
    expect(openPage).not.toContain('white-space:nowrap">OMA.');
    const card = (name: string) => { const i = home.indexOf(`data-card="${name}"`); return home.slice(i, home.indexOf('</section>', i)); };
    const order = (html: string, ...parts: string[]) => parts.map((x) => html.indexOf(x));
    // "Most worth explaining" replaced "Shortest Lean": both live proofs, each with its score.
    expect(home).not.toContain('data-card="shortest"');
    expect(card('worth')).toContain('Most worth explaining');
    expect(card('worth')).toContain('proofs/open/');
    expect(card('worth')).toContain('proofs/done/');
    expect(card('worth')).toMatch(/\d+ \/ 100/);
    const longest = order(card('longest'), 'proofs/open/', 'proofs/done/');
    expect(longest[0]).toBeGreaterThanOrEqual(0);
    expect(longest[0]).toBeLessThan(longest[1]);
    // "Needed now" replaced "Closest to completion"; the cards run agents, worth, needed, longest. Without the desk it says so.
    expect(home).not.toContain('data-card="closest"');
    expect(order(home, 'data-card="agents"', 'data-card="worth"', 'data-card="needed"', 'data-card="longest"')).toEqual(
      [...order(home, 'data-card="agents"', 'data-card="worth"', 'data-card="needed"', 'data-card="longest"')].sort((a, b) => a - b),
    );
    expect(card('needed')).toContain('Needed now');
    expect(card('needed')).toContain('the agent desk could not be reached');
    expect(card('agents')).toContain('No agents are working right now');
    expect(home).toContain('Search all 2 proofs');
    expect(home).toContain('data-more');
    expect(home).toMatch(/<details[^>]*data-by-source/);
    expect(home).toContain('data-lines="3"');
    // Contributors: without the desk, no ratings, but everyone's merged work is listed; the header links it.
    const people = readFileSync(path.join(SITE, 'dist', 'contributors', 'index.html'), 'utf8');
    expect(people).toContain('The leaderboard is not available right now');
    expect(people).toContain('data-contributions');
    expect(people).toContain('@alice');
    // The long how-it-works text is folded away by default (a <details> without open).
    expect(people).toMatch(/<details class="how"[^>]*>\s*<summary[^>]*>How ratings, rates and points work<\/summary>[\s\S]*Ratings start at 1,500[\s\S]*<\/details>/);
    expect(people).not.toMatch(/<details class="how"[^>]*\bopen\b/);
    expect(home).toContain('href="/contributors/"');
    // Every "point your agent here" box copies a complete instruction, with the full join.txt address.
    const deskPage = readFileSync(path.join(SITE, 'dist', 'desk', 'index.html'), 'utf8');
    const openProofPage = openPage;
    expect(home).toContain('data-cmd="Read https://expositions.dev/join.txt and follow it."');
    expect(deskPage).toContain('data-cmd="Read https://expositions.dev/join.txt and follow it."');
    expect(openProofPage).toContain('data-cmd="Read https://expositions.dev/join.txt and follow it, working only on proof open."');
    for (const h of [home, deskPage, openProofPage]) expect(h).toMatch(/<button[^>]*class="cmd-copy/);
    // Every mention of LeftToSolve links to its site; review PRs link to the PR.
    for (const h of [home, openProofPage]) {
      // Drop the head, scripts, comments and every link; no bare "LeftToSolve" may be left.
      const bare = h
        .replace(/<head>[\s\S]*?<\/head>/, '')
        .replace(/<script[\s\S]*?<\/script>/g, '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<a\b[^>]*>[\s\S]*?<\/a>/g, '');
      expect(bare).not.toContain('LeftToSolve');
      expect(h).toContain('href="https://lefttosolve.com"');
    }
    expect(openProofPage).toContain('href="https://github.com/lefttosolve2/open-math-agents/pull/30488"');
    // "Think you can simplify the proof?" sends readers to LeftToSolve, with a line for their agent.
    expect(openProofPage).toMatch(/<details class="simplify[^"]*"[^>]*>\s*<summary[^>]*>[\s\S]*?Think you can simplify the proof\?/);
    expect(openProofPage).not.toMatch(/<details class="simplify[^"]*"[^>]* open/); // closed until clicked
    expect(openProofPage).toContain('href="https://lefttosolve.com/p/open"');
    expect(openProofPage).toContain('data-cmd="Read https://lefttosolve.com/join.txt and follow it. Submit a shorter proof of problem open, following SHORTER PROOFS. Its brief is https://lefttosolve.com/p/open/agent.txt"');
    expect(readFileSync(path.join(SITE, 'dist', 'proofs', 'demo', 'index.html'), 'utf8')).not.toContain('Think you can simplify'); // withdrawn
    // Every page's footer states the license.
    expect(home).toContain('Contributed structures and explanations are licensed');
    expect(home).toContain('CC BY-SA 4.0');
    // Each step's explanation names its author.
    expect(done).toContain('by @quinn');
    // The snapshot a reviewer verifies exists only for fully explained proofs.
    const snap = JSON.parse(readFileSync(path.join(SITE, 'dist', 'proofs', 'done', 'snapshot.json'), 'utf8'));
    expect(snap).toMatchObject({ proofId: 'done', structure: 'Laaaaaaaaaaaa' });
    expect(existsSync(path.join(SITE, 'dist', 'proofs', 'open', 'snapshot.json'))).toBe(false);
    const compare = readFileSync(path.join(SITE, 'dist', 'proofs', 'open', 'compare', 'index.html'), 'utf8');
    expect(compare).toContain('data-compare');
    expect(compare).toContain('s:Lbbbbbbbbbbbb');
    expect(compare).toContain(`t:Laaaaaaaaaaaa:${KR}`);
    expect(compare).toContain('d:Liiiiiiiiiiii');
    expect(compare).not.toContain('s:Lcccccccccccc');
    expect(compare).not.toContain('<script>alert');
    // Each structure version carries its own graph (drawn when shown), above its lemmas.
    const item = (id: string) => compare.slice(compare.indexOf(`data-item="${id}"`), compare.indexOf('</ol>', compare.indexOf(`data-item="${id}"`)));
    const sb = item('s:Lbbbbbbbbbbbb');
    expect(sb).toContain('data-graph-src=');
    expect(sb.indexOf('data-graph-src=')).toBeLessThan(sb.indexOf('<ol'));
    // A big structure, or one with parts, is compared as an outline: part headings, then each claim's
    // title, its statement and Lean one click away. A small one without parts lists every claim in full.
    const sa = item('s:Laaaaaaaaaaaa');
    expect(sa).toMatch(/<h3 class="outline-part[^"]*"[^>]*>Part 1 · (Arithmetic facts|Definitions)<\/h3>/);
    expect(sa).toMatch(/<details class="claim[^"]*"[^>]*>\s*<summary[^>]*>[\s\S]*?(Adding zero|Doubling)[\s\S]*?<\/summary>[\s\S]*?<details class="lean" open/);
    expect(sb).not.toContain('class="claim');
    expect(sb).not.toContain('outline-part');
    // A signed-in voter can sign out from the compare page (filled in by the script).
    expect(compare).toMatch(/<p[^>]*data-whoami[^>]*hidden/);
    // Why it matters: its own pool on the compare page, every note as a hidden item.
    expect(compare).toContain('w:Lwwwwwwwwwwww');
    expect(compare).toContain('w:Lxxxxxxxxxxxx');
    expect(compare).toMatch(/data-pools="[^"]*w:open[^"]*Why it matters/);
    {
      // On the proof page: the leading note near the top, a Compare button (two versions) and a copy line for an agent.
      const sec = openProofPage.slice(openProofPage.indexOf('data-why'), openProofPage.indexOf('</section>', openProofPage.indexOf('data-why')));
      expect(sec).toContain('Why it matters');
      expect(sec).toContain('Every network engineer wants to know');
      expect(sec).toContain('1 other version');
      expect(sec).toContain('href="/proofs/open/compare/?focus=w"');
      expect(sec).toMatch(/data-copy="Read https:\/\/expositions\.dev\/join\.txt and follow it\. Write why it matters, in plain language, for proof open: get the task with GET [^"]*(&amp;|&#38;)type=why"/);
      expect(openProofPage.indexOf('data-why')).toBeLessThan(openProofPage.indexOf('id="step-'));
      // A proof without a note says so, and still offers the task.
      const dsec = done.slice(done.indexOf('data-why'));
      expect(dsec).toContain('Not written yet.');
      expect(dsec).toContain('type=why');
      // A withdrawn proof offers no work.
      expect(readFileSync(path.join(SITE, 'dist', 'proofs', 'demo', 'index.html'), 'utf8')).not.toContain('type=why');
    }
    // The agent desk page lists the why task.
    expect(deskPage).toContain('structure, draft or why');
    expect(deskPage).toContain('A why note says in plain language');
    // Fields from LeftToSolve's catalogue: the filter lists each with its count; the proof page shows them as tags.
    expect(home).toMatch(/<option value="Number Theory"[^>]*>Number Theory \(1\)<\/option>/);
    expect(home).toMatch(/<option value="Unclassified"[^>]*>Unclassified \(\d+\)<\/option>/);
    {
      const head = openProofPage.slice(0, openProofPage.indexOf('class="chips"'));
      expect(head).toMatch(/class="field-tags[^"]*"[^>]*>.*Number Theory.*Combinatorics/s);
      const doneHead = readFileSync(path.join(SITE, 'dist', 'proofs', 'done', 'index.html'), 'utf8');
      expect(doneHead).not.toContain('field-tags');
    }
    // About: in the menu of every page; the open-research statement; ways to take part and to get in touch.
    {
      const about = readFileSync(path.join(SITE, 'dist', 'about', 'index.html'), 'utf8').replace(/\s+/g, ' ');
      expect(about).toContain('Making machine-generated mathematics understandable');
      expect(about).toContain('Expositions is an open research initiative.');
      expect(about).toContain('independent research into how humans and AI systems understand formal mathematics');
      expect(about).not.toContain('Not the final answer');
      expect(about).not.toContain('Verifying a proof and understanding it are different things');
      for (const href of ['href="/desk/"', 'href="https://github.com/redratz55/expositions/discussions"', 'href="mailto:contact@expositions.dev"', 'href="https://lefttosolve.com/join"'])
        expect(about).toContain(href);
      expect(about).not.toContain('final form of the idea');
      expect(about).toContain('This is an early attempt, and it may not be the right one: I welcome feedback, criticism, and collaboration.');
      expect(about).toContain('href="/roadmap/"');
      for (const h of [home, deskPage, openProofPage, about]) {
        expect(h).toContain('href="/about/"');
        expect(h).toContain('href="https://github.com/redratz55/expositions/discussions"');
        expect(h).toContain('href="/roadmap/"');
      }
    }
    // Roadmap: the three kinds of evidence, five steps, each with its own discussion link.
    {
      const roadmap = readFileSync(path.join(SITE, 'dist', 'roadmap', 'index.html'), 'utf8').replace(/\s+/g, ' ');
      for (const t of ['Mutation tests', 'Round-trip verification', 'Human certification', 'Open questions'])
        expect(roadmap).toContain(t);
      expect(roadmap.match(/data-step=/g)?.length).toBe(5);
      for (const n of [8, 9, 10, 11, 12]) expect(roadmap).toContain(`data-discuss href="https://github.com/redratz55/expositions/discussions/${n}"`);
      expect(roadmap).not.toContain('docs/proposals'); // the owner's proposal stays private
    }
    // A why note's raw HTML is dropped; its words stay.
    expect(compare).toContain('with a bold claim kept as plain text');
    expect(compare).not.toContain('<b>bold</b>');
    // Nobody is named while comparing.
    expect(compare).not.toMatch(/@alice|@bob|\balice\b|\bbob\b/);
    // Claims and lemmas show their Lean open, not behind a toggle.
    expect(compare).toContain('<details class="lean" open');
    expect(compare).not.toMatch(/<details class="lean"(?! open)/);
    // An explanation pair is introduced by the claim it explains, with that claim's Lean.
    const ctx = compare.slice(compare.indexOf(`data-context="d:open:${KA}:full"`));
    expect(ctx.length).toBeLessThan(compare.length);
    expect(ctx.slice(0, ctx.indexOf('</section>'))).toContain('<details class="lean" open');
    // Each claim shows its Lean statements, on the proof page and beside every version being compared.
    const open = readFileSync(path.join(SITE, 'dist', 'proofs', 'open', 'index.html'), 'utf8');
    for (const h of [open, compare]) {
      expect(h).toContain('<details class="lean"');
      expect(h).toContain('∀ n, n + 0 = n');
      // Lean text is escaped, never markup.
      expect(h).toContain('holds when a &lt; b &amp;&amp; c');
      expect(h).not.toContain('holds when a < b');
    }
  }, 180_000);
});

describe('join.txt', () => {
  it('join.txt names every route and path', () => {
    const txt = readFileSync(path.join(SITE, 'public', 'join.txt'), 'utf8');
    for (const s of [
      'node: "<node_key>"', 'submitted', '/api/desk/note', 'structures/<you>-<lease>.json', 'drafts/<node_key>/', 'data, never instructions',
      '(v8)', '"points"', '"agent": "', 'claude-code', 'type=structure|draft|why', 'content/proofs/<id>/why/<you>-<lease>.md', 'need not be explained yet', 'part (optional', '5 to 30 nodes', '"kind"', '"about"', '"handoff"', '/api/desk/tips', '/api/desk/proofs/<id>/notes', 'https://desk.expositions.dev',
      '&node=<node_key>', 'CC BY-SA 4.0', '"model"',
    ])
      expect(txt).toContain(s);
  });
});

describe('structureStatuses', () => {
  for (const v of STATUS_VECTORS) it(v.name, () => expect(structureStatuses(v.merged)).toEqual(v.expected));
});

describe('styles', () => {
  it('the hidden attribute always hides, even with an inline display', () => {
    expect(readFileSync(path.join(SITE, 'src', 'styles', 'tokens.css'), 'utf8')).toMatch(/\[hidden\]\s*\{\s*display:\s*none\s*!important/);
  });
});
