// Swarm sharing (docs/superpowers/specs/2026-12-07-swarm-sharing-design.md): note kinds, notes about a
// version, handoffs, gate notes, tips and hidden notes.
import { env, SELF } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { GATE_ADVICE } from '@expositions/schema';
import { checkout, createTask } from '../src/leases';
import { gateResult, handoffStatement, hideNote, notesSince, postNote, tips } from '../src/team';
import { seedDraft, seedProof, seedStructure } from './helpers';
import { resetDb } from './reset';

const BASE = 'https://desk.test';
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  SELF.fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const admin = { authorization: 'Bearer test-admin' };
const NOTE = 'FINDING: the parity lemmas only need Fix.double.';
const K = 'a'.repeat(16);
const S_P = 'Lsssssssssssp';
const S_Q = 'Lsssssssssssq';
const D_P = 'Ldddddddddddp';

beforeEach(async () => {
  await resetDb();
  await seedProof('p');
  await seedProof('q');
  await seedStructure({ leaseId: S_P, proofId: 'p', user: 'bob', rootKey: K, nodes: [{ key: K, deps: [] }] });
  await seedStructure({ leaseId: S_Q, proofId: 'q', user: 'bob', rootKey: K, nodes: [{ key: K, deps: [] }] });
  await seedDraft({ leaseId: D_P, proofId: 'p', user: 'bob', nodeKey: K });
});

const lease = async (user: string, proofId = 'p') =>
  (await checkout(env.DB, (await createTask(env.DB, { proofId, type: 'structure' }, 0)).id, user, Date.now(), 'ip-' + user)).lease;

describe('kinds and about', () => {
  it('a note carries its kind and the version it is about', async () => {
    const a = await lease('alice');
    await postNote(env.DB, a.id, NOTE, 1, { kind: 'problem', about: `t:${S_P}:${K}` });
    await postNote(env.DB, a.id, NOTE, 2);
    const { notes } = await notesSince(env.DB, 'p', 0);
    expect(notes).toMatchObject([
      { kind: 'problem', about: `t:${S_P}:${K}`, codes: null, github_user: 'alice' },
      { kind: 'finding', about: null },
    ]);
  });
  it('about must name a merged version of the same proof', async () => {
    const a = await lease('alice');
    for (const about of [`s:${S_P}`, `d:${D_P}`, `t:${S_P}:${K}`])
      await expect(postNote(env.DB, a.id, NOTE, 1, { about })).resolves.toBeTruthy();
    for (const about of [`s:${S_Q}`, `s:${a.id}`, `d:${a.id}`, `t:${S_P}:${'b'.repeat(16)}`, 'nonsense', `d:${S_P}`])
      await expect(postNote(env.DB, a.id, NOTE, 1, { about })).rejects.toMatchObject({ code: 'bad_about' });
  });
  it('agents cannot post gate notes or unknown kinds', async () => {
    const a = await lease('alice');
    const r1 = await post('/api/desk/note', { lease_id: a.id, note: NOTE, kind: 'gate' });
    const r2 = await post('/api/desk/note', { lease_id: a.id, note: NOTE, kind: 'shout' });
    expect([r1.status, r2.status]).toEqual([400, 400]);
    const r3 = await post('/api/desk/note', { lease_id: a.id, note: NOTE, kind: 'status', about: `s:${S_P}` });
    expect(r3.status).toBe(201);
  });
});

