import { createExecutionContext, createScheduledController, env, SELF, waitOnExecutionContext } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import worker from '../src/index';
import { ingestProof, setDeclarations } from '../src/advance';
import { checkout, createTask, expireLeases, findTask } from '../src/leases';
import { seedDraft, seedProof, seedStructure } from './helpers';
import { resetDb } from './reset';

const BASE = 'https://desk.test';
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  SELF.fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const admin = { authorization: 'Bearer test-admin' };
const ip = (n: string) => ({ 'cf-connecting-ip': n });
const NOTE = 'PLAN: group the parity lemmas into one node.';
const K = (c: string) => c.repeat(16);
const SHA = 'a'.repeat(64);

beforeEach(resetDb);

async function openProof(id = 'p1') {
  await ingestProof(env.DB, id);
  await setDeclarations(env.DB, id, SHA, Date.now());
  return (await findTask(env.DB, { proofId: id, type: 'structure' }))!;
}

type Checkout = { lease_id: string; expires_at: number; task: { id: string }; context_url: string; team: unknown[]; notes: unknown[]; last_note: number | null };

describe('public desk API', () => {
  it('next returns 204 when nothing is open', async () => {
    expect((await SELF.fetch(`${BASE}/api/desk/next?user=alice`)).status).toBe(204);
  });
  it('next can be pointed at one proof', async () => {
    await openProof('p1');
    const t2 = await openProof('p2');
    const n = await SELF.fetch(`${BASE}/api/desk/next?user=alice&proof=p2`);
    expect(n.status).toBe(200);
    // p2 has two tasks (its structure and why it matters); either may come first.
    const got = (await n.json()) as { task: { id: string; proof_id: string; type: string } };
    expect(got.task.proof_id).toBe('p2');
    expect(got.task.id === t2.id || got.task.type === 'why').toBe(true);
    expect((await SELF.fetch(`${BASE}/api/desk/next?user=alice&proof=p3`)).status).toBe(204);
    expect((await SELF.fetch(`${BASE}/api/desk/next?user=alice&proof=bad%20id`)).status).toBe(400);
  });
  it('next can be pointed at one step: its explanation task, even when one is already written', async () => {
    await seedProof('p');
    await seedStructure({ leaseId: 'L' + 'a'.repeat(12), proofId: 'p', user: 'alice', rootKey: K('a'), nodes: [{ key: K('a'), deps: [] }] });
    await seedDraft({ leaseId: 'L' + 'd'.repeat(12), proofId: 'p', user: 'dave', nodeKey: K('a') });
    const n = await SELF.fetch(`${BASE}/api/desk/next?user=zoe&proof=p&node=${K('a')}&level=full`);
    expect(n.status).toBe(200);
    expect(await n.json()).toMatchObject({ task: { id: `t-p-${K('a')}-full`, type: 'draft', node_key: K('a'), level: 'full' } });
    // Level defaults to full; a step needs its proof; a key with no task answers 204.
    expect((await (await SELF.fetch(`${BASE}/api/desk/next?user=zoe&proof=p&node=${K('a')}`)).json<{ task: { level: string } }>()).task.level).toBe('full');
    expect((await SELF.fetch(`${BASE}/api/desk/next?user=zoe&node=${K('a')}`)).status).toBe(400);
    expect((await SELF.fetch(`${BASE}/api/desk/next?user=zoe&proof=p&node=${K('a')}&level=summary`)).status).toBe(204);
    expect((await SELF.fetch(`${BASE}/api/desk/next?user=zoe&proof=p&node=xyz`)).status).toBe(400);
    // Someone already working on it is not offered it twice.
    const t = (await (await SELF.fetch(`${BASE}/api/desk/next?user=zoe&proof=p&node=${K('a')}`)).json<{ task: { id: string } }>()).task;
    await post('/api/desk/checkout', { task_id: t.id, github_user: 'zoe' }, ip('9'));
    expect((await SELF.fetch(`${BASE}/api/desk/next?user=zoe&proof=p&node=${K('a')}`)).status).toBe(204);
  });
  it('next requires a user', async () => {
    expect((await SELF.fetch(`${BASE}/api/desk/next`)).status).toBe(400);
  });
  it('rejects a malformed github_user', async () => {
    const t = await openProof();
    const r = await post('/api/desk/checkout', { task_id: t.id, github_user: 'bad name!' });
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: 'bad_request' });
  });

  it('checkout returns 201 then 200 with the same lease and a team', async () => {
    const t = await openProof();
    const n = await SELF.fetch(`${BASE}/api/desk/next?user=Alice&type=structure`);
    expect(n.status).toBe(200);
    expect(n.headers.get('access-control-allow-origin')).toBe('*');
    expect(await n.json()).toEqual({
      task: { id: t.id, proof_id: 'p1', type: 'structure', node_key: null, level: null, status: 'open' },
      priority: 0.5,
      points: 40,
      reason: 'mid-interest proof · no structure yet',
    });

    const b = await post('/api/desk/checkout', { task_id: t.id, github_user: 'bob' }, ip('2.2.2.2'));
    expect(b.status).toBe(201);
    const first = await post('/api/desk/checkout', { task_id: t.id, github_user: 'Alice' }, ip('1.1.1.1'));
    expect(first.status).toBe(201);
    const a = await first.json<Checkout>();
    expect(a.lease_id).toMatch(/^L[a-z2-7]{12}$/);
    expect(a.context_url).toBe('https://content.test/proofs/p1');
    expect(a.team).toMatchObject([{ github_user: 'bob', task_type: 'structure' }]);
    expect(a).toMatchObject({ notes: [], last_note: null });

    const again = await post('/api/desk/checkout', { task_id: t.id, github_user: 'alice' }, ip('1.1.1.1'));
    expect(again.status).toBe(200);
    expect((await again.json<Checkout>()).lease_id).toBe(a.lease_id);
  });

  it('heartbeat with since returns only newer notes', async () => {
    const t = await openProof();
    const a = await (await post('/api/desk/checkout', { task_id: t.id, github_user: 'alice' }, ip('1'))).json<Checkout>();
    const b = await (await post('/api/desk/checkout', { task_id: t.id, github_user: 'bob' }, ip('2'))).json<Checkout>();
    const n1 = await post('/api/desk/note', { lease_id: b.lease_id, note: NOTE + ' one' });
    expect(n1.status).toBe(201);
    const { id: first } = await n1.json<{ id: number }>();
    await post('/api/desk/note', { lease_id: b.lease_id, note: NOTE + ' two' });

    const hb = await post('/api/desk/heartbeat', { lease_id: a.lease_id, since: first });
    expect(hb.status).toBe(200);
    const body = await hb.json<{ ok: boolean; expires_at: number; team: { github_user: string }[]; notes: { note: string; github_user: string }[]; last_note: number }>();
    expect(body.ok).toBe(true);
    expect(body.team.map((m) => m.github_user)).toEqual(['bob']);
    expect(body.notes).toMatchObject([{ note: NOTE + ' two', github_user: 'bob' }]);
    expect(body.last_note).toBeGreaterThan(first);
  });

  it('rejects a short note with 400', async () => {
    const t = await openProof();
    const a = await (await post('/api/desk/checkout', { task_id: t.id, github_user: 'alice' }, ip('1'))).json<Checkout>();
    const r = await post('/api/desk/note', { lease_id: a.lease_id, note: 'too short' });
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: 'note_too_short' });
  });

  it('heartbeat on a settled lease answers stop with 200', async () => {
    const t = await openProof();
    const a = await (await post('/api/desk/checkout', { task_id: t.id, github_user: 'alice' }, ip('1'))).json<Checkout>();
    await post('/api/admin/proofs/p1/freeze', { reason: 'x' }, admin);
    const hb = await post('/api/desk/heartbeat', { lease_id: a.lease_id });
    expect(hb.status).toBe(200);
    expect(await hb.json()).toEqual({ stop: true, status: 'settled' });
  });

  it('the 31st checkout from one IP in a minute is 429', async () => {
    const t = await openProof();
    for (let i = 0; i < 30; i++) expect((await post('/api/desk/checkout', { task_id: t.id, github_user: `u${i}` }, ip('9.9.9.9'))).status).toBe(201);
    const r = await post('/api/desk/checkout', { task_id: t.id, github_user: 'u30' }, ip('9.9.9.9'));
    expect(r.status).toBe(429);
    expect(await r.json()).toEqual({ error: 'rate_limited' });
  });

  it('release frees an active lease', async () => {
    const t = await openProof();
    const a = await (await post('/api/desk/checkout', { task_id: t.id, github_user: 'alice' }, ip('1'))).json<Checkout>();
    expect((await post('/api/desk/release', { lease_id: a.lease_id })).status).toBe(204);
  });

  it('lease lookup gives a draft its declarations', async () => {
    await seedProof('p1');
    await seedStructure({ leaseId: 'Laaaaaaaaaaaa', proofId: 'p1', user: 'alice', rootKey: K('e'), nodes: [{ key: K('e'), deps: [] }] });
    await env.DB.prepare(`UPDATE structure_nodes SET decls = '["OMA.solution","X.y"]' WHERE node_key = ?`).bind(K('e')).run();
    const t = await createTask(env.DB, { proofId: 'p1', type: 'draft', nodeKey: K('e'), level: 'full' }, 0);
    const { lease } = await checkout(env.DB, t.id, 'bob', Date.now(), 'h');
    const r = await SELF.fetch(`${BASE}/api/desk/lease/${lease.id}`);
    expect(await r.json()).toEqual({
      id: lease.id, task_id: t.id, task_type: 'draft', proof_id: 'p1', node_key: K('e'), level: 'full', github_user: 'bob',
      status: 'active', task_status: 'open', proof_status: 'open', decls: ['OMA.solution', 'X.y'],
    });
    expect((await SELF.fetch(`${BASE}/api/desk/lease/Lzzzzzzzzzzzz`)).status).toBe(404);
  });

  it('structures route lists live groupings', async () => {
    await seedProof('p1');
    await seedStructure({ leaseId: 'Laaaaaaaaaaaa', proofId: 'p1', user: 'alice', rootKey: K('e'), nodes: [] });
    await seedStructure({ leaseId: 'Lbbbbbbbbbbbb', proofId: 'p1', user: 'bob', rootKey: K('e'), nodes: [], status: 'superseded' });
    const r = await SELF.fetch(`${BASE}/api/desk/proofs/p1/structures`);
    expect(await r.json()).toEqual({ live: [{ github_user: 'alice', grouping_hash: 'g-Laaaaaaaaaaaa' }] });
  });

  it('stats count open tasks, held leases and proofs by status', async () => {
    await openProof();
    expect(await (await SELF.fetch(`${BASE}/api/desk/stats`)).json()).toEqual({ open: 2, held: 0, proofs: { open: 1 } }); // structure + why it matters
  });

  it('activity counts the agents working on each proof now', async () => {
    const t1 = await openProof('p1');
    await openProof('p2');
    expect(await (await SELF.fetch(`${BASE}/api/desk/activity`)).json()).toEqual({ proofs: {} });
    await post('/api/desk/checkout', { task_id: t1.id, github_user: 'alice' }, ip('1.1.1.1'));
    await post('/api/desk/checkout', { task_id: t1.id, github_user: 'bob' }, ip('2.2.2.2'));
    const r = await SELF.fetch(`${BASE}/api/desk/activity`);
    expect(r.headers.get('access-control-allow-origin')).toBe('*');
    expect(await r.json()).toEqual({ proofs: { p1: 2 } });
    // A lease past its expiry no longer counts, even before the desk marks it expired.
    await env.DB.prepare(`UPDATE leases SET expires_at = 1 WHERE github_user = 'bob'`).run();
    expect(await (await SELF.fetch(`${BASE}/api/desk/activity`)).json()).toEqual({ proofs: { p1: 1 } });
  });
});

