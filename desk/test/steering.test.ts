import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import type { KeyedStructure } from '@expositions/schema';
import { ingestProof, onMerged, setDeclarations } from '../src/advance';
import { checkout, findTask, submit } from '../src/leases';
import { awardMerge, pointsBoard } from '../src/points';
import { policyFor, refreshInterest, serveNext, snapshot } from '../src/steering';
import { call, signIn } from './session';
import { seedDraft, seedStructure } from './helpers';
import { resetDb } from './reset';
import votesSrc from '../src/votes.ts?raw';

const SHA = 'a'.repeat(64);
const K = (c: string) => c.repeat(16);
const L = (c: string) => 'L' + c.repeat(12);
const DAY = 86_400_000;
const NOW = 100 * DAY;

type Row = Record<string, unknown>;
const rows = async (sql: string, ...args: unknown[]) => (await env.DB.prepare(sql).bind(...args).all<Row>()).results;

async function openProof(id: string) {
  await ingestProof(env.DB, id);
  await setDeclarations(env.DB, id, SHA, 0);
}
async function setInterest(scores: Record<string, number>) {
  await env.DB.prepare(`INSERT INTO cached (key, value, at) VALUES ('interest_scores', ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`)
    .bind(JSON.stringify({ scores }), NOW)
    .run();
}
const serve = (user: string, extra: Partial<Parameters<typeof serveNext>[1]> = {}) =>
  serveNext(env.DB, { githubUser: user, now: NOW, policy: 'v1', ...extra });

const keyed = (hash = 'G1'): KeyedStructure => ({
  groupingHash: hash,
  rootKey: K('r'),
  nodes: [
    { key: K('r'), decls: ['OMA.solution'], deps: [K('a')] },
    { key: K('a'), decls: ['D.a'], deps: [] },
  ],
});

let pr = 0;
async function merge(user: string, taskId: string, structure?: KeyedStructure, now = NOW) {
  const { lease } = await checkout(env.DB, taskId, user, now, 'ip-' + user);
  const n = ++pr;
  await submit(env.DB, lease.id, n, now);
  await onMerged(env.DB, { leaseId: lease.id, prNumber: n, author: user, mergedAt: now, structure }, now);
  return lease.id;
}

beforeEach(resetDb);

describe('policy', () => {
  it('alternates by UTC day, defaults to v1', () => {
    expect(policyFor(undefined, 0)).toBe('v1');
    expect(policyFor('v0', 0)).toBe('v0');
    expect(policyFor('alternate', 0)).toBe('v1');
    expect(policyFor('alternate', DAY)).toBe('v0');
  });
});

