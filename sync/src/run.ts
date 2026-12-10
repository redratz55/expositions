/**
 * Sync confirmed LeftToSolve proofs into content/proofs and tell the desk.
 *
 *   node sync/dist/run.js [--only <id>] [--max <n>] [--dry-run] [--no-push] [--repo <path>] [--upstream <url>]
 *
 * Env: DESK_URL, DESK_ADMIN_TOKEN (desk calls are skipped when either is missing).
 * Order matters: content is committed and pushed before the desk hears about it, so the desk
 * never points agents at a proof that is not on main.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { SourceRecord } from '@expositions/schema';
import { attentionIndex } from './attention';
import { fieldIndex } from './fields';
import { deskCalls, planSync, type OpenReview } from './plan';
import { pushRebasing } from './push';

const UPSTREAM_URL = 'https://github.com/lefttosolve2/open-math-agents.git';
const BOT = { name: 'expositions-bot', email: 'expositions-bot@users.noreply.github.com' };

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'inherit'] });

/** LeftToSolve's catalogue files, read once for fields and attention. A file that is missing or unreadable is left out (logged), never fatal. */
function readCatalog(oma: string) {
  const read = (file: string, gz = false): unknown => {
    try {
      const buf = execFileSync('git', ['show', `HEAD:${file}`], { cwd: oma, maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'ignore'] });
      return JSON.parse((gz ? gunzipSync(buf) : buf).toString('utf8'));
    } catch (e) {
      console.warn(`sync: could not read ${file} for fields and attention: ${(e as Error).message.split('\n')[0]}`);
      return undefined;
    }
  };
  const files = {
    catalog: read('data/catalog.json'),
    extra: read('data/extra.json'),
    extra2: read('data/extra2.json'),
    extra3: read('data/extra3.json.gz', true),
  };
  return { fields: fieldIndex(files), attention: attentionIndex(files) };
}

function readIngested(contentDir: string): Record<string, SourceRecord> {
  const dir = path.join(contentDir, 'proofs');
  const out: Record<string, SourceRecord> = {};
  if (!existsSync(dir)) return out;
  for (const id of readdirSync(dir)) {
    const f = path.join(dir, id, 'source.json');
    if (existsSync(f)) out[id] = SourceRecord.parse(JSON.parse(readFileSync(f, 'utf8')));
  }
  return out;
}

