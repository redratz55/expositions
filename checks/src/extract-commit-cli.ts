/**
 * Trusted half of extract.yml: takes the untrusted job's artifacts, validates them, commits
 * declarations.json (or an extraction-failed.json record) as the bot, then tells the desk.
 * It reads artifacts as data and never runs Lean or anything from them.
 *
 *   node checks/dist/extract-commit-cli.js <artifacts-dir> --ids '["id", ...]' [--no-push]
 *
 * Artifacts: <artifacts-dir>/extract-<id>/<id>.json (the extractor's output) or <id>.failed.json
 * ({exit, log, upstreamCommit}), for the planned ids only (see selectArtifacts).
 * Env: DESK_URL, DESK_ADMIN_TOKEN (desk calls are skipped when either is missing).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { canonicalHash, Declarations } from '@expositions/schema';
import { declarationsToSend, MAX_ATTEMPTS, nextFailure, proofStates, selectArtifacts, type FailureRecord } from './extract-plan';

const BOT = { name: 'expositions-bot', email: 'expositions-bot@users.noreply.github.com' };

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

/** The proofs the desk still waits on for declarations; an empty set when no desk is configured. */
async function waitingAtDesk(): Promise<Set<string>> {
  const url = process.env.DESK_URL;
  const token = process.env.DESK_ADMIN_TOKEN;
  if (!url || !token) return new Set();
  const r = await fetch(url.replace(/\/$/, '') + '/api/admin/proofs/waiting', { headers: { authorization: `Bearer ${token}` } });
  if (!r.ok) throw new Error(`/api/admin/proofs/waiting → ${r.status}`);
  const b = (await r.json()) as { ids?: unknown };
  if (!Array.isArray(b.ids)) throw new Error('/api/admin/proofs/waiting: no ids');
  return new Set(b.ids.filter((x): x is string => typeof x === 'string'));
}

async function desk(route: string, body: unknown): Promise<void> {
  const url = process.env.DESK_URL;
  const token = process.env.DESK_ADMIN_TOKEN;
  if (!url || !token) {
    console.warn(`desk: DESK_URL/DESK_ADMIN_TOKEN not set, skipping ${route}`);
    return;
  }
  const r = await fetch(url.replace(/\/$/, '') + route, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`${route} → ${r.status} ${await r.text()}`);
}

/** Push the bot commit onto main; if main moved meanwhile, rebase and try again. */
function pushToMain(tries = 5): void {
  for (let i = 1; ; i++) {
    try {
      git('pull', '--quiet', '--rebase', 'origin', 'main');
      git('push', '--quiet', 'origin', 'HEAD:main');
      return;
    } catch (e) {
      if (i >= tries) throw e;
      console.warn(`push to main failed (attempt ${i}); retrying`);
    }
  }
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { 'no-push': { type: 'boolean', default: false }, ids: { type: 'string', default: '[]' } } });
  const artifacts = positionals[0];
  if (!artifacts) throw new Error('usage: extract-commit-cli <artifacts-dir> --ids <json> [--no-push]');
  const ids = JSON.parse(values.ids!) as unknown;
  if (!Array.isArray(ids) || !ids.every((x) => typeof x === 'string')) throw new Error('--ids must be a JSON array of strings');
  const proofsDir = path.join(process.cwd(), 'content', 'proofs');
  const today = new Date().toISOString().slice(0, 10);
  const declared: string[] = [];
  const frozen: { id: string; reason: string }[] = [];

  for (const { id, file, failed } of selectArtifacts(artifacts, ids, proofsDir)) {
    const dir = path.join(proofsDir, id);
    const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    if (!failed) {
      const d = Declarations.safeParse(raw);
      if (d.success && d.data.proofId === id) {
        writeFileSync(path.join(dir, 'declarations.json'), JSON.stringify(d.data, null, 2) + '\n');
        rmSync(path.join(dir, 'extraction-failed.json'), { force: true });
        declared.push(id);
        continue;
      }
      console.warn(`${id}: extractor output is not a valid declarations graph for ${id}; recording a failure`);
    }
    const a = (failed ? raw : {}) as { exit?: unknown; log?: unknown; upstreamCommit?: unknown };
    const prevFile = path.join(dir, 'extraction-failed.json');
    const prev = existsSync(prevFile) ? (JSON.parse(readFileSync(prevFile, 'utf8')) as FailureRecord) : null;
    const rec = nextFailure(
      prev,
      typeof a.exit === 'number' ? a.exit : 1,
      typeof a.log === 'string' ? a.log : 'invalid extractor output',
      typeof a.upstreamCommit === 'string' && /^[0-9a-f]{7,40}$/.test(a.upstreamCommit) ? a.upstreamCommit : 'unknown',
      today,
    );
    writeFileSync(prevFile, JSON.stringify(rec, null, 2) + '\n');
    if (rec.attempts >= MAX_ATTEMPTS) frozen.push({ id, reason: `extraction failed ${rec.attempts} times (last exit ${rec.lastExit})` });
  }

  if (git('status', '--porcelain', '--', 'content/proofs').trim()) {
    git('add', '--', 'content/proofs');
    const msg = `extract: ${declared.length} declared, ${frozen.length} frozen`;
    git('-c', `user.name=${BOT.name}`, '-c', `user.email=${BOT.email}`, 'commit', '--quiet', '-m', msg);
    if (!values['no-push']) pushToMain();
    console.log(msg);
  }

  // Only after the content is on main. The desk says which proofs still wait for declarations, and only those
  // are sent: normally this run's, plus any whose call was lost before (a repeat is a no-op at the desk).
  // If the desk can't be asked, nothing is sent; the next run asks again.
  let failedCalls = 0;
  const calls: [string, unknown][] = [];
  const waiting = await waitingAtDesk().catch((e) => {
    failedCalls++;
    console.error(`desk: could not list waiting proofs: ${(e as Error).message}`);
    return null;
  });
  if (waiting)
    for (const id of declarationsToSend(proofStates(path.join(process.cwd(), 'content')), waiting)) {
      const d = Declarations.parse(JSON.parse(readFileSync(path.join(proofsDir, id, 'declarations.json'), 'utf8')));
      calls.push([`/api/admin/proofs/${id}/declarations`, { sha: await canonicalHash(d) }]);
    }
  console.log(`desk: ${calls.length} call(s) to send`);
  for (const f of frozen) calls.push([`/api/admin/proofs/${f.id}/freeze`, { reason: f.reason }]);
  for (const [route, body] of calls)
    try {
      await desk(route, body);
    } catch (e) {
      failedCalls++;
      console.error(`desk: ${(e as Error).message}`);
    }
  if (failedCalls) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