describe('serving by priority (v1)', () => {
  it('serves a structure on an untouched proof, with priority, points and a reason', async () => {
    await openProof('p');
    await setInterest({ p: 80 });
    const s = (await serve('alice', { seed: 'x' }))!;
    expect(s.task.type).toBe('structure');
    expect(s.priority).toBeCloseTo(0.8);
    expect(s.points).toBe(Math.round(40 * 1.3));
    expect(s.reason).toBe('high-interest proof · no structure yet');
  });

  it('prefers the more interesting proof, but samples within the top 5', async () => {
    await openProof('hi');
    await openProof('lo');
    await setInterest({ hi: 90, lo: 10 });
    const got: Record<string, number> = {};
    for (let i = 0; i < 60; i++) {
      const s = (await serve('alice', { seed: `s${i}`, type: 'structure' }))!;
      got[s.task.proofId] = (got[s.task.proofId] ?? 0) + 1;
    }
    expect(got.hi).toBeGreaterThan(40);
    expect(got.lo ?? 0).toBeGreaterThan(0);
  });

  it('replays exactly for the same state and seed, and logs every serve', async () => {
    await openProof('p');
    await openProof('q');
    const a = await serve('alice', { seed: 'same' });
    const b = await serve('alice', { seed: 'same' });
    expect(a!.task.id).toBe(b!.task.id);
    const log = await rows('SELECT account, chosen_task, policy, candidates FROM serve_log');
    expect(log).toHaveLength(2);
    expect(log[0].chosen_task).toBe(a!.task.id);
    expect(log[0].policy).toBe('v1');
    expect(JSON.parse(log[0].candidates as string).length).toBeGreaterThan(0);
  });

  it('after a structure merges, drafts outrank another structure and why needs a structure', async () => {
    await openProof('p');
    const before = (await serve('bob', { type: 'why', seed: 'w' }));
    expect(before).toBeNull();
    await merge('alice', (await findTask(env.DB, { proofId: 'p', type: 'structure' }))!.id, keyed());
    const snap = await snapshot(env.DB, NOW);
    const pi = (u: string) => snap.units.find((x) => x.unit === u)?.pi ?? 0;
    expect(pi(`draft:${K('a')}:full`)).toBeGreaterThan(pi('structure'));
    expect(pi('why')).toBeGreaterThan(0);
  });

  it('never serves a draft of a parked key', async () => {
    await openProof('p');
    await seedStructure({ leaseId: L('a'), proofId: 'p', user: 'alice', status: 'superseded', rootKey: K('r'), nodes: [{ key: K('z'), deps: [] }] });
    await env.DB.prepare(`INSERT INTO tasks (id, proof_id, type, node_key, level, status, created_at) VALUES ('tz', 'p', 'draft', ?, 'full', 'open', 0)`).bind(K('z')).run();
    for (let i = 0; i < 20; i++) expect((await serve('bob', { seed: `p${i}` }))?.task.id).not.toBe('tz');
  });

  it('respects the per-unit cap (why: 1) and own leases', async () => {
    await openProof('p');
    await seedStructure({ leaseId: L('s'), proofId: 'p', user: 'zed', rootKey: K('r'), nodes: [{ key: K('r'), deps: [] }] });
    const why = (await findTask(env.DB, { proofId: 'p', type: 'why' }))!;
    await checkout(env.DB, why.id, 'carol', NOW, 'ip-c');
    for (let i = 0; i < 20; i++) {
      const s = await serve('bob', { seed: `c${i}`, type: 'why' });
      expect(s).toBeNull();
    }
  });

  it('a directed request (one proof and type) gets that task even when it is worth nothing now', async () => {
    await openProof('p');
    const s = await serve('bob', { proofId: 'p', type: 'why' });
    expect(s!.task.type).toBe('why');
    expect(s!.priority).toBe(0);
    expect(s!.points).toBe(5);
  });

  it('v0 keeps the oldest-first order', async () => {
    await openProof('p');
    const s = await serveNext(env.DB, { githubUser: 'a', now: NOW, policy: 'v0' });
    expect(s!.policy).toBe('v0');
    expect(await rows('SELECT * FROM serve_log')).toHaveLength(0);
  });
});