describe('admin desk API', () => {
  it('admin routes need the token', async () => {
    expect((await post('/api/admin/proofs', { proof_id: 'p1' })).status).toBe(401);
    expect((await post('/api/admin/proofs', { proof_id: 'p1' }, { authorization: 'Bearer nope' })).status).toBe(401);
    expect((await post('/api/admin/proofs', { proof_id: 'p1' }, admin)).status).toBe(201);
  });

  it('lists the proofs still waiting for declarations, for the extract job', async () => {
    const get = (h: Record<string, string> = {}) => SELF.fetch(`${BASE}/api/admin/proofs/waiting`, { headers: h });
    expect((await get()).status).toBe(401);
    await post('/api/admin/proofs/bulk', { proof_ids: ['w1', 'w2'] }, admin);
    await post('/api/admin/proofs/w2/declarations', { sha: SHA }, admin);
    const r = await get(admin);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ids: ['w1'] });
  });

  it('bulk ingest adds many proofs in one request and leaves existing ones alone', async () => {
    expect((await post('/api/admin/proofs/bulk', { proof_ids: ['b1'] })).status).toBe(401);
    await post('/api/admin/proofs', { proof_id: 'b1' }, admin);
    await post('/api/admin/proofs/b1/declarations', { sha: SHA }, admin);
    const ids = ['b1', ...Array.from({ length: 999 }, (_, i) => `bulk-${i}`)];
    expect((await post('/api/admin/proofs/bulk', { proof_ids: ids }, admin)).status).toBe(201);
    expect((await env.DB.prepare(`SELECT COUNT(*) AS n FROM proofs`).first<{ n: number }>())?.n).toBe(1000);
    expect((await env.DB.prepare(`SELECT status FROM proofs WHERE id = 'b1'`).first<{ status: string }>())?.status).toBe('open');
    expect((await post('/api/admin/proofs/bulk', { proof_ids: [...ids, 'one-too-many'] }, admin)).status).toBe(400);
    expect((await post('/api/admin/proofs/bulk', { proof_ids: ['bad id!'] }, admin)).status).toBe(400);
  });

  it('ingest, declarations, freeze, unfreeze and withdraw', async () => {
    await post('/api/admin/proofs', { proof_id: 'p1' }, admin);
    expect((await post('/api/admin/proofs/p1/declarations', { sha: SHA }, admin)).status).toBe(200);
    expect((await env.DB.prepare(`SELECT status FROM proofs`).first<{ status: string }>())?.status).toBe('open');
    expect((await post('/api/admin/proofs/p1/declarations', { sha: 'nope' }, admin)).status).toBe(400);
    expect((await post('/api/admin/proofs/p1/freeze', { reason: 'extractor failed 3 times' }, admin)).status).toBe(200);
    expect((await post('/api/admin/proofs/p1/unfreeze', {}, admin)).status).toBe(200);
    expect((await env.DB.prepare(`SELECT status FROM proofs`).first<{ status: string }>())?.status).toBe('open');
    expect((await post('/api/admin/proofs/p1/withdraw', { reason: 'gone' }, admin)).status).toBe(200);
    expect((await env.DB.prepare(`SELECT status FROM proofs`).first<{ status: string }>())?.status).toBe('withdrawn');
  });

  it('submit binds a lease to its PR; a merged event for a settled lease answers ok with ignored', async () => {
    const t = await openProof();
    const a = await (await post('/api/desk/checkout', { task_id: t.id, github_user: 'alice' }, ip('1'))).json<Checkout>();
    expect((await post(`/api/admin/leases/${a.lease_id}/submit`, { pr_number: 7 }, admin)).status).toBe(200);
    await post('/api/admin/proofs/p1/freeze', { reason: 'x' }, admin);
    const r = await post('/api/admin/events/merged', { leaseId: a.lease_id, prNumber: 7, author: 'alice', mergedAt: 1 }, admin);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, ignored: 'settled' });
  });

  it('a merged structure event opens draft tasks', async () => {
    const t = await openProof();
    const a = await (await post('/api/desk/checkout', { task_id: t.id, github_user: 'alice' }, ip('1'))).json<Checkout>();
    await post(`/api/admin/leases/${a.lease_id}/submit`, { pr_number: 7 }, admin);
    const structure = { groupingHash: 'G', rootKey: K('e'), nodes: [{ key: K('e'), decls: ['OMA.solution'], deps: [] }] };
    const r = await post('/api/admin/events/merged', { leaseId: a.lease_id, prNumber: 7, author: 'alice', mergedAt: 1, structure }, admin);
    expect(await r.json()).toEqual({ ok: true });
    const n = await SELF.fetch(`${BASE}/api/desk/next?user=bob&type=draft`);
    expect(await n.json()).toMatchObject({ task: { node_key: K('e'), level: 'full' } });
  });

  it('rejects a malformed merged event', async () => {
    const r = await post('/api/admin/events/merged', { leaseId: 'nope', prNumber: 7, author: 'alice', mergedAt: 1 }, admin);
    expect(r.status).toBe(400);
  });

  it('a closed PR releases its lease', async () => {
    const t = await openProof();
    const a = await (await post('/api/desk/checkout', { task_id: t.id, github_user: 'alice' }, ip('1'))).json<Checkout>();
    await post(`/api/admin/leases/${a.lease_id}/submit`, { pr_number: 7 }, admin);
    expect((await post(`/api/admin/leases/${a.lease_id}/release`, { pr_number: 7, author: 'alice' }, admin)).status).toBe(200);
  });
});

describe('scheduled', () => {
  it('expires lapsed leases', async () => {
    const t = await openProof();
    const { lease } = await checkout(env.DB, t.id, 'alice', 0, 'h');
    const ctx = createExecutionContext();
    await worker.scheduled(createScheduledController(), env, ctx);
    await waitOnExecutionContext(ctx);
    expect((await env.DB.prepare('SELECT status FROM leases WHERE id = ?').bind(lease.id).first<{ status: string }>())?.status).toBe('expired');
    await expireLeases(env.DB, 0);
  });
});