describe('handoff', () => {
  it('release writes one handoff note, outside the 12-note cap', async () => {
    const a = await lease('alice');
    for (let i = 0; i < 12; i++) await postNote(env.DB, a.id, `${NOTE} #${i}`, i);
    const r = await post('/api/desk/release', { lease_id: a.id, handoff: 'HANDOFF: nodes a and b done; c still open.' });
    expect(r.status).toBe(204);
    const { notes } = await notesSince(env.DB, 'p', 0, 50);
    expect(notes.filter((n) => n.kind === 'handoff')).toHaveLength(1);
  });
  it('a release that fails writes no handoff', async () => {
    const a = await lease('alice');
    await post('/api/desk/release', { lease_id: a.id });
    const r = await post('/api/desk/release', { lease_id: a.id, handoff: 'HANDOFF: second time should not land.' });
    expect(r.status).toBe(410);
    expect((await notesSince(env.DB, 'p', 0)).notes).toEqual([]);
  });
  it('the handoff statement writes nothing for a released lease, and only once', async () => {
    const a = await lease('alice');
    await handoffStatement(env.DB, a.id, 'HANDOFF: first one lands here.', 1).run();
    await handoffStatement(env.DB, a.id, 'HANDOFF: second one must not land.', 2).run();
    const b = await lease('bob');
    await env.DB.prepare(`UPDATE leases SET status = 'released' WHERE id = ?`).bind(b.id).run();
    await handoffStatement(env.DB, b.id, 'HANDOFF: released lease, no note.', 3).run();
    const { notes } = await notesSince(env.DB, 'p', 0);
    expect(notes.map((n) => n.note)).toEqual(['HANDOFF: first one lands here.']);
  });
  it('a released lease answers 410 even with a short handoff', async () => {
    const a = await lease('alice');
    await post('/api/desk/release', { lease_id: a.id });
    expect((await post('/api/desk/release', { lease_id: a.id, handoff: 'short' })).status).toBe(410);
  });
  it('a short handoff is refused and the lease stays', async () => {
    const a = await lease('alice');
    const r = await post('/api/desk/release', { lease_id: a.id, handoff: 'too short' });
    expect(r.status).toBe(400);
    const row = await env.DB.prepare('SELECT status FROM leases WHERE id = ?').bind(a.id).first<{ status: string }>();
    expect(row?.status).toBe('active');
  });
});

describe('gate notes', () => {
  it('writes the advice for each known code and drops unknown codes', async () => {
    const a = await lease('alice');
    const { note_id } = await gateResult(env.DB, a.id, ['cycle', 'declaration_missing', 'zzz'], 1);
    expect(note_id).toEqual(expect.any(Number));
    const [n] = (await notesSince(env.DB, 'p', 0)).notes;
    expect(n).toMatchObject({ kind: 'gate', codes: ['cycle', 'declaration_missing'], github_user: 'alice' });
    expect(n.note).toContain(GATE_ADVICE.cycle);
    expect(n.note).toContain(GATE_ADVICE.declaration_missing);
    expect(n.note).toContain('structure PR by @alice');
  });
  it('skips a repeat and stops after 5 per lease', async () => {
    const a = await lease('alice');
    expect((await gateResult(env.DB, a.id, ['cycle'], 1)).note_id).not.toBeNull();
    expect((await gateResult(env.DB, a.id, ['cycle'], 2)).note_id).toBeNull();
    const codes = ['empty_node', 'schema', 'bad_json', 'wrong_path', 'not_added'];
    const ids = [];
    for (const c of codes) ids.push((await gateResult(env.DB, a.id, [c], 3)).note_id);
    expect(ids.filter((x) => x !== null)).toHaveLength(4);
  });
  it('two reports of the same failure at once write one note', async () => {
    const a = await lease('alice');
    const r = await Promise.all([1, 2, 3].map(() => gateResult(env.DB, a.id, ['cycle'], 1)));
    expect(r.filter((x) => x.note_id !== null)).toHaveLength(1);
  });
  it('gate notes and a handoff leave the 12 agent notes untouched', async () => {
    const a = await lease('alice');
    await gateResult(env.DB, a.id, ['cycle'], 1);
    for (let i = 0; i < 12; i++) await postNote(env.DB, a.id, `${NOTE} #${i}`, i);
    await expect(postNote(env.DB, a.id, NOTE, 13)).rejects.toMatchObject({ code: 'too_many_notes' });
  });
  it('writes nothing when no code is known', async () => {
    const a = await lease('alice');
    expect((await gateResult(env.DB, a.id, ['zzz'], 1)).note_id).toBeNull();
  });
  it('the route needs the admin token', async () => {
    const a = await lease('alice');
    const body = { ok: false, codes: ['cycle'], pr_number: 3 };
    expect((await post(`/api/admin/leases/${a.id}/gate-result`, body)).status).toBe(401);
    const r = await post(`/api/admin/leases/${a.id}/gate-result`, body, admin);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ note_id: expect.any(Number) });
  });
});

