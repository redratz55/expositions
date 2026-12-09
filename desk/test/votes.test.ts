import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { call, signIn } from './session';
import { seedDraft, seedProof, seedStructure } from './helpers';
import { resetDb } from './reset';

const K = (c: string) => c.repeat(16);
const L = (c: string) => 'L' + c.repeat(12);
const SITE = { origin: 'https://site.test', 'content-type': 'application/json' };

beforeEach(async () => {
  await resetDb();
  await seedProof('p');
  // Two live structures by alice and bob sharing node K(a); one superseded structure by carol.
  await seedStructure({ leaseId: L('a'), proofId: 'p', user: 'alice', rootKey: K('a'), nodes: [{ key: K('a'), deps: [] }] });
  await seedStructure({ leaseId: L('b'), proofId: 'p', user: 'bob', rootKey: K('a'), nodes: [{ key: K('a'), deps: [] }, { key: K('b'), deps: [] }] });
  await seedStructure({ leaseId: L('c'), proofId: 'p', user: 'carol', status: 'superseded', rootKey: K('a'), nodes: [{ key: K('a'), deps: [] }] });
  // Three merged drafts of node K(a).
  await seedDraft({ leaseId: L('d'), proofId: 'p', user: 'dave', nodeKey: K('a') });
  await seedDraft({ leaseId: L('e'), proofId: 'p', user: 'erin', nodeKey: K('a') });
  await seedDraft({ leaseId: L('f'), proofId: 'p', user: 'alice', nodeKey: K('a') });
});

const vote = (cookie: string, body: unknown, headers: Record<string, string> = SITE) =>
  call('/api/votes', { method: 'POST', headers: { ...headers, cookie }, body: JSON.stringify(body) });
const next = async (cookie: string, q = '') => call(`/api/votes/next?proof=p${q}`, { headers: { cookie } });

describe('next pair', () => {
  it('needs a session', async () => {
    expect((await call('/api/votes/next?proof=p')).status).toBe(401);
  });
  it('pairs only current versions within one pool', async () => {
    const cookie = await signIn('zoe');
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const r = await next(cookie);
      const { pool, a, b } = (await r.json()) as { pool: string; a: string; b: string };
      seen.add(`${pool} ${a} ${b}`);
    }
    expect([...seen].sort()).toEqual([
      `d:p:${K('a')}:full d:${L('d')} d:${L('e')}`,
      `d:p:${K('a')}:full d:${L('d')} d:${L('f')}`,
      `d:p:${K('a')}:full d:${L('e')} d:${L('f')}`,
      `s:p s:${L('a')} s:${L('b')}`,
      `t:p:${K('a')} t:${L('a')}:${K('a')} t:${L('b')}:${K('a')}`,
    ]);
  });
  it('never offers your own work', async () => {
    const cookie = await signIn('alice');
    for (let i = 0; i < 20; i++) {
      const r = await next(cookie);
      const { a, b } = (await r.json()) as { a: string; b: string };
      expect([a, b]).toEqual([`d:${L('d')}`, `d:${L('e')}`]);
    }
  });
  it('skips pairs you voted on, then pairs you asked to skip, then answers 204', async () => {
    const cookie = await signIn('alice');
    expect((await vote(cookie, { pool: `d:p:${K('a')}:full`, a: `d:${L('d')}`, b: `d:${L('e')}`, winner: `d:${L('d')}` })).status).toBe(201);
    expect((await next(cookie)).status).toBe(204);
    const zoe = await signIn('zoe');
    const skip = `&skip=${encodeURIComponent(`s:${L('a')},s:${L('b')};t:${L('a')}:${K('a')},t:${L('b')}:${K('a')}`)}`;
    for (let i = 0; i < 10; i++) expect(((await (await next(zoe, skip)).json()) as { pool: string }).pool).toBe(`d:p:${K('a')}:full`);
  });
  it('focus=s offers only structures; focus=<node key> only that step\'s wordings and explanations', async () => {
    const zoe = await signIn('zoe');
    for (let i = 0; i < 10; i++) expect(((await (await next(zoe, '&focus=s')).json()) as { pool: string }).pool).toBe('s:p');
    const pools = new Set<string>();
    for (let i = 0; i < 30; i++) pools.add(((await (await next(zoe, `&focus=${K('a')}`)).json()) as { pool: string }).pool);
    expect([...pools].sort()).toEqual([`d:p:${K('a')}:full`, `t:p:${K('a')}`]);
    expect((await next(zoe, `&focus=${K('b')}`)).status).toBe(204); // one version only: nothing to compare
    expect((await next(zoe, '&focus=nope')).status).toBe(400);
  });
  it('prefers the least-voted pair', async () => {
    const zoe = await signIn('zoe');
    const others = ['yan', 'xia'];
    for (const u of others) {
      const c = await signIn(u);
      await vote(c, { pool: 's:p', a: `s:${L('a')}`, b: `s:${L('b')}`, winner: `s:${L('a')}` });
      await vote(c, { pool: `t:p:${K('a')}`, a: `t:${L('a')}:${K('a')}`, b: `t:${L('b')}:${K('a')}`, winner: `t:${L('b')}:${K('a')}` });
      await vote(c, { pool: `d:p:${K('a')}:full`, a: `d:${L('d')}`, b: `d:${L('e')}`, winner: `d:${L('d')}` });
      await vote(c, { pool: `d:p:${K('a')}:full`, a: `d:${L('d')}`, b: `d:${L('f')}`, winner: `d:${L('d')}` });
    }
    for (let i = 0; i < 10; i++) expect(((await (await next(zoe)).json()) as { a: string; b: string }).b).toBe(`d:${L('f')}`);
  });
});

