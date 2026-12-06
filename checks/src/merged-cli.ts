/**
 * Report a merge on main to the desk. Runs in on-merge.yml on push to main, reading files from the
 * checked-out main (already merged, so already accepted by the gate).
 *
 * Env: GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_SHA, DESK_URL, DESK_ADMIN_TOKEN.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Octokit } from '@octokit/rest';
import { Graph } from '@exposition/schema';
import { buildMergedEvent } from './merged';

const BOT = 'exposition-bot';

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
      throw new Error(`${r.status} ${await r.text()}`);
    } catch (e) {
      if (attempt >= 3) throw e;
      console.warn(`desk: attempt ${attempt} failed (${(e as Error).message}); retrying`);
      await new Promise((res) => setTimeout(res, 2000));
    }
  }
}

async function main() {
  const [owner, repo] = env('GITHUB_REPOSITORY').split('/');
  const sha = env('GITHUB_SHA');
  const gh = new Octokit({ auth: env('GITHUB_TOKEN') });

  const { data: commit } = await gh.repos.getCommit({ owner, repo, ref: sha });
  if (commit.commit.author?.name === BOT || commit.author?.login === BOT) {
    console.log('commit by exposition-bot; nothing to report');
    return;
  }
  const { data: prs } = await gh.repos.listPullRequestsAssociatedWithCommit({ owner, repo, commit_sha: sha });
  const pr = prs.find((p) => p.merged_at && p.base.ref === 'main');
  if (!pr) {
    console.log('no merged PR for this commit; nothing to report');
    return;
  }

  const listed = await gh.paginate(gh.pulls.listFiles, { owner, repo, pull_number: pr.number, per_page: 100 });
  const root = process.cwd();
  const files = listed
    .filter((f) => f.status === 'added' && existsSync(path.join(root, f.filename)))
    .map((f) => ({ path: f.filename, content: readFileSync(path.join(root, f.filename), 'utf8') }));

  const proofId = files[0]?.path.match(/^content\/proofs\/([^/]+)\//)?.[1];
  const graphFile = proofId ? path.join(root, 'content', 'proofs', proofId, 'graph.json') : null;
  const mainGraph = graphFile && existsSync(graphFile) ? Graph.parse(JSON.parse(readFileSync(graphFile, 'utf8'))) : null;

  const ev = await buildMergedEvent({ prNumber: pr.number, author: pr.user?.login ?? '', prBody: pr.body ?? '', files, mainGraph });
  if (!ev) {
    console.log(`PR #${pr.number} declares no lease; nothing to report`);
    return;
  }
  console.log(JSON.stringify(ev));
  await post(`${env('DESK_URL').replace(/\/$/, '')}/api/admin/events/merged`, env('DESK_ADMIN_TOKEN'), ev);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
