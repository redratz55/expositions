/**
 * Report merged agent PRs to the desk. Runs in on-merge.yml, reading files from the checked-out main
 * (already merged, so already accepted by the gate).
 *
 *   node checks/dist/merged-cli.js          report the PR merged by GITHUB_SHA (push to main)
 *   node checks/dist/merged-cli.js --scan   re-report PRs merged in the last 3 days (lost events);
 *                                           the desk ignores ones it has seen
 *
 * Env: GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_SHA (push mode), DESK_URL, DESK_ADMIN_TOKEN.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Octokit } from '@octokit/rest';
import { Declarations } from '@expositions/schema';
import { fetchLeaseFromDesk, parseLeaseId } from './gate';
import { buildMergedEvent } from './merged';

const BOT = 'expositions-bot';
const SCAN_DAYS = 3;

function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

async function post(url: string, token: string, body: unknown) {
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
      if (r.ok) return;
      const text = await r.text();
      // 4xx is a verdict, not an outage: retrying will not change it.
      if (r.status < 500) throw Object.assign(new Error(`${r.status} ${text}`), { final: true });
      throw new Error(`${r.status} ${text}`);
    } catch (e) {
      if ((e as { final?: boolean }).final || attempt >= 3) throw e;
      console.warn(`desk: attempt ${attempt} failed (${(e as Error).message}); retrying`);
      await new Promise((res) => setTimeout(res, 2000));
    }
  }
}

type Ctx = { gh: Octokit; owner: string; repo: string; root: string; desk: string; token: string };

async function report(ctx: Ctx, pr: { number: number; body?: string | null; user?: { login: string } | null; merged_at?: string | null }) {
  const { gh, owner, repo, root } = ctx;
  const leaseId = parseLeaseId(pr.body ?? '');
  if (!leaseId) {
    console.log(`PR #${pr.number} declares no lease; nothing to report`);
    return;
  }
  const lease = await fetchLeaseFromDesk(ctx.desk)(leaseId);
  const listed = await gh.paginate(gh.pulls.listFiles, { owner, repo, pull_number: pr.number, per_page: 100 });
  const files = listed
    .filter((f) => f.status === 'added' && existsSync(path.join(root, f.filename)))
    .map((f) => ({ path: f.filename, content: readFileSync(path.join(root, f.filename), 'utf8') }));
  const declFile = lease ? path.join(root, 'content', 'proofs', lease.proofId, 'declarations.json') : null;
  const declarations = declFile && existsSync(declFile) ? Declarations.parse(JSON.parse(readFileSync(declFile, 'utf8'))) : null;
  const mergedAt = pr.merged_at ? Math.floor(Date.parse(pr.merged_at) / 1000) : Math.floor(Date.now() / 1000);

  const ev = await buildMergedEvent({ prNumber: pr.number, author: pr.user?.login ?? '', prBody: pr.body ?? '', mergedAt, files, lease, declarations });
  if (!ev) {
    console.log(`PR #${pr.number}: merged content does not match lease ${leaseId}; not reported`);
    return;
  }
  console.log(JSON.stringify(ev));
  await post(`${ctx.desk}/api/admin/events/merged`, ctx.token, ev);
}

async function main() {
  const [owner, repo] = env('GITHUB_REPOSITORY').split('/');
  const gh = new Octokit({ auth: env('GITHUB_TOKEN') });
  const ctx: Ctx = { gh, owner, repo, root: process.cwd(), desk: env('DESK_URL').replace(/\/$/, ''), token: env('DESK_ADMIN_TOKEN') };

  if (process.argv.includes('--scan')) {
    const since = Date.now() - SCAN_DAYS * 24 * 3600_000;
    const prs = await gh.paginate(gh.pulls.list, { owner, repo, state: 'closed', base: 'main', sort: 'updated', direction: 'desc', per_page: 100 }, (r, done) => {
      if (r.data.some((p) => Date.parse(p.updated_at) < since)) done();
      return r.data;
    });
    let failed = 0;
    for (const pr of prs.filter((p) => p.merged_at && Date.parse(p.merged_at) >= since)) {
      try {
        await report(ctx, pr);
      } catch (e) {
        failed++;
        console.error(`PR #${pr.number}: ${(e as Error).message}`);
      }
    }
    if (failed) process.exitCode = 1;
    return;
  }

  const sha = env('GITHUB_SHA');
  const { data: commit } = await gh.repos.getCommit({ owner, repo, ref: sha });
  if (commit.commit.author?.name === BOT || commit.author?.login === BOT) {
    console.log('commit by expositions-bot; nothing to report');
    return;
  }
  const { data: prs } = await gh.repos.listPullRequestsAssociatedWithCommit({ owner, repo, commit_sha: sha });
  const pr = prs.find((p) => p.merged_at && p.base.ref === 'main');
  if (!pr) {
    console.log('no merged PR for this commit; nothing to report');
    return;
  }
  await report(ctx, pr);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