describe('vote', () => {
  it('needs a session and the site origin', async () => {
    const body = { pool: 's:p', a: `s:${L('a')}`, b: `s:${L('b')}`, winner: `s:${L('a')}` };
    expect((await call('/api/votes', { method: 'POST', headers: SITE, body: JSON.stringify(body) })).status).toBe(401);
    const cookie = await signIn('zoe');
    expect((await vote(cookie, body, { origin: 'https://evil.test', 'content-type': 'application/json' })).status).toBe(401);
    expect((await vote(cookie, body)).status).toBe(201);
  });
  it('refuses items outside the pool, stale versions and a winner that is neither', async () => {
    const cookie = await signIn('zoe');
    expect((await vote(cookie, { pool: 's:p', a: `s:${L('a')}`, b: `s:${L('c')}`, winner: `s:${L('a')}` })).status).toBe(400);
    expect((await vote(cookie, { pool: 's:p', a: `s:${L('a')}`, b: `d:${L('d')}`, winner: `s:${L('a')}` })).status).toBe(400);
    expect((await vote(cookie, { pool: 's:p', a: `s:${L('a')}`, b: `s:${L('b')}`, winner: `s:${L('c')}` })).status).toBe(400);
    expect((await vote(cookie, { pool: 's:q', a: `s:${L('a')}`, b: `s:${L('b')}`, winner: `s:${L('a')}` })).status).toBe(400);
  });
  it('refuses a pair containing your own work', async () => {
    const cookie = await signIn('alice');
    const r = await vote(cookie, { pool: 's:p', a: `s:${L('a')}`, b: `s:${L('b')}`, winner: `s:${L('a')}` });
    expect(r.status).toBe(403);
    expect(await r.json()).toEqual({ error: 'own_work' });
  });
  it('voting again on a pair replaces the choice', async () => {
    const cookie = await signIn('zoe');
    await vote(cookie, { pool: 's:p', a: `s:${L('b')}`, b: `s:${L('a')}`, winner: `s:${L('a')}` });
    await vote(cookie, { pool: 's:p', a: `s:${L('a')}`, b: `s:${L('b')}`, winner: `s:${L('b')}` });
    const rows = (await env.DB.prepare('SELECT a, b, winner FROM votes').all()).results;
    expect(rows).toEqual([{ a: `s:${L('a')}`, b: `s:${L('b')}`, winner: `s:${L('b')}` }]);
  });
  it('a renamed account keeps its votes and its authorship', async () => {
    const zoe = await signIn('zoe', undefined, 5);
    await vote(zoe, { pool: 's:p', a: `s:${L('a')}`, b: `s:${L('b')}`, winner: `s:${L('a')}` });
    const zoey = await signIn('zoey', undefined, 5);
    await vote(zoey, { pool: 's:p', a: `s:${L('a')}`, b: `s:${L('b')}`, winner: `s:${L('b')}` });
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM votes').first<{ n: number }>())!.n).toBe(1);
    await signIn('alice', undefined, 9);
    const alicia = await signIn('alicia', undefined, 9);
    expect((await vote(alicia, { pool: 's:p', a: `s:${L('a')}`, b: `s:${L('b')}`, winner: `s:${L('a')}` })).status).toBe(403);
  });
  it('caps votes per person per day', async () => {
    const cookie = await signIn('zoe', undefined, 5);
    const now = Date.now();
    await env.DB.batch(
      Array.from({ length: 300 }, (_, i) =>
        env.DB.prepare(`INSERT INTO votes (proof_id, pool, a, b, winner, voter_id, github_user, created_at) VALUES ('x', 's:x', ?, ?, ?, 5, 'zoe', ?)`)
          .bind(`s:a${i}`, `s:b${i}`, `s:a${i}`, now),
      ),
    );
    const r = await vote(cookie, { pool: 's:p', a: `s:${L('a')}`, b: `s:${L('b')}`, winner: `s:${L('a')}` });
    expect(r.status).toBe(429);
  });
});

