import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
/** Which proofs extract.yml extracts next, and how a failed attempt is recorded in git. */

export const MAX_ATTEMPTS = 3;
export const MAX_LOG = 4000;
/** Proofs per extract run. Each runs as its own job; GitHub's free plan runs 20 jobs at once, and the gate and site need some. */
export const BATCH = 10;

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

/** This run's batch, and whether proofs are still waiting after it (extract.yml then starts the next run). */
export function planBatch(proofs: ProofState[], today: string, max: number = BATCH): { ids: string[]; more: boolean } {
  const all = pickProofs(proofs, today, Infinity);
  return { ids: all.slice(0, max), more: all.length > max };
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


export type SelectedArtifact = { id: string; file: string; failed: boolean };

/**
 * The commit job's intake. Each planned proof's output is taken only from its own artifact
 * (`<dir>/extract-<id>/`), only under its own name, and never when the proof already has
 * declarations: one proof's Lean run cannot write another proof's result.
 */
export function selectArtifacts(dir: string, ids: string[], proofsDir: string): SelectedArtifact[] {
  const out: SelectedArtifact[] = [];
  for (const id of [...new Set(ids)].sort()) {
    if (!/^[A-Za-z0-9._-]+$/.test(id) || id.startsWith('.')) continue;
    const pdir = path.join(proofsDir, id);
    if (!existsSync(path.join(pdir, 'source.json')) || existsSync(path.join(pdir, 'declarations.json'))) continue;
    const failed = path.join(dir, `extract-${id}`, `${id}.failed.json`);
    const ok = path.join(dir, `extract-${id}`, `${id}.json`);
    if (existsSync(failed)) out.push({ id, file: failed, failed: true });
    else if (existsSync(ok)) out.push({ id, file: ok, failed: false });
  }
  return out;
}

/**
 * Proofs whose declarations the desk should hear about: committed here, not withdrawn, and still waiting at the desk.
 * Asking the desk first keeps a run to a few requests, while a lost call is still retried on the next run.
 */
export function declarationsToSend(states: ProofState[], waiting: Set<string>): string[] {
  return states.filter((s) => s.hasDeclarations && !s.withdrawn && waiting.has(s.id)).map((s) => s.id);
}