describe('points', () => {
  it('locks the quote at checkout; a revived lease keeps it', async () => {
    await openProof('p');
    await setInterest({ p: 100 });
    const task = (await findTask(env.DB, { proofId: 'p', type: 'structure' }))!;
    const r = await call('/api/desk/checkout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ task_id: task.id, github_user: 'alice' }) });
    const body = (await r.json()) as { points: number; lease_id: string };
    expect(body.points).toBe(60);
    await setInterest({ p: 0 });
    await env.DB.prepare(`DELETE FROM cached WHERE key = 'steer'`).run();
    const again = (await (await call('/api/desk/checkout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ task_id: task.id, github_user: 'alice' }) })).json()) as { points: number };
    expect(again.points).toBe(60);
  });

  it('pays 30% of a structure quote on merge, once, to the account', async () => {
    await openProof('p');
    await setInterest({ p: 100 });
    await snapshot(env.DB, NOW);
    const task = (await findTask(env.DB, { proofId: 'p', type: 'structure' }))!;
    const { lease } = await checkout(env.DB, task.id, 'alice', NOW, 'ip');
    await env.DB.prepare('UPDATE leases SET quote = 60, model = ? WHERE id = ?').bind('m1', lease.id).run();
    await submit(env.DB, lease.id, 7, NOW);
    await onMerged(env.DB, { leaseId: lease.id, prNumber: 7, author: 'alice', mergedAt: NOW, structure: keyed() }, NOW);
    await awardMerge(env.DB, lease.id, NOW);
    const ledger = await rows('SELECT account, actor, model, category, stage, amount FROM points_ledger');
    expect(ledger).toEqual([{ account: 'alice', actor: 'agent', model: 'm1', category: 'structuring', stage: 'merge', amount: 18 }]);
  });

  it('pays a new vote once; changing it pays nothing more', async () => {
    await openProof('p');
    await seedStructure({ leaseId: L('a'), proofId: 'p', user: 'alice', rootKey: K('a'), nodes: [{ key: K('a'), deps: [] }] });
    await seedStructure({ leaseId: L('b'), proofId: 'p', user: 'bob', rootKey: K('a'), nodes: [{ key: K('b'), deps: [] }] });
    const cookie = await signIn('zoe');
    const vote = (winner: string) =>
      call('/api/votes', {
        method: 'POST',
        headers: { origin: 'https://site.test', 'content-type': 'application/json', cookie },
        body: JSON.stringify({ pool: 's:p', a: `s:${L('a')}`, b: `s:${L('b')}`, winner }),
      });
    expect((await vote(`s:${L('a')}`)).status).toBe(201);
    expect((await vote(`s:${L('b')}`)).status).toBe(201);
    const ledger = await rows('SELECT account, category, stage, amount FROM points_ledger');
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ account: 'zoe', category: 'voting', stage: 'complete' });
    // Fresh structure pool: π = I/100 × 1 = 0.5 → quote 2 × 1.0 = 2, × w 0.5 = 1.
    expect(ledger[0].amount).toBe(1);
  });

  it('pays the leader and runner-up of a settled pool, and never the passing stage while verification is off', async () => {
    await openProof('p');
    await seedStructure({ leaseId: L('a'), proofId: 'p', user: 'alice', rootKey: K('a'), nodes: [{ key: K('a'), deps: [] }] });
    await seedDraft({ leaseId: L('d'), proofId: 'p', user: 'dave', nodeKey: K('a') });
    await seedDraft({ leaseId: L('e'), proofId: 'p', user: 'erin', nodeKey: K('a') });
    await env.DB.prepare('UPDATE leases SET quote = 20 WHERE id IN (?, ?)').bind(L('d'), L('e')).run();
    const pool = `d:p:${K('a')}:full`;
    for (let i = 0; i < 3; i++)
      await env.DB.prepare(`INSERT INTO votes (proof_id, pool, a, b, winner, voter_id, github_user, created_at) VALUES ('p', ?, ?, ?, ?, ?, 'v', 0)`)
        .bind(pool, `d:${L('d')}`, `d:${L('e')}`, `d:${L('d')}`, i + 1)
        .run();
    await snapshot(env.DB, NOW);
    const ledger = await rows('SELECT account, stage, amount FROM points_ledger ORDER BY account');
    expect(ledger).toEqual([
      { account: 'dave', stage: 'lead', amount: 7 },
      { account: 'erin', stage: 'runner_up', amount: 3 },
    ]);
    await env.DB.prepare(`DELETE FROM cached WHERE key = 'steer'`).run();
    await snapshot(env.DB, NOW + 1);
    expect(await rows('SELECT * FROM points_ledger')).toHaveLength(2);
    expect(await rows(`SELECT * FROM points_ledger WHERE stage = 'passing'`)).toHaveLength(0);
  });

  it('pauses a parked draft\'s outcome payments', async () => {
    await openProof('p');
    await seedDraft({ leaseId: L('d'), proofId: 'p', user: 'dave', nodeKey: K('a') });
    await seedDraft({ leaseId: L('e'), proofId: 'p', user: 'erin', nodeKey: K('a') });
    for (let i = 0; i < 3; i++)
      await env.DB.prepare(`INSERT INTO votes (proof_id, pool, a, b, winner, voter_id, github_user, created_at) VALUES ('p', ?, ?, ?, ?, ?, 'v', 0)`)
        .bind(`d:p:${K('a')}:full`, `d:${L('d')}`, `d:${L('e')}`, `d:${L('d')}`, i + 1)
        .run();
    await snapshot(env.DB, NOW);
    expect(await rows('SELECT * FROM points_ledger')).toHaveLength(0);
  });

  it('diminishing returns and the soft cap at award time', async () => {
    await openProof('p');
    await env.DB.prepare(
      `INSERT INTO points_ledger (account, actor, proof_id, task, category, unit, stage, kind, amount, reason, policy_version, at)
       VALUES ('alice', 'agent', 'p', 'why', 'explaining', 'x', 'merge', 'award', 250, 'r', 1, ?)`,
    ).bind(NOW - 1000).run();
    const why = (await findTask(env.DB, { proofId: 'p', type: 'why' }))!;
    const { lease } = await checkout(env.DB, why.id, 'alice', NOW, 'ip');
    await env.DB.prepare('UPDATE leases SET quote = 10, status = ? WHERE id = ?').bind('completed', lease.id).run();
    await awardMerge(env.DB, lease.id, NOW);
    // 10 × 50% × 0.8 (second why on p today) × 0.5 (past 200 today) = 2
    expect((await rows(`SELECT amount FROM points_ledger WHERE unit = ?`, `lease:${lease.id}`))[0].amount).toBe(2);
  });

  it('the board lists GitHub accounts only, all time and last 30 days', async () => {
    const ins = (account: string, model: string | null, category: string, amount: number, at: number, unit: string) =>
      env.DB.prepare(
        `INSERT INTO points_ledger (account, actor, model, proof_id, task, category, unit, stage, kind, amount, reason, policy_version, at)
         VALUES (?, ?, ?, 'p', 'draft', ?, ?, 'merge', 'award', ?, 'r', 1, ?)`,
      ).bind(account, model ? 'agent' : 'person', model, category, unit, amount, at).run();
    await ins('alice', 'm1', 'explaining', 10, NOW - 40 * DAY, 'u1');
    await ins('alice', null, 'voting', 2, NOW, 'u2');
    await ins('bob', 'm2', 'structuring', 9, NOW, 'u3');
    const b = await pointsBoard(env.DB, NOW);
    expect(b.season).toBe(0);
    expect(b.categories).toEqual(['structuring', 'explaining', 'voting']);
    expect(b.all).toEqual([
      { name: 'alice', total: 12, by: { explaining: 10, voting: 2 } },
      { name: 'bob', total: 9, by: { structuring: 9 } },
    ]);
    expect(b.recent.map((r) => [r.name, r.total])).toEqual([['bob', 9], ['alice', 2]]);
    const res = (await (await call('/api/votes/board')).json()) as { points: { all: { name: string }[] } };
    expect(res.points.all.map((r) => r.name)).toEqual(['alice', 'bob']);
  });
});

describe('task values on the board', () => {
  it('sends every open unit\'s priority per proof, in the same one request', async () => {
    await openProof('p');
    await setInterest({ p: 80 });
    const res = (await (await call('/api/votes/board')).json()) as { steer: { priorities: Record<string, Record<string, number>> } };
    expect(res.steer.priorities.p).toEqual({ structure: 0.8 });
  });
});

describe('interest scores', () => {
  it('reads the site once per 6 hours and keeps the last good scores on failure', async () => {
    const ok = (async () => Response.json({ proofs: [{ id: 'p', score: 77 }, { id: 'q', score: 'x' }] })) as unknown as typeof fetch;
    const bad = (async () => new Response('no', { status: 500 })) as unknown as typeof fetch;
    expect(await refreshInterest(env.DB, 'https://site.test/interest.json', NOW, ok)).toBe(true);
    expect(await refreshInterest(env.DB, 'https://site.test/interest.json', NOW + 1000, bad)).toBe(false);
    expect(await refreshInterest(env.DB, 'https://site.test/interest.json', NOW + 7 * 3600_000, bad)).toBe(false);
    const v = JSON.parse(((await rows(`SELECT value FROM cached WHERE key = 'interest_scores'`))[0].value) as string);
    expect(v.scores).toEqual({ p: 77 });
  });
  it('new scores drop the cached priorities, so prices use them at once', async () => {
    await openProof('p');
    expect((await snapshot(env.DB, NOW)).units.find((u) => u.proof === 'p')!.pi).toBe(0.5);
    const ok = (async () => Response.json({ proofs: [{ id: 'p', score: 90 }] })) as unknown as typeof fetch;
    await refreshInterest(env.DB, 'https://site.test/interest.json', NOW + 1000, ok);
    expect((await snapshot(env.DB, NOW + 2000)).units.find((u) => u.proof === 'p')!.pi).toBe(0.9);
  });
});

describe('firewall', () => {
  it('votes and ratings code never imports points', () => {
    expect(votesSrc).not.toMatch(/points/);
  });
});