const insertVotes = (pool: string, a: string, b: string, winner: string, n: number, voter0: number) =>
  env.DB.batch(
    Array.from({ length: n }, (_, i) =>
      env.DB.prepare(`INSERT INTO votes (proof_id, pool, a, b, winner, voter_id, github_user, created_at) VALUES ('p', ?, ?, ?, ?, ?, 'v', 0)`)
        .bind(pool, a < b ? a : b, a < b ? b : a, winner, voter0 + i),
    ),
  );

describe('ratings and leaders', () => {
  it('a version that is no longer current cannot lead', async () => {
    // carol's superseded structure beats alice's; alice's beats bob's.
    await insertVotes('s:p', `s:${L('a')}`, `s:${L('c')}`, `s:${L('c')}`, 6, 100);
    await insertVotes('s:p', `s:${L('a')}`, `s:${L('b')}`, `s:${L('a')}`, 5, 200);
    expect(await (await call('/api/votes/leaders')).json()).toEqual({ leaders: { 's:p': `s:${L('a')}` } });
  });
  it('leaders are recomputed at most every 5 minutes', async () => {
    expect(await (await call('/api/votes/leaders')).json()).toEqual({ leaders: {} });
    await insertVotes('s:p', `s:${L('a')}`, `s:${L('b')}`, `s:${L('b')}`, 5, 300);
    expect(await (await call('/api/votes/leaders')).json()).toEqual({ leaders: {} });
    await env.DB.prepare('UPDATE cached SET at = 0').run();
    expect(await (await call('/api/votes/leaders')).json()).toEqual({ leaders: { 's:p': `s:${L('b')}` } });
  });
  it('rates from all votes and names a leader after 5 votes', async () => {
    for (const u of ['u1', 'u2', 'u3', 'u4', 'u5']) {
      const c = await signIn(u);
      await vote(c, { pool: 's:p', a: `s:${L('a')}`, b: `s:${L('b')}`, winner: `s:${L('b')}` });
    }
    const r = (await (await call('/api/votes/ratings?proof=p')).json()) as { ratings: Record<string, Record<string, { rating: number; votes: number }>> };
    expect(r.ratings['s:p'][`s:${L('b')}`].votes).toBe(5);
    expect(r.ratings['s:p'][`s:${L('b')}`].rating).toBeGreaterThan(1500);
    expect(await (await call('/api/votes/leaders')).json()).toEqual({ leaders: { 's:p': `s:${L('b')}` } });
  });
});

