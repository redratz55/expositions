/**
 * Trusted half of extract.yml: takes the untrusted job's artifacts, validates them, commits
 * declarations.json (or an extraction-failed.json record) as the bot, then tells the desk.
 * It reads artifacts as data and never runs Lean or anything from them.
 *
 *   node checks/dist/extract-commit-cli.js <artifacts-dir> [--no-push]
 *
 * Artifacts: <id>.json (the extractor's output) or <id>.failed.json ({exit, log, upstreamCommit}).
 * Env: DESK_URL, DESK_ADMIN_TOKEN (desk calls are skipped when either is missing).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { canonicalHash, Declarations } from '@exposition/schema';
import { MAX_ATTEMPTS, nextFailure, proofStates, type FailureRecord } from './extract-plan';

const BOT = { name: 'exposition-bot', email: 'exposition-bot@users.noreply.github.com' };
const ID_RE = /^[A-Za-z0-9._-]+$/;

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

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

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { 'no-push': { type: 'boolean', default: false } } });
  const artifacts = positionals[0];
  if (!artifacts) throw new Error('usage: extract-commit-cli <artifacts-dir> [--no-push]');
  const proofsDir = path.join(process.cwd(), 'content', 'proofs');
  const today = new Date().toISOString().slice(0, 10);
  const declared: string[] = [];
  const frozen: { id: string; reason: string }[] = [];

  for (const f of existsSync(artifacts) ? readdirSync(artifacts).sort() : []) {
    const failed = f.endsWith('.failed.json');
    const id = f.slice(0, -(failed ? '.failed.json' : '.json').length);
    if (!f.endsWith('.json') || !ID_RE.test(id) || !existsSync(path.join(proofsDir, id, 'source.json'))) {
      console.warn(`skipping artifact ${f}`);
      continue;
    }
    const dir = path.join(proofsDir, id);
    const raw = JSON.parse(readFileSync(path.join(artifacts, f), 'utf8')) as unknown;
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
    if (!values['no-push']) git('push', '--quiet', 'origin', 'HEAD');
    console.log(msg);
  }

  // Only after the content is on main. Every run resends the declarations of every open proof, so a
  // lost call is retried; the desk treats a repeat as a no-op.
  let failedCalls = 0;
  const calls: [string, unknown][] = [];
  for (const s of proofStates(path.join(process.cwd(), 'content')))
    if (s.hasDeclarations && !s.withdrawn) {
      const d = Declarations.parse(JSON.parse(readFileSync(path.join(proofsDir, s.id, 'declarations.json'), 'utf8')));
      calls.push([`/api/admin/proofs/${s.id}/declarations`, { sha: await canonicalHash(d) }]);
    }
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
