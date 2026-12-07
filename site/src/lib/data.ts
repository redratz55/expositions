import path from 'node:path';
import { loadProofs, mergedAtFromGit, type Leaders, type ProofView } from './content';

/** CONTENT_DIR is resolved from the site directory; default is the repo's content/. */
export const CONTENT_DIR = path.resolve(process.cwd(), process.env.CONTENT_DIR ?? '../content');

export const DESK_URL = (import.meta.env.PUBLIC_DESK_URL ?? '').replace(/\/$/, '');

/** The rated leader of each pool, read from the desk at build time; without the desk, none (earliest leads). */
async function fetchLeaders(): Promise<Leaders> {
  if (!DESK_URL) return {};
  try {
    const r = await fetch(`${DESK_URL}/api/votes/leaders`, { signal: AbortSignal.timeout(15_000) });
    const l = r.ok ? ((await r.json()) as { leaders?: unknown }).leaders : null;
    if (l && typeof l === 'object') return Object.fromEntries(Object.entries(l).filter(([, v]) => typeof v === 'string')) as Leaders;
  } catch (e) {
    console.warn(`votes: could not read leaders from the desk (${(e as Error).message}); the earliest versions lead`);
  }
  return {};
}

let cache: Promise<ProofView[]> | null = null;
export function proofs(): Promise<ProofView[]> {
  return (cache ??= fetchLeaders().then((leaders) => loadProofs(CONTENT_DIR, mergedAtFromGit(path.dirname(CONTENT_DIR)), leaders)));
}

export const isHttpUrl = (s: string) => /^https?:\/\/[^\s]+$/.test(s);
