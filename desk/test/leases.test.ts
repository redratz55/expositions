import { env } from 'cloudflare:test';
import { beforeEach, expect, it } from 'vitest';
import { checkout, createTask, expireLeases, heartbeat, nextTask, release, releaseSubmitted, submit } from '../src/leases';
import { resetDb } from './reset';

beforeEach(async () => {
  await resetDb();
  await expireLeases(env.DB, 0);
});

it('allows only one extract lease', async () => {
  const t = await createTask(env.DB, { proofId: 'p', type: 'extract', status: 'open' }, 0);
  await checkout(env.DB, t.id, 'alice', 0);
  await expect(checkout(env.DB, t.id, 'bob', 0)).rejects.toMatchObject({ code: 'task_full' });
});
it('allows five parallel draft leases', async () => {
  const t = await createTask(env.DB, { proofId: 'p', type: 'draft', nodeId: 'A', level: 'full', status: 'open' }, 0);
  for (const u of ['u1', 'u2', 'u3', 'u4', 'u5']) await checkout(env.DB, t.id, u, 0);
  await expect(checkout(env.DB, t.id, 'u6', 0)).rejects.toMatchObject({ code: 'task_full' });
});
it('excluded user cannot see or check out', async () => {
  const t = await createTask(env.DB, { proofId: 'p', type: 'verify', status: 'open', excludeUsers: ['alice'] }, 0);
  expect(await nextTask(env.DB, { githubUser: 'ALICE', now: 0 })).toBeNull();
  await expect(checkout(env.DB, t.id, 'alice', 0)).rejects.toMatchObject({ code: 'excluded' });
});
it('heartbeat extends but never past the hard cap', async () => {
  const t = await createTask(env.DB, { proofId: 'p', type: 'draft', nodeId: 'A', level: 'full', status: 'open' }, 0);
  const l = await checkout(env.DB, t.id, 'alice', 0);
  expect(l.expiresAt).toBe(15 * 60_000);
  expect((await heartbeat(env.DB, l.id, 110 * 60_000)).expiresAt).toBe(120 * 60_000);
});
it('extract and verify leases get a 4-hour hard cap', async () => {
  for (const type of ['extract', 'verify'] as const) {
    const t = await createTask(env.DB, { proofId: 'p-' + type, type, status: 'open' }, 0);
    const l = await checkout(env.DB, t.id, 'alice', 0);
    expect(l.hardExpiresAt).toBe(240 * 60_000);
    expect((await heartbeat(env.DB, l.id, 230 * 60_000)).expiresAt).toBe(240 * 60_000);
  }
});
it('expired lease rejects heartbeat and frees the slot', async () => {
  const t = await createTask(env.DB, { proofId: 'p', type: 'extract', status: 'open' }, 0);
  const l = await checkout(env.DB, t.id, 'alice', 0);
  expect(await expireLeases(env.DB, 16 * 60_000)).toBe(1);
  await expect(heartbeat(env.DB, l.id, 16 * 60_000)).rejects.toMatchObject({ code: 'lease_not_active' });
  expect((await nextTask(env.DB, { githubUser: 'bob', now: 16 * 60_000 }))?.id).toBe(t.id);
});
it('submitted leases never expire', async () => {
  const t = await createTask(env.DB, { proofId: 'p', type: 'extract', status: 'open' }, 0);
  const l = await checkout(env.DB, t.id, 'alice', 0);
  await submit(env.DB, l.id, 7, 0);
  expect(await expireLeases(env.DB, 999 * 60_000)).toBe(0);
});
it('caps active leases per user at 3', async () => {
  for (let i = 0; i < 3; i++) await checkout(env.DB, (await createTask(env.DB, { proofId: 'p' + i, type: 'extract', status: 'open' }, 0)).id, 'alice', 0);
  const t = await createTask(env.DB, { proofId: 'p9', type: 'extract', status: 'open' }, 0);
  await expect(checkout(env.DB, t.id, 'alice', 0)).rejects.toMatchObject({ code: 'too_many_leases' });
});
it('next returns the least crowded task first', async () => {
  const a = await createTask(env.DB, { proofId: 'p', type: 'draft', nodeId: 'A', level: 'full', status: 'open' }, 0);
  const b = await createTask(env.DB, { proofId: 'p', type: 'draft', nodeId: 'B', level: 'full', status: 'open' }, 1);
  await checkout(env.DB, a.id, 'u1', 2);
  expect((await nextTask(env.DB, { githubUser: 'u2', now: 3 }))?.id).toBe(b.id);
});

it('submitted leases end after a 7-day backstop', async () => {
  const t = await createTask(env.DB, { proofId: 'p', type: 'extract', status: 'open' }, 0);
  const l = await checkout(env.DB, t.id, 'alice', 0);
  await submit(env.DB, l.id, 7, 60_000);
  expect(await expireLeases(env.DB, 60_000 + 7 * 24 * 3600_000 - 1)).toBe(0);
  expect(await expireLeases(env.DB, 60_000 + 7 * 24 * 3600_000)).toBe(1);
});
it('public release only frees active leases', async () => {
  const t = await createTask(env.DB, { proofId: 'p', type: 'extract', status: 'open' }, 0);
  const l = await checkout(env.DB, t.id, 'alice', 0);
  await submit(env.DB, l.id, 7, 0);
  await expect(release(env.DB, l.id, 1)).rejects.toMatchObject({ code: 'lease_not_active' });
  // A closed PR may only release the lease bound to it (PR bodies are editable).
  await expect(releaseSubmitted(env.DB, l.id, { prNumber: 8, author: 'alice' })).rejects.toMatchObject({ code: 'bad_request' });
  await expect(releaseSubmitted(env.DB, l.id, { prNumber: 7, author: 'mallory' })).rejects.toMatchObject({ code: 'bad_request' });
  await releaseSubmitted(env.DB, l.id, { prNumber: 7, author: 'Alice' });
  expect((await env.DB.prepare('SELECT status FROM leases WHERE id = ?').bind(l.id).first<{ status: string }>())?.status).toBe('released');
});