describe('board: ratings of people and models', () => {
  const setModel = (lease: string, model: string) => env.DB.prepare('UPDATE leases SET model = ? WHERE id = ?').bind(model, lease).run();
  type Row = { name: string; rating: number; matches: number; wins: number; provisional: boolean };
  type BoardJson = { people: Record<string, Row[]>; models: Record<string, Row[]>; versions: Record<string, { rating: number; votes: number }> };
  it('counts each vote for the authors and models, in the structures or steps track', async () => {
    await setModel(L('d'), 'model-x');
    await setModel(L('e'), 'model-y');
    await insertVotes('s:p', `s:${L('a')}`, `s:${L('b')}`, `s:${L('b')}`, 3, 400); // bob beats alice
    await insertVotes(`d:p:${K('a')}:full`, `d:${L('d')}`, `d:${L('e')}`, `d:${L('d')}`, 2, 500); // dave (x) beats erin (y)
    const b = (await (await call('/api/votes/board')).json()) as BoardJson;
    expect(b.people.structures.map((r) => [r.name, r.matches, r.wins])).toEqual([['bob', 3, 3], ['alice', 3, 0]]);
    expect(b.people.steps.map((r) => r.name)).toEqual(['dave', 'erin']);
    expect(b.people.steps[0].provisional).toBe(true);
    expect(b.models.structures).toEqual([]); // structures have no declared model here
    expect(b.models.steps.map((r) => [r.name, r.wins])).toEqual([['model-x', 2], ['model-y', 0]]);
    expect(b.versions[`s:${L('b')}`].votes).toBe(3);
    expect(b.versions[`s:${L('b')}`].rating).toBeGreaterThan(1500);
  });

  it('names the model each version was written with, even before any vote', async () => {
    await setModel(L('d'), 'model-x');
    const b = (await (await call('/api/votes/board')).json()) as BoardJson & { leaseModels: Record<string, string> };
    expect(b.leaseModels[L('d')]).toBe('model-x');
    expect(b.leaseModels[L('a')]).toBeUndefined(); // no model declared
  });
});

