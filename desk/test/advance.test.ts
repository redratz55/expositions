import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { STATUS_VECTORS } from '@expositions/schema/status-vectors';
import type { KeyedStructure } from '@expositions/schema';
import { freezeProof, ingestProof, liveGroupings, onMerged, setDeclarations, unfreezeProof, withdrawProof } from '../src/advance';
import { checkout, createTask, findTask, submit } from '../src/leases';
import { leaseStatus } from './helpers';
import { resetDb } from './reset';

const SHA = 'a'.repeat(64);
const K = (c: string) => c.repeat(16);

beforeEach(resetDb);

type Row = Record<string, unknown>;
const rows = async (sql: string, ...args: unknown[]) => (await env.DB.prepare(sql).bind(...args).all<Row>()).results;
const proofStatus = async (id = 'p') => (await rows('SELECT status FROM proofs WHERE id = ?', id))[0]?.status;
const draftTasks = async () =>
  (await rows(`SELECT node_key || '/' || level AS k FROM tasks WHERE type = 'draft' ORDER BY k`)).map((r) => r.k);
const statusOf = async (leaseId: string) => (await rows('SELECT status FROM structures WHERE lease_id = ?', leaseId))[0]?.status;

async function openProof(id = 'p') {
  await ingestProof(env.DB, id);
  await setDeclarations(env.DB, id, SHA, 0);
}

/** R depends on A and B; B depends on A. */
const keyed = (hash = 'G1', nodes = [K('a'), K('b')]): KeyedStructure => ({
  groupingHash: hash,
  rootKey: K('r'),
  nodes: [
    { key: K('r'), decls: ['OMA.solution'], deps: nodes },
    ...nodes.map((k, i) => ({ key: k, decls: [`D.${k}`], deps: i ? [nodes[0]] : [] })),
  ],
});

let pr = 0;
async function submitted(user: string, taskId: string) {
  const { lease } = await checkout(env.DB, taskId, user, 0, 'ip-' + user);
  const n = ++pr;
  await submit(env.DB, lease.id, n, 0);
  return { lease, pr: n };
}
async function mergeStructure(user: string, s: KeyedStructure, mergedAt: number, proofId = 'p') {
  const task = (await findTask(env.DB, { proofId, type: 'structure' }))!;
  const { lease, pr: n } = await submitted(user, task.id);
  const res = await onMerged(env.DB, { leaseId: lease.id, prNumber: n, author: user, mergedAt, structure: s }, 0);
  return { lease, res };
}

it('declarations open the proof and its structure task', async () => {
  await ingestProof(env.DB, 'p');
  expect(await proofStatus()).toBe('extracting');
  await setDeclarations(env.DB, 'p', SHA, 0);
  expect(await proofStatus()).toBe('open');
  expect(await findTask(env.DB, { proofId: 'p', type: 'structure' })).toMatchObject({ status: 'open' });
});

it('a second declarations call with the same sha is a no-op; a different sha is refused', async () => {
  await openProof();
  await setDeclarations(env.DB, 'p', SHA, 1);
  expect(await rows(`SELECT type FROM tasks ORDER BY type`)).toEqual([{ type: 'structure' }, { type: 'why' }]);
  await expect(setDeclarations(env.DB, 'p', 'b'.repeat(64), 1)).rejects.toMatchObject({ code: 'bad_request' });
});

it('a merged structure creates one draft task per node key plus a summary for the root', async () => {
  await openProof();
  await mergeStructure('alice', keyed(), 1);
  expect(await draftTasks()).toEqual([`${K('a')}/full`, `${K('b')}/full`, `${K('r')}/full`, `${K('r')}/summary`]);
});

it('structures sharing a node key share its draft task', async () => {
  await openProof();
  await mergeStructure('alice', keyed('G1', [K('a'), K('b')]), 1);
  await mergeStructure('bob', keyed('G2', [K('a'), K('c')]), 2);
  expect(await draftTasks()).toEqual([`${K('a')}/full`, `${K('b')}/full`, `${K('c')}/full`, `${K('r')}/full`, `${K('r')}/summary`]);
});

it('a newer structure by the same handle supersedes the older', async () => {
  await openProof();
  const first = await mergeStructure('alice', keyed('G1'), 1);
  const second = await mergeStructure('alice', keyed('G2', [K('a'), K('c')]), 2);
  expect(await statusOf(first.lease.id)).toBe('superseded');
  expect(await statusOf(second.lease.id)).toBe('live');
  expect(await liveGroupings(env.DB, 'p')).toEqual([{ github_user: 'alice', grouping_hash: 'G2' }]);
});

it('the same grouping by another handle is a duplicate', async () => {
  await openProof();
  const a = await mergeStructure('alice', keyed('G1'), 1);
  const b = await mergeStructure('bob', keyed('G1'), 2);
  expect(await statusOf(a.lease.id)).toBe('live');
  expect(await statusOf(b.lease.id)).toBe('duplicate');
});

it('events applied out of merge order reach the merge-order verdicts', async () => {
  await openProof();
  const task = (await findTask(env.DB, { proofId: 'p', type: 'structure' }))!;
  const a1 = await submitted('alice', task.id);
  const b2 = await submitted('bob', task.id);
  // bob merged second with the same grouping, but his event reaches the desk first.
  await onMerged(env.DB, { leaseId: b2.lease.id, prNumber: b2.pr, author: 'bob', mergedAt: 2, structure: keyed('G1') }, 0);
  expect(await statusOf(b2.lease.id)).toBe('live');
  await onMerged(env.DB, { leaseId: a1.lease.id, prNumber: a1.pr, author: 'alice', mergedAt: 1, structure: keyed('G1') }, 0);
  expect(await statusOf(a1.lease.id)).toBe('live');
  expect(await statusOf(b2.lease.id)).toBe('duplicate');
  // alice later replaces her grouping: bob's identical one is no longer a duplicate of anything live.
  const a3 = await submitted('alice', task.id);
  await onMerged(env.DB, { leaseId: a3.lease.id, prNumber: a3.pr, author: 'alice', mergedAt: 3, structure: keyed('G2', [K('a'), K('c')]) }, 0);
  expect(await statusOf(a1.lease.id)).toBe('superseded');
  expect(await statusOf(b2.lease.id)).toBe('live');
  expect(await statusOf(a3.lease.id)).toBe('live');
});

