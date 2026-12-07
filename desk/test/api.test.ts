import { createExecutionContext, createScheduledController, env, SELF, waitOnExecutionContext } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import worker from '../src/index';
import { ingestProof } from '../src/advance';
import { checkout, createTask, expireLeases } from '../src/leases';
import { resetDb } from './reset';

const BASE = 'https://desk.test';
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  SELF.fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const admin = { authorization: 'Bearer test-admin' };

beforeEach(resetDb);

describe('public desk API', () => {
  it('next returns 204 when nothing is open', async () => {
    const r = await SELF.fetch(`${BASE}/api/desk/next?user=alice`);
    expect(r.status).toBe(204);
  });
  it('next requires a user', async () => {
    expect((await SELF.fetch(`${BASE}/api/desk/next`)).status).toBe(400);
  });
  it('rejects a malformed github_user', async () => {
    const t = await createTask(env.DB, { proofId: 'p', type: 'extract', status: 'open' }, Date.now());
    const r = await post('/api/desk/checkout', { task_id: t.id, github_user: 'bad name!' });
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: 'bad_request' });
  });
  it('walks next → checkout → heartbeat → submit', async () => {
    await ingestProof(env.DB, 'p1', Date.now());
    const n = await SELF.fetch(`${BASE}/api/desk/next?user=Alice&type=extract`);
    expect(n.status).toBe(200);
    expect(n.headers.get('access-control-allow-origin')).toBe('*');
    const { task } = await n.json<{ task: { id: string; proof_id: string; type: string } }>();
    expect(task).toMatchObject({ proof_id: 'p1', type: 'extract' });

    const c = await post('/api/desk/checkout', { task_id: task.id, github_user: 'Alice' });
    expect(c.status).toBe(201);
    const co = await c.json<{ lease_id: string; expires_at: number; hard_expires_at: number; context_url: string }>();
    expect(co.lease_id).toMatch(/^L[a-z2-7]{12}$/);
    expect(co.hard_expires_at - co.expires_at).toBe(225 * 60_000);
    expect(co.context_url).toBe('https://content.test/proofs/p1');
    expect((await post('/api/desk/checkout', { task_id: task.id, github_user: 'bob' })).status).toBe(409);

    const h = await post('/api/desk/heartbeat', { lease_id: co.lease_id });
    expect(h.status).toBe(200);
    expect((await h.json<{ expires_at: number }>()).expires_at).toBeGreaterThanOrEqual(co.expires_at);

    // Agents cannot mark their own lease submitted: the gate does, with the admin token.
    expect((await post('/api/desk/submit', { lease_id: co.lease_id, pr_number: 12 })).status).toBe(404);
    expect((await post(`/api/admin/leases/${co.lease_id}/submit`, { pr_number: 12 })).status).toBe(401);
    const s = await post(`/api/admin/leases/${co.lease_id}/submit`, { pr_number: 12 }, admin);
    expect(s.status).toBe(200);
    expect(await s.json()).toEqual({ status: 'submitted' });
    expect((await post('/api/desk/release', { lease_id: co.lease_id })).status).toBe(410);

    const l = await SELF.fetch(`${BASE}/api/desk/lease/${co.lease_id}`);
    expect(l.status).toBe(200);
    const body = await l.json<Record<string, unknown>>();
    expect(Object.keys(body).sort()).toEqual(['github_user', 'id', 'level', 'node_id', 'proof_id', 'status', 'task_id', 'task_status', 'task_type'].sort());
    expect(body).toMatchObject({ github_user: 'alice', status: 'submitted', task_type: 'extract', proof_id: 'p1', node_id: null, level: null, task_status: 'open' });

    const st = await (await SELF.fetch(`${BASE}/api/desk/stats`)).json();
    expect(st).toEqual({ open: 1, held: 1, proofs: { extracting: 1 } });
  });
  it('heartbeat on an expired lease is 410', async () => {
    const t = await createTask(env.DB, { proofId: 'p', type: 'extract', status: 'open' }, 0);
    const l = await checkout(env.DB, t.id, 'alice', 0);
    await expireLeases(env.DB, 16 * 60_000);
    expect((await post('/api/desk/heartbeat', { lease_id: l.id })).status).toBe(410);
  });
  it('release returns 204 and unknown leases 404', async () => {
    const t = await createTask(env.DB, { proofId: 'p', type: 'extract', status: 'open' }, Date.now());
    const l = await checkout(env.DB, t.id, 'alice', Date.now());
    expect((await post('/api/desk/release', { lease_id: l.id })).status).toBe(204);
    expect((await SELF.fetch(`${BASE}/api/desk/lease/Laaaaaaaaaaaa`)).status).toBe(404);
  });
});

describe('admin API', () => {
  it('rejects requests without the bearer token', async () => {
    expect((await post('/api/admin/proofs', { proof_id: 'p' })).status).toBe(401);
    expect((await post('/api/admin/proofs', { proof_id: 'p' }, { authorization: 'Bearer nope' })).status).toBe(401);
    expect((await post('/api/admin/events/merged', { leaseId: 'L', prNumber: 1, author: 'a' })).status).toBe(401);
    expect((await post('/api/admin/leases/Laaaaaaaaaaaa/release', { pr_number: 1, author: 'a' })).status).toBe(401);
    expect((await post('/api/admin/proofs/p/withdraw', { reason: 'x' })).status).toBe(401);
  });
  it('ingests, merges and withdraws', async () => {
    expect((await post('/api/admin/proofs', { proof_id: 'p2' }, admin)).status).toBe(201);
    const { task } = await (await SELF.fetch(`${BASE}/api/desk/next?user=alice`)).json<{ task: { id: string } }>();
    const { lease_id } = await (await post('/api/desk/checkout', { task_id: task.id, github_user: 'alice' })).json<{ lease_id: string }>();
    expect((await post(`/api/admin/leases/${lease_id}/submit`, { pr_number: 3 }, admin)).status).toBe(200);
    const m = await post('/api/admin/events/merged', { leaseId: lease_id, prNumber: 3, author: 'alice', graphSha: 'h' }, admin);
    expect(m.status).toBe(200);
    expect(await (await SELF.fetch(`${BASE}/api/desk/stats`)).json()).toMatchObject({ proofs: { verifying: 1 } });
    expect((await post('/api/admin/proofs/p2/withdraw', { reason: 'verdict changed to known' }, admin)).status).toBe(200);
    expect(await (await SELF.fetch(`${BASE}/api/desk/stats`)).json()).toEqual({ open: 0, held: 0, proofs: { withdrawn: 1 } });
  });
});

it('scheduled handler expires a stale lease', async () => {
  const t = await createTask(env.DB, { proofId: 'p', type: 'extract', status: 'open' }, 0);
  const l = await checkout(env.DB, t.id, 'alice', 0);
  const ctx = createExecutionContext();
  await worker.scheduled(createScheduledController({ scheduledTime: Date.now(), cron: '*/5 * * * *' }), env, ctx);
  await waitOnExecutionContext(ctx);
  const row = await env.DB.prepare('SELECT status FROM leases WHERE id = ?').bind(l.id).first<{ status: string }>();
  expect(row?.status).toBe('expired');
});
