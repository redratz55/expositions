import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import { vi } from 'vitest';
import worker from '../src/index';

const BASE = 'https://desk.test';
export async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const ctx = createExecutionContext();
  const r = await worker.fetch(new Request(BASE + path, { redirect: 'manual', ...init }), env as never, ctx);
  await waitOnExecutionContext(ctx);
  return r;
}
export const cookieOf = (r: Response, name: string) =>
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
/** A stable GitHub account number per login, unless the test gives one (a renamed account keeps its id). */
const idFor = (login: string) => [...login].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 1_000_000_007, 7);

export async function signIn(login: string, createdAt = '2020-01-01T00:00:00Z', id = idFor(login)): Promise<string> {
  const start = await call('/api/auth/login?return=/proofs/p/compare/');
  const state = new URL(start.headers.get('location')!).searchParams.get('state')!;
  const stateCookie = cookieOf(start, 'exp_oauth')!.split(';')[0];
  const spy = fakeGithub({ login, id, created_at: createdAt });
  const cb = await call(`/api/auth/callback?code=c&state=${state}`, { headers: { cookie: stateCookie } });
  spy.mockRestore();
  const session = cookieOf(cb, 'exp_session');
  return session ? session.split(';')[0] : '';
}

