import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
/** Which proofs extract.yml extracts next, and how a failed attempt is recorded in git. */

export const MAX_ATTEMPTS = 3;
export const MAX_LOG = 4000;

export type FailureRecord = {
  attempts: number;
  lastExit: number;
  /** The end of the extractor's log, at most MAX_LOG characters. */
  lastLog: string;
  upstreamCommit: string;
  /** YYYY-MM-DD of the last attempt. */
  date: string;
};

export type ProofState = {
  id: string;
  hasSource: boolean;
  withdrawn: boolean;
  hasDeclarations: boolean;
  failure: FailureRecord | null;
};

/** Proofs to extract now: ingested, not withdrawn, no declarations, and under 3 failures, retried at most once a day. */
export function pickProofs(proofs: ProofState[], today: string, max: number): string[] {
  return proofs
    .filter((p) => p.hasSource && !p.withdrawn && !p.hasDeclarations)
    .filter((p) => !p.failure || (p.failure.attempts < MAX_ATTEMPTS && p.failure.date < today))
    .map((p) => p.id)
    .sort()
    .slice(0, max);
}

export function nextFailure(prev: FailureRecord | null, exit: number, log: string, upstreamCommit: string, today: string): FailureRecord {
  return { attempts: (prev?.attempts ?? 0) + 1, lastExit: exit, lastLog: log.slice(-MAX_LOG), upstreamCommit, date: today };
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

/** The extraction state of every proof under <contentDir>/proofs (reads files only). */
export function proofStates(contentDir: string): ProofState[] {
  const dir = path.join(contentDir, 'proofs');
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^[A-Za-z0-9._-]+$/.test(d.name))
    .map((d) => {
      const p = path.join(dir, d.name);
      const source = readJson<{ withdrawn?: unknown }>(path.join(p, 'source.json'));
      return {
        id: d.name,
        hasSource: source !== null,
        withdrawn: !!source?.withdrawn,
        hasDeclarations: existsSync(path.join(p, 'declarations.json')),
        failure: readJson<FailureRecord>(path.join(p, 'extraction-failed.json')),
      };
    });
}