describe('board: harnesses and rates', () => {
  const set = (lease: string, model: string, agent: string, status: string) =>
    env.DB.prepare('UPDATE leases SET model = ?, agent = ?, status = ? WHERE id = ?').bind(model, agent, status, lease).run();
  type Row = { name: string };
  type RateJson = { name: string; taken: number; reached: number; passed: number; firstTry: number; finished: number; completed: number };
  it('board rates harnesses and reports rates', async () => {
    await set(L('d'), 'model-x', 'claude-code', 'completed');
    await env.DB.prepare('UPDATE leases SET pr_number = 7 WHERE id = ?').bind(L('d')).run(); // a completed lease passed the gate
    await set(L('e'), 'model-y', 'codex', 'released');
    await env.DB.prepare(`INSERT INTO gate_results (lease_id, at, codes) VALUES (?, 1, '["bad_draft"]')`).bind(L('d')).run();
    await insertVotes(`d:p:${K('a')}:full`, `d:${L('d')}`, `d:${L('e')}`, `d:${L('d')}`, 2, 500);
    const b = (await (await call('/api/votes/board')).json()) as {
      agents: Record<string, Row[]>;
      rates: { models: Record<string, RateJson[]>; agents: Record<string, RateJson[]> } & Record<string, unknown>;
    };
    expect(b.agents.steps.map((r) => r.name)).toEqual(['claude-code', 'codex']);
    expect(b.rates.models.steps.find((r) => r.name === 'model-x')).toMatchObject({ taken: 1, reached: 1, passed: 1, firstTry: 0, finished: 1, completed: 1 });
    expect(b.rates.agents.steps.find((r) => r.name === 'codex')).toMatchObject({ taken: 1, reached: 1, passed: 1, finished: 1, completed: 0 }); // passed, then its PR was closed
    expect(Object.keys(b.rates).sort()).toEqual(['agents', 'models']); // nothing per person
  });
  it('counts failed gate runs through an index on lease_id', async () => {
    const ix = await env.DB.prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'gate_results' AND sql LIKE '%lease_id%'`).all<{ name: string }>();
    expect(ix.results.length).toBeGreaterThan(0);
  });
});

describe('checkout records the declared agent', () => {
  it('tidies the harness name, refuses a bad one, and keeps the latest', async () => {
    const t = (await env.DB.prepare(`INSERT INTO tasks (id, proof_id, type, node_key, level, status, created_at) VALUES ('T2', 'p', 'draft', ?, 'full', 'open', 0) RETURNING id`).bind(K('c')).first<{ id: string }>())!;
    const post = (body: unknown) =>
      call('/api/desk/checkout', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '9.9.9.7' }, body: JSON.stringify(body) });
    const bad = await post({ task_id: t.id, github_user: 'zed', agent: 'bad<x>' });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: 'bad_request' });
    const r = await post({ task_id: t.id, github_user: 'zed', agent: 'Claude Code' });
    expect(r.status).toBe(201);
    const { lease_id } = (await r.json()) as { lease_id: string };
    const agentOf = async () => (await env.DB.prepare('SELECT agent FROM leases WHERE id = ?').bind(lease_id).first<{ agent: string | null }>())!.agent;
    expect(await agentOf()).toBe('claude-code');
    expect((await post({ task_id: t.id, github_user: 'zed', agent: 'codex' })).status).toBeLessThan(300);
    expect(await agentOf()).toBe('codex');
  });
  it('leaves the harness empty when none is given', async () => {
    const t = (await env.DB.prepare(`INSERT INTO tasks (id, proof_id, type, node_key, level, status, created_at) VALUES ('T3', 'p', 'draft', ?, 'full', 'open', 0) RETURNING id`).bind(K('d')).first<{ id: string }>())!;
    const r = await call('/api/desk/checkout', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '9.9.9.6' }, body: JSON.stringify({ task_id: t.id, github_user: 'yan' }) });
    expect(r.status).toBe(201);
    const { lease_id } = (await r.json()) as { lease_id: string };
    expect((await env.DB.prepare('SELECT agent FROM leases WHERE id = ?').bind(lease_id).first<{ agent: string | null }>())!.agent).toBeNull();
  });
});

describe('checkout records the declared model', () => {
  it('tidies the name, and refuses a bad one', async () => {
    const t = (await env.DB.prepare(`INSERT INTO tasks (id, proof_id, type, node_key, level, status, created_at) VALUES ('T1', 'p', 'draft', ?, 'full', 'open', 0) RETURNING id`).bind(K('c')).first<{ id: string }>())!;
    const post = (body: unknown, ip: string) =>
      call('/api/desk/checkout', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip }, body: JSON.stringify(body) });
    expect((await post({ task_id: t.id, github_user: 'zed', model: 'bad<model>' }, '9.9.9.8')).status).toBe(400);
    const r = await post({ task_id: t.id, github_user: 'zed', model: 'Claude Opus 5.5' }, '9.9.9.9');
    expect(r.status).toBe(201);
    const { lease_id } = (await r.json()) as { lease_id: string };
    expect((await env.DB.prepare('SELECT model FROM leases WHERE id = ?').bind(lease_id).first<{ model: string }>())!.model).toBe('claude-opus-5.5');
  });
});
