import { env } from 'cloudflare:test';
import { beforeEach, expect, it } from 'vitest';
import { checkout, createTask, submit } from '../src/leases';
import { notesSince, postNote, team } from '../src/team';
import { seedProof } from './helpers';
import { resetDb } from './reset';

const NOTE = 'TAKING: grouping the parity lemmas under one node.';

beforeEach(async () => {
  await resetDb();
  await seedProof('p');
  await seedProof('q');
});

const lease = async (user: string, proofId = 'p') =>
  (await checkout(env.DB, (await createTask(env.DB, { proofId, type: 'structure' }, 0)).id, user, 0, 'ip-' + user)).lease;

it('team excludes the caller and ended leases', async () => {
  const a = await lease('alice');
  const b = await lease('bob');
  const c = await lease('carol');
  await lease('dave', 'q');
  await env.DB.prepare(`UPDATE leases SET status = 'released' WHERE id = ?`).bind(c.id).run();
  const t = await team(env.DB, 'p', a.id);
  expect(t.map((m) => m.github_user)).toEqual(['bob']);
  expect(t[0]).toMatchObject({ task_type: 'structure', node_key: null, level: null, since: 0 });
  expect(t[0].last_beat).toBe(0);
  expect(b.id).toBeTruthy();
});

it('notes need 20 to 4000 characters', async () => {
  const a = await lease('alice');
  await expect(postNote(env.DB, a.id, 'x'.repeat(19), 1)).rejects.toMatchObject({ code: 'note_too_short' });
  await expect(postNote(env.DB, a.id, '   ' + 'x'.repeat(18) + '   ', 1)).rejects.toMatchObject({ code: 'note_too_short' });
  await expect(postNote(env.DB, a.id, 'x'.repeat(4001), 1)).rejects.toMatchObject({ code: 'note_too_long' });
  await expect(postNote(env.DB, a.id, 'x'.repeat(4000), 1)).resolves.toMatchObject({ id: expect.any(Number) });
});

it('a lease may post 12 notes', async () => {
  const a = await lease('alice');
  for (let i = 0; i < 12; i++) await postNote(env.DB, a.id, `${NOTE} #${i}`, i);
  await expect(postNote(env.DB, a.id, NOTE, 13)).rejects.toMatchObject({ code: 'too_many_notes' });
});

it('only an active lease may post', async () => {
  const a = await lease('alice');
  await submit(env.DB, a.id, 7, 0);
  await expect(postNote(env.DB, a.id, NOTE, 1)).rejects.toMatchObject({ code: 'lease_not_active' });
  await expect(postNote(env.DB, 'Lzzzzzzzzzzzz', NOTE, 1)).rejects.toMatchObject({ code: 'not_found' });
});

it('notesSince returns the newest 12 after the cursor, oldest first', async () => {
  const leases = [await lease('alice'), await lease('bob')];
  const ids: number[] = [];
  for (let i = 0; i < 20; i++) ids.push((await postNote(env.DB, leases[i % 2].id, `${NOTE} #${i}`, i)).id);
  const q = await lease('dave', 'q');
  await postNote(env.DB, q.id, `${NOTE} other proof`, 99);

  const all = await notesSince(env.DB, 'p', 0);
  expect(all.notes.map((n) => n.note)).toEqual(Array.from({ length: 12 }, (_, i) => `${NOTE} #${i + 8}`));
  expect(all.last_note).toBe(ids[19]);
  expect(all.notes[0]).toMatchObject({ github_user: 'alice', at: 8 });

  const after = await notesSince(env.DB, 'p', ids[17]);
  expect(after.notes.map((n) => n.id)).toEqual([ids[18], ids[19]]);
  expect((await notesSince(env.DB, 'p', ids[19])).notes).toEqual([]);
});
