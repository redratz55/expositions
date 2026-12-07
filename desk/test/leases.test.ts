import { env } from 'cloudflare:test';
import { beforeEach, expect, it } from 'vitest';
import { checkout, createTask, expireLeases, heartbeat, nextTask, release, releaseSubmitted, submit } from '../src/leases';
import { LEASE_MS } from '../src/types';
import { leaseStatus, seedProof, seedStructure, setProofStatus } from './helpers';
import { resetDb } from './reset';

const IP = 'ip-a';
const K = (c: string) => c.repeat(16);

beforeEach(async () => {
  await resetDb();
  await seedProof('p');
});

const structureTask = () => createTask(env.DB, { proofId: 'p', type: 'structure' }, 0);
const draftTask = (key: string, level: 'full' | 'summary' = 'full', at = 0) =>
  createTask(env.DB, { proofId: 'p', type: 'draft', nodeKey: key, level }, at);

it('any number of agents can hold one task', async () => {
  const t = await structureTask();
  for (let i = 0; i < 25; i++) await checkout(env.DB, t.id, `u${i}`, 0, `ip${i}`);
  const n = await env.DB.prepare(`SELECT COUNT(*) AS n FROM leases WHERE task_id = ? AND status = 'active'`).bind(t.id).first<{ n: number }>();
  expect(n?.n).toBe(25);
});

it('checking out again returns the same lease', async () => {
  const t = await structureTask();
  const a = await checkout(env.DB, t.id, 'alice', 0, IP);
  const b = await checkout(env.DB, t.id, 'Alice', 1, IP);
  expect(a.reused).toBe(false);
  expect(b.reused).toBe(true);
  expect(b.lease.id).toBe(a.lease.id);
});

it('two concurrent checkouts by one handle create one lease', async () => {
  const t = await structureTask();
  const [a, b] = await Promise.all([checkout(env.DB, t.id, 'alice', 0, IP), checkout(env.DB, t.id, 'alice', 0, IP)]);
  expect(a.lease.id).toBe(b.lease.id);
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM leases').first<{ n: number }>();
  expect(n?.n).toBe(1);
});

it('caps active leases per handle at 10', async () => {
  for (let i = 0; i < 10; i++) await checkout(env.DB, (await draftTask(K(String(i)))).id, 'alice', 0, `ip${i}`);
  const t = await draftTask(K('a'));
  await expect(checkout(env.DB, t.id, 'alice', 0, 'ip-x')).rejects.toMatchObject({ code: 'too_many_leases' });
});

it('submitted leases do not count toward the cap', async () => {
  const leases = [];
  for (let i = 0; i < 10; i++) leases.push((await checkout(env.DB, (await draftTask(K(String(i)))).id, 'alice', 0, `ip${i}`)).lease);
  await submit(env.DB, leases[0].id, 7, 0);
  const t = await draftTask(K('a'));
  await expect(checkout(env.DB, t.id, 'alice', 0, 'ip-x')).resolves.toMatchObject({ reused: false });
});

it('rate-limits 30 checkouts per minute per ip', async () => {
  const t = await structureTask();
  for (let i = 0; i < 30; i++) await checkout(env.DB, t.id, `u${i}`, 1000, IP);
  await expect(checkout(env.DB, t.id, 'u30', 1000, IP)).rejects.toMatchObject({ code: 'rate_limited' });
  await expect(checkout(env.DB, t.id, 'u30', 1000, 'ip-b')).resolves.toMatchObject({ reused: false });
  await expireLeases(env.DB, 62_000);
  await expect(checkout(env.DB, t.id, 'u31', 62_000, IP)).resolves.toMatchObject({ reused: false });
});

it('a lapsed lease revives on heartbeat', async () => {
  const t = await structureTask();
  const { lease } = await checkout(env.DB, t.id, 'alice', 0, IP);
  await expireLeases(env.DB, LEASE_MS + 1);
  expect(await leaseStatus(lease.id)).toBe('expired');
  const hb = await heartbeat(env.DB, lease.id, LEASE_MS + 2);
  expect(hb).toMatchObject({ ok: true });
  expect(await leaseStatus(lease.id)).toBe('active');
});

