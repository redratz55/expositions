import path from 'node:path';
import { loadProofs, mergedAtFromGit, type ProofView } from './content';

/** CONTENT_DIR is resolved from the site directory; default is the repo's content/. */
export const CONTENT_DIR = path.resolve(process.cwd(), process.env.CONTENT_DIR ?? '../content');

let cache: Promise<ProofView[]> | null = null;
export function proofs(): Promise<ProofView[]> {
  return (cache ??= loadProofs(CONTENT_DIR, mergedAtFromGit(path.dirname(CONTENT_DIR))));
}

export const DESK_URL = (import.meta.env.PUBLIC_DESK_URL ?? '').replace(/\/$/, '');

export const isHttpUrl = (s: string) => /^https?:\/\/[^\s]+$/.test(s);