it('a merged draft completes its task; a second draft on it is accepted', async () => {
  await openProof();
  await mergeStructure('alice', keyed(), 1);
  const t = (await findTask(env.DB, { proofId: 'p', type: 'draft', nodeKey: K('a'), level: 'full' }))!;
  const one = await submitted('u1', t.id);
  const two = await submitted('u2', t.id);
  await onMerged(env.DB, { leaseId: one.lease.id, prNumber: one.pr, author: 'u1', mergedAt: 5 }, 0);
  expect((await findTask(env.DB, { proofId: 'p', type: 'draft', nodeKey: K('a'), level: 'full' }))).toMatchObject({ status: 'done', doneBy: one.lease.id });
  await onMerged(env.DB, { leaseId: two.lease.id, prNumber: two.pr, author: 'u2', mergedAt: 6 }, 0);
  expect(await leaseStatus(two.lease.id)).toBe('completed');
  expect((await findTask(env.DB, { proofId: 'p', type: 'draft', nodeKey: K('a'), level: 'full' }))?.doneBy).toBe(one.lease.id);
});

it('a settled lease merge is ignored, not an error; a repeat is seen', async () => {
  await openProof();
  const task = (await findTask(env.DB, { proofId: 'p', type: 'structure' }))!;
  const s = await submitted('alice', task.id);
  await env.DB.prepare(`UPDATE leases SET status = 'settled' WHERE id = ?`).bind(s.lease.id).run();
  const ev = { leaseId: s.lease.id, prNumber: s.pr, author: 'alice', mergedAt: 1, structure: keyed() };
  expect(await onMerged(env.DB, ev, 0)).toEqual({ ignored: 'settled' });
  expect(await rows('SELECT * FROM structures')).toHaveLength(0);
  expect(await onMerged(env.DB, ev, 0)).toEqual({ ignored: 'seen' });
});

it('a merge must be the lease holder, on the bound PR, with a structure', async () => {
  await openProof();
  const task = (await findTask(env.DB, { proofId: 'p', type: 'structure' }))!;
  const s = await submitted('alice', task.id);
  await expect(onMerged(env.DB, { leaseId: s.lease.id, prNumber: s.pr, author: 'mallory', mergedAt: 1, structure: keyed() }, 0))
    .rejects.toMatchObject({ code: 'bad_request' });
  await expect(onMerged(env.DB, { leaseId: s.lease.id, prNumber: s.pr + 100, author: 'alice', mergedAt: 1, structure: keyed() }, 0))
    .rejects.toMatchObject({ code: 'bad_request' });
  await expect(onMerged(env.DB, { leaseId: s.lease.id, prNumber: s.pr, author: 'alice', mergedAt: 1 }, 0))
    .rejects.toMatchObject({ code: 'bad_request' });
});

it('freeze and withdraw settle every live lease and close the proof', async () => {
  await openProof('p');
  await openProof('q');
  const tp = (await findTask(env.DB, { proofId: 'p', type: 'structure' }))!;
  const tq = (await findTask(env.DB, { proofId: 'q', type: 'structure' }))!;
  const a = await checkout(env.DB, tp.id, 'alice', 0, 'ip1');
  const b = await submitted('bob', tp.id);
  const c = await checkout(env.DB, tq.id, 'carol', 0, 'ip3');
  await freezeProof(env.DB, 'p', 'extractor failed 3 times');
  expect(await proofStatus('p')).toBe('frozen');
  expect(await leaseStatus(a.lease.id)).toBe('settled');
  expect(await leaseStatus(b.lease.id)).toBe('settled');
  await withdrawProof(env.DB, 'q', 'no longer confirmed', 0);
  expect(await proofStatus('q')).toBe('withdrawn');
  expect(await leaseStatus(c.lease.id)).toBe('settled');
  expect(await findTask(env.DB, { proofId: 'q', type: 'structure' })).toMatchObject({ status: 'cancelled' });
});

it('unfreeze reopens a proof with declarations, or returns it to extraction', async () => {
  await openProof('p');
  await freezeProof(env.DB, 'p', 'x');
  await unfreezeProof(env.DB, 'p');
  expect(await proofStatus('p')).toBe('open');
  await ingestProof(env.DB, 'q');
  await freezeProof(env.DB, 'q', 'x');
  await unfreezeProof(env.DB, 'q');
  expect(await proofStatus('q')).toBe('extracting');
});

it('ingest is idempotent and does not reopen a withdrawn proof', async () => {
  await withdrawProof(env.DB, 'p', 'gone', 0);
  await ingestProof(env.DB, 'p');
  expect(await proofStatus('p')).toBe('withdrawn');
  expect(await createTask(env.DB, { proofId: 'x', type: 'structure' }, 0)).toBeTruthy();
});

describe('shared status vectors', () => {
  for (const v of STATUS_VECTORS)
    it(v.name, async () => {
      await openProof();
      const leases: string[] = [];
      for (const [i, m] of v.merged.entries())
        leases.push((await mergeStructure(m.author, keyed(m.grouping), i + 1)).lease.id);
      expect(await Promise.all(leases.map(statusOf))).toEqual(v.expected);
    });
});