it('checking out again revives your expired lease', async () => {
  const t = await structureTask();
  const { lease } = await checkout(env.DB, t.id, 'alice', 0, IP);
  await expireLeases(env.DB, LEASE_MS + 1);
  const again = await checkout(env.DB, t.id, 'alice', LEASE_MS + 2, IP);
  expect(again).toMatchObject({ reused: true, lease: { id: lease.id, status: 'active' } });
});

for (const status of ['withdrawn', 'frozen'] as const)
  it(`an expired lease on a ${status} proof answers stop`, async () => {
    const t = await structureTask();
    const { lease } = await checkout(env.DB, t.id, 'alice', 0, IP);
    await expireLeases(env.DB, LEASE_MS + 1);
    await setProofStatus('p', status);
    expect(await heartbeat(env.DB, lease.id, LEASE_MS + 2)).toMatchObject({ stop: true });
    expect(await leaseStatus(lease.id)).not.toBe('active');
  });

it('released, settled and completed leases answer stop', async () => {
  const t = await structureTask();
  for (const [i, status] of (['released', 'settled', 'completed'] as const).entries()) {
    const { lease } = await checkout(env.DB, t.id, `u${i}`, 0, `ip${i}`);
    await env.DB.prepare('UPDATE leases SET status = ? WHERE id = ?').bind(status, lease.id).run();
    expect(await heartbeat(env.DB, lease.id, 1)).toEqual({ stop: true, status });
  }
});

it('submit accepts an expired lease whose task takes PRs', async () => {
  const t = await structureTask();
  const { lease } = await checkout(env.DB, t.id, 'alice', 0, IP);
  await expireLeases(env.DB, LEASE_MS + 1);
  await submit(env.DB, lease.id, 7, LEASE_MS + 2);
  expect(await leaseStatus(lease.id)).toBe('submitted');
});

it('submit rejects an expired lease on a withdrawn proof', async () => {
  const t = await structureTask();
  const { lease } = await checkout(env.DB, t.id, 'alice', 0, IP);
  await expireLeases(env.DB, LEASE_MS + 1);
  await setProofStatus('p', 'withdrawn');
  await expect(submit(env.DB, lease.id, 7, LEASE_MS + 2)).rejects.toMatchObject({ code: 'lease_not_active' });
});

it('submitted leases end after a 7-day backstop', async () => {
  const t = await structureTask();
  const { lease } = await checkout(env.DB, t.id, 'alice', 0, IP);
  await submit(env.DB, lease.id, 7, 60_000);
  expect(await expireLeases(env.DB, 60_000 + 7 * 24 * 3600_000 - 1)).toBe(0);
  expect(await expireLeases(env.DB, 60_000 + 7 * 24 * 3600_000)).toBe(1);
});

it('public release only frees active or expired leases; a closed PR releases its own', async () => {
  const t = await structureTask();
  const { lease } = await checkout(env.DB, t.id, 'alice', 0, IP);
  await submit(env.DB, lease.id, 7, 0);
  await expect(release(env.DB, lease.id, 1)).rejects.toMatchObject({ code: 'lease_not_active' });
  await expect(releaseSubmitted(env.DB, lease.id, { prNumber: 8, author: 'alice' })).rejects.toMatchObject({ code: 'bad_request' });
  await expect(releaseSubmitted(env.DB, lease.id, { prNumber: 7, author: 'mallory' })).rejects.toMatchObject({ code: 'bad_request' });
  await releaseSubmitted(env.DB, lease.id, { prNumber: 7, author: 'Alice' });
  expect(await leaseStatus(lease.id)).toBe('released');
});

it('releasing a settled lease is not an error', async () => {
  const t = await structureTask();
  const { lease } = await checkout(env.DB, t.id, 'alice', 0, IP);
  await submit(env.DB, lease.id, 7, 0);
  await env.DB.prepare(`UPDATE leases SET status = 'settled' WHERE id = ?`).bind(lease.id).run();
  await expect(releaseSubmitted(env.DB, lease.id, { prNumber: 7, author: 'alice' })).resolves.toBeUndefined();
  expect(await leaseStatus(lease.id)).toBe('settled');
});

