import { beforeEach, describe, expect, it } from 'vitest';
import { call, signIn } from './session';
import { seedProof } from './helpers';
import { resetDb } from './reset';

const SITE = { origin: 'https://site.test', 'content-type': 'application/json' };
const want = (cookie: string | null, body: unknown, headers: Record<string, string> = SITE) =>
  call('/api/interest', { method: 'POST', headers: { ...headers, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
const counts = async () => ((await (await call('/api/interest/counts')).json()) as { counts: Record<string, number> }).counts;

beforeEach(async () => {
  await resetDb();
  await seedProof('p');
  await seedProof('q');
});

describe('want this explained', () => {
  it('want is idempotent', async () => {
    const cookie = await signIn('alice');
    expect((await want(cookie, { proof_id: 'p', want: true })).status).toBe(204);
    expect((await want(cookie, { proof_id: 'p', want: true })).status).toBe(204);
    expect(await counts()).toEqual({ p: 1 });
  });
  it('counts one per account', async () => {
    await want(await signIn('alice'), { proof_id: 'p', want: true });
    await want(await signIn('bob'), { proof_id: 'p', want: true });
    await want(await signIn('bob'), { proof_id: 'q', want: true });
    expect(await counts()).toEqual({ p: 2, q: 1 });
  });
  it('unwant removes it', async () => {
    const cookie = await signIn('alice');
    await want(cookie, { proof_id: 'p', want: true });
    expect((await want(cookie, { proof_id: 'p', want: false })).status).toBe(204);
    const mine = await call('/api/interest/mine', { headers: { cookie } });
    expect(await mine.json()).toEqual({ proof_ids: [] });
  });
  it('lists your own wants', async () => {
    const cookie = await signIn('alice');
    await want(cookie, { proof_id: 'q', want: true });
    await want(cookie, { proof_id: 'p', want: true });
    expect(await (await call('/api/interest/mine', { headers: { cookie } })).json()).toEqual({ proof_ids: ['p', 'q'] });
  });
  it('requires a session', async () => {
    expect((await want(null, { proof_id: 'p', want: true })).status).toBe(401);
    expect((await call('/api/interest/mine')).status).toBe(401);
  });
  it('requires the site origin', async () => {
    const cookie = await signIn('alice');
    expect((await want(cookie, { proof_id: 'p', want: true }, { 'content-type': 'application/json' })).status).toBe(401);
  });
  it('rejects an unknown proof', async () => {
    expect((await want(await signIn('alice'), { proof_id: 'nope', want: true })).status).toBe(404);
  });
  it('rejects a bad body', async () => {
    expect((await want(await signIn('alice'), { proof_id: 'p', want: 'yes' })).status).toBe(400);
  });
  it('counts are public', async () => {
    const r = await call('/api/interest/counts');
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ counts: {} });
  });
});