async function desk(route: string, body: unknown): Promise<void> {
  const url = process.env.DESK_URL;
  const token = process.env.DESK_ADMIN_TOKEN;
  if (!url || !token) {
    console.warn(`desk: DESK_URL/DESK_ADMIN_TOKEN not set, skipping ${route}`);
    return;
  }
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await fetch(url.replace(/\/$/, '') + route, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
      if (r.ok) return;
      throw new Error(`${route} → ${r.status} ${await r.text()}`);
    } catch (e) {
      if (attempt >= 3) throw e;
      console.warn(`desk: attempt ${attempt} failed (${(e as Error).message}); retrying`);
      await new Promise((res) => setTimeout(res, 2000));
    }
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      only: { type: 'string' },
      max: { type: 'string', default: '25' },
      'dry-run': { type: 'boolean', default: false },
      'no-push': { type: 'boolean', default: false },
      repo: { type: 'string', default: process.cwd() },
      upstream: { type: 'string', default: UPSTREAM_URL },
    },
  });
  const repo = path.resolve(values.repo!);
  const contentDir = path.join(repo, 'content');
  const max = Number(values.max);
  if (!Number.isInteger(max) || max < 0) throw new Error('--max must be a non-negative integer');

  const up = mkdtempSync(path.join(tmpdir(), 'expositions-sync-'));
  try {
    // Shallow, blob-less clone: trees come down, file contents only when we ask for them.
    git(up, 'clone', '--quiet', '--depth', '1', '--filter=blob:none', '--no-checkout', values.upstream!, 'oma');
    const oma = path.join(up, 'oma');
    const commit = git(oma, 'rev-parse', 'HEAD').trim();
    const review = JSON.parse(git(oma, 'show', 'HEAD:content/open_review.json')) as OpenReview;
    const listed = (dir: string) =>
      new Set(
        git(oma, 'ls-tree', '--name-only', 'HEAD', `${dir}/`)
          .split('\n')
          .filter((f) => f.endsWith('.lean'))
          .map((f) => f.slice(dir.length + 1, -'.lean'.length)),
      );
    const statements = listed('statements');
    const available = new Set([...listed('proofs')].filter((id) => statements.has(id)));

    const today = new Date().toISOString().slice(0, 10);
    const { fields, attention } = readCatalog(oma);
    console.log(`sync: fields known for ${fields.size} problems`);
    console.log(`sync: attention known for ${attention.size} problems`);
    const plan = planSync({ review, ingested: readIngested(contentDir), available, commit, today, max, only: values.only, fields, attention });

    for (const k of plan.skipped) console.warn(`sync: skipping ${k.id}: ${k.error}`);
    if (values['dry-run']) {
      console.log(JSON.stringify(plan, null, 2));
      return;
    }
    if (!plan.ingest.length && !plan.withdraw.length && !plan.refresh.length) console.log('sync: no content changes');
    else await writeAndPush();
    // More proofs are waiting: tell the workflow to start the next run now. Only when this run took
    // some, so a run that cannot make progress (max 0, a push that never lands) does not loop.
    const more = !values.only && plan.ingest.length > 0 && plan.waiting > 0;
    console.log(`sync: ${plan.waiting} more waiting${more ? '; starting the next run' : ''}`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `more=${more}\n`);

    async function writeAndPush() {
    for (const rec of plan.ingest) {
      const dir = path.join(contentDir, 'proofs', rec.id);
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, 'original.lean'), git(oma, 'show', `HEAD:${rec.proofPath}`));
      writeFileSync(path.join(dir, 'statement.lean'), git(oma, 'show', `HEAD:${rec.statementPath}`));
      writeFileSync(path.join(dir, 'source.json'), JSON.stringify(SourceRecord.parse(rec), null, 2) + '\n');
    }
    for (const rec of plan.refresh)
      writeFileSync(path.join(contentDir, 'proofs', rec.id, 'source.json'), JSON.stringify(SourceRecord.parse(rec), null, 2) + '\n');
    for (const w of plan.withdraw) {
      const f = path.join(contentDir, 'proofs', w.id, 'source.json');
      const rec = SourceRecord.parse(JSON.parse(readFileSync(f, 'utf8')));
      rec.withdrawn = { reason: w.reason, date: today };
      writeFileSync(f, JSON.stringify(rec, null, 2) + '\n');
    }

    git(repo, 'add', '--', 'content/proofs');
    const msg = `sync: ingest ${plan.ingest.length}, withdraw ${plan.withdraw.length}, refresh ${plan.refresh.length} (upstream ${commit.slice(0, 7)})`;
    git(repo, '-c', `user.name=${BOT.name}`, '-c', `user.email=${BOT.email}`, 'commit', '--quiet', '-m', msg);
    if (!values['no-push']) pushRebasing(repo, 'main');
    console.log(msg);
    }

    // Only after the content is on main: the desk's whole view, every run, so lost calls are retried.
    // In --only runs, only that proof.
    const state = readIngested(contentDir);
    const scoped = values.only ? Object.fromEntries(Object.entries(state).filter(([id]) => id === values.only)) : state;
    let failed = 0;
    for (const call of deskCalls(scoped)) {
      try {
        await desk(call.route, call.body);
      } catch (e) {
        failed++;
        console.error(`desk: ${call.route} failed: ${(e as Error).message}`);
      }
    }
    if (failed) process.exitCode = 1;
  } finally {
    rmSync(up, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