it('next skips the structure task for a handle with a live structure', async () => {
  const t = await structureTask();
  await seedStructure({ leaseId: 'Laaaaaaaaaaaa', proofId: 'p', user: 'alice', rootKey: K('r'), nodes: [{ key: K('r'), deps: [] }] });
  expect(await nextTask(env.DB, { githubUser: 'bob', type: 'structure', now: 0 })).toMatchObject({ id: t.id });
  expect(await nextTask(env.DB, { githubUser: 'alice', type: 'structure', now: 0 })).toBeNull();
  // Revising on purpose is still allowed.
  await expect(checkout(env.DB, t.id, 'alice', 0, IP)).resolves.toMatchObject({ reused: false });
});

it('next offers a draft only when it is offerable', async () => {
  const k = await draftTask(K('k'));
  const j = await draftTask(K('j'));
  // A: K depends on J. B: K alone.
  await seedStructure({ leaseId: 'Laaaaaaaaaaaa', proofId: 'p', user: 'alice', mergedAt: 1, rootKey: K('k'),
    nodes: [{ key: K('k'), deps: [K('j')] }, { key: K('j'), deps: [] }] });
  const offered = async (user: string) => (await nextTask(env.DB, { githubUser: user, type: 'draft', now: 0 }))?.id;
  // Only J is offerable while A is the only live structure.
  expect(await offered('u1')).toBe(j.id);
  await seedStructure({ leaseId: 'Lbbbbbbbbbbbb', proofId: 'p', user: 'bob', mergedAt: 2, rootKey: K('k'), nodes: [{ key: K('k'), deps: [] }] });
  const { lease: onJ } = await checkout(env.DB, j.id, 'u1', 0, 'ip1');
  // With B live, K is offerable too (and least crowded now that J has a lease).
  expect(await offered('u2')).toBe(k.id);
  // A superseded: J is in no live structure, so it is parked...
  await env.DB.prepare(`UPDATE structures SET status = 'superseded' WHERE lease_id = 'Laaaaaaaaaaaa'`).run();
  expect(await offered('u3')).toBe(k.id);
  await env.DB.prepare(`INSERT INTO leases (id, task_id, github_user, created_at, expires_at, status) VALUES ('Lcccccccccccc', ?, 'u3', 0, 1, 'active')`).bind(k.id).run();
  // u3 already holds K, and J is parked: nothing left to offer u3.
  expect(await offered('u3')).toBeUndefined();
  // ...but the lease already on it keeps working.
  expect(await heartbeat(env.DB, onJ.id, 1)).toMatchObject({ ok: true });
});

it('a summary task is offered once the root full draft is done', async () => {
  const full = await draftTask(K('r'), 'full');
  const summary = await draftTask(K('r'), 'summary', 1);
  await seedStructure({ leaseId: 'Laaaaaaaaaaaa', proofId: 'p', user: 'alice', rootKey: K('r'), nodes: [{ key: K('r'), deps: [] }] });
  expect((await nextTask(env.DB, { githubUser: 'u', type: 'draft', now: 0 }))?.id).toBe(full.id);
  await env.DB.prepare(`UPDATE tasks SET status = 'done' WHERE id = ?`).bind(full.id).run();
  expect((await nextTask(env.DB, { githubUser: 'u', type: 'draft', now: 0 }))?.id).toBe(summary.id);
});

it('next spreads the swarm', async () => {
  await seedStructure({ leaseId: 'Laaaaaaaaaaaa', proofId: 'p', user: 'alice', rootKey: K('a'),
    nodes: [{ key: K('a'), deps: [] }, { key: K('b'), deps: [] }] });
  const a = await draftTask(K('a'), 'full', 0);
  const b = await draftTask(K('b'), 'full', 1);
  await checkout(env.DB, a.id, 'u1', 2, IP);
  expect((await nextTask(env.DB, { githubUser: 'u2', type: 'draft', now: 3 }))?.id).toBe(b.id);
});

it('next offers nothing on a proof that is not open', async () => {
  await structureTask();
  await setProofStatus('p', 'frozen');
  expect(await nextTask(env.DB, { githubUser: 'u', now: 0 })).toBeNull();
});
