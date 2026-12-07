/**
 * Sign in with GitHub for voters (docs/superpowers/specs/2026-12-06-pairwise-voting-design.md).
 * An OAuth App with no scopes: only the public login is read, and GitHub's token is dropped at once.
 * Sessions are random tokens in an HttpOnly cookie, stored only as their SHA-256.
 */
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { MIN_ACCOUNT_AGE_DAYS } from '@exposition/schema';
import { DeskError } from './types';

export interface AuthEnv {
  DB: D1Database;
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  /** The site's origin, e.g. https://exposition.dev. Votes and sign-out are accepted only from it. */
  SITE_ORIGIN: string;
}

const SESSION = 'exp_session';
const OAUTH = 'exp_oauth';
const SESSION_MS = 30 * 86_400_000;
const DAY_MS = 86_400_000;

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const randomHex = (n: number) => hex(crypto.getRandomValues(new Uint8Array(n)));
async function sha256(s: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))));
}

/** A path on the site: starts with one slash, no scheme or host. */
const safeReturn = (p: string | undefined) => (p && /^\/(?![/\\])[\x21-\x7e]*$/.test(p) ? p : null);

export async function sessionUser<E extends AuthEnv>(c: Context<{ Bindings: E }>): Promise<string | null> {
  const token = getCookie(c, SESSION);
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const row = await c.env.DB.prepare('SELECT github_user FROM sessions WHERE token_hash = ? AND expires_at > ?')
    .bind(await sha256(token), Date.now())
    .first<{ github_user: string }>();
  return row?.github_user ?? null;
}

/** For state-changing requests from the browser: the request must come from the site itself. */
export function requireSiteOrigin<E extends AuthEnv>(c: Context<{ Bindings: E }>): void {
  if (c.req.header('origin') !== c.env.SITE_ORIGIN) throw new DeskError('unauthorized', 'wrong origin');
}

export const auth = new Hono<{ Bindings: AuthEnv }>();

auth.get('/login', (c) => {
  const ret = safeReturn(c.req.query('return'));
  if (!ret) throw new DeskError('bad_request', 'return must be a path on the site');
  const state = randomHex(16);
  setCookie(c, OAUTH, `${state}|${ret}`, { httpOnly: true, secure: true, sameSite: 'Lax', path: '/api/auth', maxAge: 600 });
  const u = new URL('https://github.com/login/oauth/authorize');
  u.searchParams.set('client_id', c.env.GITHUB_CLIENT_ID);
  u.searchParams.set('redirect_uri', new URL('/api/auth/callback', c.req.url).href);
  u.searchParams.set('scope', '');
  u.searchParams.set('state', state);
  u.searchParams.set('allow_signup', 'false');
  return c.redirect(u.href, 302);
});

auth.get('/callback', async (c) => {
  const [state, ret] = (getCookie(c, OAUTH) ?? '').split('|');
  deleteCookie(c, OAUTH, { path: '/api/auth' });
  const code = c.req.query('code');
  if (!state || !code || c.req.query('state') !== state || !safeReturn(ret)) throw new DeskError('bad_request', 'bad sign-in state');

  const tok = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: c.env.GITHUB_CLIENT_ID, client_secret: c.env.GITHUB_CLIENT_SECRET, code }),
  });
  const { access_token } = (await tok.json()) as { access_token?: string };
  if (!access_token) throw new DeskError('unauthorized', 'GitHub refused the code');
  const ures = await fetch('https://api.github.com/user', {
    headers: { authorization: `Bearer ${access_token}`, accept: 'application/vnd.github+json', 'user-agent': 'exposition-desk' },
  });
  if (!ures.ok) throw new DeskError('unauthorized', 'GitHub user lookup failed');
  const gh = (await ures.json()) as { login?: string; id?: number; created_at?: string };
  if (!gh.login || typeof gh.id !== 'number' || !gh.created_at) throw new DeskError('unauthorized', 'unexpected GitHub user');

  const back = new URL(ret!, c.env.SITE_ORIGIN);
  if (Date.now() - Date.parse(gh.created_at) < MIN_ACCOUNT_AGE_DAYS * DAY_MS) {
    back.searchParams.set('signin', 'too_new');
    return c.redirect(back.href, 302);
  }
  const user = gh.login.toLowerCase();
  const token = randomHex(32);
  const now = Date.now();
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO users (github_user, github_id, first_seen) VALUES (?, ?, ?) ON CONFLICT (github_user) DO UPDATE SET github_id = excluded.github_id')
      .bind(user, gh.id, now),
    c.env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
    c.env.DB.prepare('INSERT INTO sessions (token_hash, github_user, expires_at) VALUES (?, ?, ?)').bind(await sha256(token), user, now + SESSION_MS),
  ]);
  setCookie(c, SESSION, token, { httpOnly: true, secure: true, sameSite: 'Lax', path: '/', maxAge: SESSION_MS / 1000 });
  return c.redirect(back.href, 302);
});

auth.get('/me', async (c) => {
  const user = await sessionUser(c);
  return user ? c.json({ user }) : c.json({ error: 'unauthorized' }, 401);
});

auth.post('/logout', async (c) => {
  requireSiteOrigin(c);
  const token = getCookie(c, SESSION);
  if (token && /^[0-9a-f]{64}$/.test(token)) await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
  deleteCookie(c, SESSION, { path: '/' });
  return c.body(null, 204);
});
