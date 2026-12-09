// "Why it matters": one plain-language task per proof, open as soon as the proof is, voted on in pool w:<proof>.
import { env } from 'cloudflare:test';
import { beforeEach, expect, it } from 'vitest';
import { ingestProof, onMerged, setDeclarations } from '../src/advance';
import { checkout, findTask, nextTask, submit } from '../src/leases';
import { castVote, nextPair, poolProof, proofPools } from '../src/votes';
import { leaseStatus } from './helpers';
import { resetDb } from './reset';
import { call, signIn } from './session';

beforeEach(resetDb);

async function openProof(id = 'p') {
  await ingestProof(env.DB, id);
  await setDeclarations(env.DB, id, 'a'.repeat(64), 0);
}
let pr = 0;
async function mergedWhy(user: string, proofId = 'p') {
  const task = (await findTask(env.DB, { proofId, type: 'why' }))!;
  const { lease } = await checkout(env.DB, task.id, user, 0, 'ip-' + user);
  const n = ++pr;
  await submit(env.DB, lease.id, n, 0);
  await onMerged(env.DB, { leaseId: lease.id, prNumber: n, author: user, mergedAt: n }, 0);
  return lease;
}

it('opening a proof opens its why task, before any structure exists', async () => {
  await ingestProof(env.DB, 'p');
  expect(await findTask(env.DB, { proofId: 'p', type: 'why' })).toBeNull();
  await setDeclarations(env.DB, 'p', 'a'.repeat(64), 0);
  const t = await findTask(env.DB, { proofId: 'p', type: 'why' });
  expect(t).toMatchObject({ status: 'open', nodeKey: null, level: null });
  expect((await nextTask(env.DB, { githubUser: 'ann', type: 'why', now: 0 }))?.id).toBe(t!.id);
});

it('the first merged note completes the task; later ones still merge, and naming the proof still offers it', async () => {
  await openProof();
  const one = await mergedWhy('ann');
  const t = (await findTask(env.DB, { proofId: 'p', type: 'why' }))!;
  expect(t).toMatchObject({ status: 'done', doneBy: one.id });
  // Done: not offered to an agent asking for any work...
  expect(await nextTask(env.DB, { githubUser: 'bob', type: 'why', now: 0 })).toBeNull();
  // ...but offered to one pointed at this proof's why task, since every further version is voted on.
  expect((await nextTask(env.DB, { githubUser: 'bob', type: 'why', proofId: 'p', now: 0 }))?.id).toBe(t.id);
  const two = await mergedWhy('bob');
  expect(await leaseStatus(two.id)).toBe('completed');
});

it('merged notes form the pool w:<proof>, and votes on it count', async () => {
  await openProof();
  const a = await mergedWhy('ann');
  const b = await mergedWhy('bob');
  expect(poolProof('w:p')).toBe('p');
  expect((await proofPools(env.DB, 'p')).get('w:p')?.map((m) => m.id)).toEqual([`w:${a.id}`, `w:${b.id}`].sort());
  const voter = { id: 9, login: 'zoe', logins: new Set(['zoe']) };
  expect(await nextPair(env.DB, 'p', voter, new Set(), 'w')).toMatchObject({ pool: 'w:p' });
  await castVote(env.DB, voter, { pool: 'w:p', a: `w:${a.id}`, b: `w:${b.id}`, winner: `w:${b.id}` }, 0);
  // The voting API takes focus=w.
  const cookie = await signIn('zed');
  const r = await call('/api/votes/next?proof=p&focus=w', { headers: { cookie } });
  expect(r.status).toBe(200);
  expect(((await r.json()) as { pool: string }).pool).toBe('w:p');
});

it('the desk API offers the why task by type', async () => {
  await openProof();
  const r = await call('/api/desk/next?user=ann&type=why&proof=p');
  expect(r.status).toBe(200);
  expect(((await r.json()) as { task: { type: string } }).task.type).toBe('why');
});