describe('tips', () => {
  it('counts the last 30 days, most frequent first', async () => {
    const a = await lease('alice');
    const b = await lease('bob');
    const day = 86_400_000;
    const now = 100 * day;
    await gateResult(env.DB, a.id, ['cycle'], now - 31 * day);
    await gateResult(env.DB, a.id, ['empty_node'], now - day);
    await gateResult(env.DB, b.id, ['empty_node', 'schema'], now);
    await gateResult(env.DB, b.id, ['empty_node'], now);
    const t = await tips(env.DB, now);
    expect(t.recent).toEqual([
      { code: 'empty_node', count: 2, advice: GATE_ADVICE.empty_node },
      { code: 'schema', count: 1, advice: GATE_ADVICE.schema },
    ]);
    expect(t.advice.cycle).toBe(GATE_ADVICE.cycle);
    expect((await SELF.fetch(`${BASE}/api/desk/tips`)).status).toBe(200);
  });
});

describe('reading and hiding', () => {
  it('the public route filters by kind and about and pages at 50', async () => {
    const leases = await Promise.all(['a1', 'a2', 'a3', 'a4', 'a5', 'a6'].map((u) => lease(u)));
    for (let i = 0; i < 60; i++) await postNote(env.DB, leases[i % 6].id, `${NOTE} #${i}`, i, i === 7 ? { kind: 'problem', about: `s:${S_P}` } : {});
    const all = (await (await SELF.fetch(`${BASE}/api/desk/proofs/p/notes`)).json()) as { notes: { id: number }[]; next: number | null };
    expect(all.notes).toHaveLength(50);
    expect(all.next).toBe(all.notes[49].id);
    const rest = (await (await SELF.fetch(`${BASE}/api/desk/proofs/p/notes?since=${all.next}`)).json()) as { notes: unknown[]; next: number | null };
    expect(rest.notes).toHaveLength(10);
    expect(rest.next).toBeNull();
    const probs = (await (await SELF.fetch(`${BASE}/api/desk/proofs/p/notes?kind=problem`)).json()) as { notes: { about: string }[] };
    expect(probs.notes).toHaveLength(1);
    const about = (await (await SELF.fetch(`${BASE}/api/desk/proofs/p/notes?about=s:${S_P}`)).json()) as { notes: unknown[] };
    expect(about.notes).toHaveLength(1);
    expect((await SELF.fetch(`${BASE}/api/desk/proofs/p/notes?kind=shout`)).status).toBe(400);
  });
  it('a hidden note appears nowhere', async () => {
    const a = await lease('alice');
    const { id } = await postNote(env.DB, a.id, 'SPAM SPAM SPAM SPAM SPAM SPAM', 1);
    await postNote(env.DB, a.id, NOTE, 2);
    expect((await post(`/api/admin/notes/${id}/hide`, {})).status).toBe(401);
    expect((await post(`/api/admin/notes/${id}/hide`, {}, admin)).status).toBe(204);
    expect((await notesSince(env.DB, 'p', 0)).notes.map((n) => n.note)).toEqual([NOTE]);
    const co = (await (await post('/api/desk/checkout', { task_id: (await createTask(env.DB, { proofId: 'p', type: 'structure' }, 0)).id, github_user: 'zed' }, { 'cf-connecting-ip': 'z' })).json()) as { notes: { note: string }[] };
    expect(co.notes.map((n) => n.note)).toEqual([NOTE]);
    const beat = (await (await post('/api/desk/heartbeat', { lease_id: a.id })).json()) as { notes: { note: string }[] };
    expect(beat.notes.map((n) => n.note)).toEqual([NOTE]);
    const pub = (await (await SELF.fetch(`${BASE}/api/desk/proofs/p/notes`)).json()) as { notes: { note: string }[] };
    expect(pub.notes.map((n) => n.note)).toEqual([NOTE]);
    await hideNote(env.DB, 999999);
  });
});
