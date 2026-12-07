import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index';
import { resetDb } from './reset';

const BASE = 'https://desk.test';
beforeEach(resetDb);
afterEach(() => vi.restoreAllMocks());

export async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const ctx = createExecutionContext();
  const r = await worker.fetch(new Request(BASE + path, { redirect: 'manual', ...init }), env as never, ctx);
  await waitOnExecutionContext(ctx);
  return r;
}
const cookieOf = (r: Response, name: string) =>
  (r.headers.getSetCookie?.() ?? [r.headers.get('set-cookie') ?? '']).find((c) => c.startsWith(name + '='));

/** Stand in for GitHub: the token exchange, then GET /user. */
export function fakeGithub(user: { login: string; id: number; created_at: string }) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('https://github.com/login/oauth/access_token')) return Response.json({ access_token: 'gho_test' });
    if (url === 'https://api.github.com/user') return Response.json(user);
    throw new Error('unexpected fetch ' + url);
  });
}

/** Sign in as `login` and return the session cookie header value. */
export async function signIn(login: string, createdAt = '2020-01-01T00:00:00Z'): Promise<string> {
  const start = await call('/api/auth/login?return=/proofs/p/compare/');
  const state = new URL(start.headers.get('location')!).searchParams.get('state')!;
  const stateCookie = cookieOf(start, 'exp_oauth')!.split(';')[0];
  const spy = fakeGithub({ login, id: 1, created_at: createdAt });
  const cb = await call(`/api/auth/callback?code=c&state=${state}`, { headers: { cookie: stateCookie } });
  spy.mockRestore();
  const session = cookieOf(cb, 'exp_session');
  return session ? session.split(';')[0] : '';
}

describe('sign in with GitHub', () => {
  it('login redirects to GitHub with a state it also sets as a cookie', async () => {
    const r = await call('/api/auth/login?return=/proofs/p/compare/');
    expect(r.status).toBe(302);
    const loc = new URL(r.headers.get('location')!);
    expect(loc.origin + loc.pathname).toBe('https://github.com/login/oauth/authorize');
    expect(loc.searchParams.get('client_id')).toBe('test-client');
    expect(loc.searchParams.get('scope')).toBe('');
    const state = loc.searchParams.get('state')!;
    expect(state).toMatch(/^[0-9a-f]{32}$/);
    expect(cookieOf(r, 'exp_oauth')).toContain(state);
    expect(cookieOf(r, 'exp_oauth')).toContain('HttpOnly');
  });
  it('refuses a return path that leaves the site', async () => {
    for (const ret of ['https://evil.test/', '//evil.test/', 'x']) expect((await call(`/api/auth/login?return=${encodeURIComponent(ret)}`)).status).toBe(400);
  });
  it('refuses a callback whose state does not match', async () => {
    const r = await call('/api/auth/callback?code=c&state=' + 'a'.repeat(32), { headers: { cookie: 'exp_oauth=' + 'b'.repeat(32) + '|/' } });
    expect(r.status).toBe(400);
  });
  it('signs in, stores only a hash of the session, and redirects back to the site', async () => {
    const start = await call('/api/auth/login?return=/proofs/p/compare/');
    const state = new URL(start.headers.get('location')!).searchParams.get('state')!;
    fakeGithub({ login: 'Alice', id: 7, created_at: '2020-01-01T00:00:00Z' });
    const cb = await call(`/api/auth/callback?code=c&state=${state}`, { headers: { cookie: cookieOf(start, 'exp_oauth')!.split(';')[0] } });
    expect(cb.status).toBe(302);
    expect(cb.headers.get('location')).toBe('https://site.test/proofs/p/compare/');
    const c = cookieOf(cb, 'exp_session')!;
    expect(c).toMatch(/HttpOnly/);
    expect(c).toMatch(/Secure/);
    expect(c).toMatch(/SameSite=Lax/);
    const token = c.split(';')[0].split('=')[1];
    const rows = (await env.DB.prepare('SELECT token_hash, github_user FROM sessions').all()).results;
    expect(rows).toHaveLength(1);
    expect(rows[0].github_user).toBe('alice');
    expect(rows[0].token_hash).not.toBe(token);
    const me = await call('/api/auth/me', { headers: { cookie: c.split(';')[0] } });
    expect(await me.json()).toEqual({ user: 'alice' });
  });
  it('turns away GitHub accounts younger than 30 days', async () => {
    const recent = new Date(Date.now() - 5 * 86_400_000).toISOString();
    expect(await signIn('newbie', recent)).toBe('');
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM sessions').first<{ n: number }>())!.n).toBe(0);
  });
  it('me is 401 without a session, and after sign-out', async () => {
    expect((await call('/api/auth/me')).status).toBe(401);
    const cookie = await signIn('alice');
    expect((await call('/api/auth/me', { headers: { cookie } })).status).toBe(200);
    expect((await call('/api/auth/logout', { method: 'POST', headers: { cookie, origin: 'https://site.test' } })).status).toBe(204);
    expect((await call('/api/auth/me', { headers: { cookie } })).status).toBe(401);
  });
  it('an expired session is not accepted', async () => {
    const cookie = await signIn('alice');
    await env.DB.prepare('UPDATE sessions SET expires_at = 1').run();
    expect((await call('/api/auth/me', { headers: { cookie } })).status).toBe(401);
  });
});
