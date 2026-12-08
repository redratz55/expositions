/**
 * Sign in with GitHub for voters (docs/superpowers/specs/2026-12-06-pairwise-voting-design.md).
 * An OAuth App with no scopes: only the public login is read, and GitHub's token is dropped at once.
 * Sessions are random tokens in an HttpOnly cookie, stored only as their SHA-256.
 */
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { MIN_ACCOUNT_AGE_DAYS } from '@expositions/schema';
import { DeskError } from './types';

export interface AuthEnv {
  DB: D1Database;
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  /** The site's origin, e.g. https://expositions.dev. Votes and sign-out are accepted only from it. */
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

/** A signed-in voter: the GitHub account id, its current login, and every login seen for it. */
export type Voter = { id: number; login: string; logins: Set<string> };

export async function sessionUser<E extends AuthEnv>(c: Context<{ Bindings: E }>): Promise<Voter | null> {
  const token = getCookie(c, SESSION);
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const rows = await c.env.DB.prepare(
    `SELECT u.github_id, u.login, l.login AS seen FROM sessions s JOIN users u ON u.github_id = s.github_id
       JOIN user_logins l ON l.github_id = u.github_id
      WHERE s.token_hash = ? AND s.expires_at > ?`,
  )
    .bind(await sha256(token), Date.now())
    .all<{ github_id: number; login: string; seen: string }>();
  const r = rows.results;
  return r.length ? { id: r[0].github_id, login: r[0].login, logins: new Set(r.map((x) => x.seen)) } : null;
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
  // Any failure (cancelled on GitHub, expired or mismatched state, GitHub down) goes back to the site.
  const failed = () => {
    const back = new URL(safeReturn(ret) && state === c.req.query('state') ? ret! : '/', c.env.SITE_ORIGIN);
    back.searchParams.set('signin', 'failed');
    return c.redirect(back.href, 302);
  };
  const code = c.req.query('code');
  if (!state || !code || c.req.query('state') !== state || !safeReturn(ret)) return failed();

  let gh: { login?: string; id?: number; created_at?: string };
  try {
    const tok = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ client_id: c.env.GITHUB_CLIENT_ID, client_secret: c.env.GITHUB_CLIENT_SECRET, code }),
    });
    const { access_token } = (tok.ok ? await tok.json() : {}) as { access_token?: string };
    if (!access_token) return failed();
    const ures = await fetch('https://api.github.com/user', {
      headers: { authorization: `Bearer ${access_token}`, accept: 'application/vnd.github+json', 'user-agent': 'expositions-desk' },
    });
    if (!ures.ok) return failed();
    gh = (await ures.json()) as typeof gh;
  } catch {
    return failed();
  }
  if (!gh.login || typeof gh.id !== 'number' || !gh.created_at || !Number.isFinite(Date.parse(gh.created_at))) return failed();

  const back = new URL(ret!, c.env.SITE_ORIGIN);
  if (Date.now() - Date.parse(gh.created_at) < MIN_ACCOUNT_AGE_DAYS * DAY_MS) {
    back.searchParams.set('signin', 'too_new');
    return c.redirect(back.href, 302);
  }
  const login = gh.login.toLowerCase();
  const token = randomHex(32);
  const now = Date.now();
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO users (github_id, login, first_seen) VALUES (?, ?, ?) ON CONFLICT (github_id) DO UPDATE SET login = excluded.login')
      .bind(gh.id, login, now),
    c.env.DB.prepare('INSERT OR IGNORE INTO user_logins (login, github_id) VALUES (?, ?)').bind(login, gh.id),
    c.env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
    c.env.DB.prepare('INSERT INTO sessions (token_hash, github_id, expires_at) VALUES (?, ?, ?)').bind(await sha256(token), gh.id, now + SESSION_MS),
  ]);
  setCookie(c, SESSION, token, { httpOnly: true, secure: true, sameSite: 'Lax', path: '/', maxAge: SESSION_MS / 1000 });
  return c.redirect(back.href, 302);
});

auth.get('/me', async (c) => {
  const voter = await sessionUser(c);
  return voter ? c.json({ user: voter.login }) : c.json({ error: 'unauthorized' }, 401);
});

auth.post('/logout', async (c) => {
  requireSiteOrigin(c);
  const token = getCookie(c, SESSION);
  if (token && /^[0-9a-f]{64}$/.test(token)) await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
  deleteCookie(c, SESSION, { path: '/' });
  return c.body(null, 204);
});
