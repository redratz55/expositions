import { env } from 'cloudflare:test';
import { beforeEach, expect, it } from 'vitest';
import { ingestProof, onMerged, withdrawProof } from '../src/advance';
import { checkout, expireLeases, nextTask } from '../src/leases';
import { resetDb } from './reset';

const graph = { root: 'R', nodes: [{ id: 'A', deps: [] }, { id: 'B', deps: ['A'] }, { id: 'R', deps: ['A', 'B'] }] };

beforeEach(async () => {
  await resetDb();
  await expireLeases(env.DB, 0);
});

type Row = Record<string, unknown>;
const rows = async (sql: string, ...args: unknown[]) => (await env.DB.prepare(sql).bind(...args).all<Row>()).results;
const proofStatus = async (id = 'p') => (await rows('SELECT status FROM proofs WHERE id = ?', id))[0]?.status;
const openDrafts = async () =>
  (await rows(`SELECT node_id || '/' || level AS k FROM tasks WHERE type = 'draft' AND status = 'open' ORDER BY k`)).map((r) => r.k);

let pr = 0;
/** Check out the next task of `type` as `user` and merge it. */
async function work(user: string, type: 'extract' | 'verify' | 'draft', extra: { graphSha?: string; graph?: typeof graph } = {}, now = 1) {
  const t = await nextTask(env.DB, { githubUser: user, type, now });
  expect(t, `${user} should get a ${type} task`).not.toBeNull();
  const l = await checkout(env.DB, t!.id, user, now);
  await onMerged(env.DB, { leaseId: l.id, prNumber: ++pr, author: user, ...extra }, now);
  return { task: t!, lease: l };
}

it('verify task excludes extract author', async () => {
  await ingestProof(env.DB, 'p', 0);
  const ex = await nextTask(env.DB, { githubUser: 'alice', type: 'extract', now: 0 });
  const l = await checkout(env.DB, ex!.id, 'alice', 0);
  await onMerged(env.DB, { leaseId: l.id, prNumber: 1, author: 'alice', graphSha: 'h1' }, 1);
  expect(await nextTask(env.DB, { githubUser: 'alice', type: 'verify', now: 2 })).toBeNull();
  expect(await nextTask(env.DB, { githubUser: 'bob', type: 'verify', now: 2 })).not.toBeNull();
});

it('matching verify opens leaf drafts only', async () => {
  await ingestProof(env.DB, 'p', 0);
  await work('alice', 'extract', { graphSha: 'h1' });
  expect(await proofStatus()).toBe('verifying');
  await work('bob', 'verify', { graphSha: 'h1', graph });
  expect(await proofStatus()).toBe('drafting');
  expect(await openDrafts()).toEqual(['A/full']);
  const blocked = (await rows(`SELECT node_id || '/' || level AS k FROM tasks WHERE status = 'blocked' ORDER BY k`)).map((r) => r.k);
  expect(blocked).toEqual(['B/full', 'R/full', 'R/summary']);
});

it('two mismatches freeze the proof', async () => {
  await ingestProof(env.DB, 'p', 0);
  await work('alice', 'extract', { graphSha: 'h1' });
  await work('bob', 'verify', { graphSha: 'h2', graph });
  expect(await proofStatus()).toBe('verifying');
  expect((await rows('SELECT mismatches FROM proofs WHERE id = ?', 'p'))[0].mismatches).toBe(1);
  // The second verifier may be neither the extractor nor the first verifier.
  expect(await nextTask(env.DB, { githubUser: 'alice', type: 'verify', now: 2 })).toBeNull();
  expect(await nextTask(env.DB, { githubUser: 'bob', type: 'verify', now: 2 })).toBeNull();
  await work('carol', 'verify', { graphSha: 'h3', graph });
  expect(await proofStatus()).toBe('frozen');
  expect(await rows(`SELECT id FROM tasks WHERE status IN ('open','blocked')`)).toEqual([]);
  expect(await rows(`SELECT id FROM tasks WHERE type = 'draft'`)).toEqual([]);
});

it('drafts unblock bottom-up and finish the proof', async () => {
  await ingestProof(env.DB, 'p', 0);
  await work('alice', 'extract', { graphSha: 'h1' });
  await work('bob', 'verify', { graphSha: 'h1', graph });
  await work('dave', 'draft');
  expect(await openDrafts()).toEqual(['B/full']);
  await work('dave', 'draft');
  expect(await openDrafts()).toEqual(['R/full']);
  await work('dave', 'draft');
  expect(await openDrafts()).toEqual(['R/summary']);
  expect(await proofStatus()).toBe('drafting');
  await work('dave', 'draft');
  expect(await openDrafts()).toEqual([]);
  expect(await proofStatus()).toBe('drafted');
  const statuses = (await rows(`SELECT DISTINCT status FROM leases`)).map((r) => r.status);
  expect(statuses).toEqual(['completed']);
});

it('withdrawProof cancels tasks and releases leases', async () => {
  await ingestProof(env.DB, 'p', 0);
  const t = await nextTask(env.DB, { githubUser: 'alice', type: 'extract', now: 0 });
  const l = await checkout(env.DB, t!.id, 'alice', 0);
  await withdrawProof(env.DB, 'p', 'verdict changed to known', 1);
  expect((await rows('SELECT status FROM leases WHERE id = ?', l.id))[0].status).toBe('released');
  expect((await rows('SELECT status FROM tasks WHERE id = ?', t!.id))[0].status).toBe('cancelled');
  expect(await proofStatus()).toBe('withdrawn');
  expect(await nextTask(env.DB, { githubUser: 'bob', now: 2 })).toBeNull();
});

it('onMerged is idempotent', async () => {
  await ingestProof(env.DB, 'p', 0);
  const t = await nextTask(env.DB, { githubUser: 'alice', type: 'extract', now: 0 });
  const l = await checkout(env.DB, t!.id, 'alice', 0);
  const ev = { leaseId: l.id, prNumber: 1, author: 'alice', graphSha: 'h1' };
  await onMerged(env.DB, ev, 1);
  await onMerged(env.DB, ev, 2);
  expect(await rows(`SELECT id FROM tasks WHERE type = 'verify'`)).toHaveLength(1);
  await ingestProof(env.DB, 'p', 3);
  expect(await rows(`SELECT id FROM tasks WHERE type = 'extract'`)).toHaveLength(1);
});
