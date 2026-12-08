/**
 * Trusted gate. Runs in gate.yml (pull_request_target) from the base branch. It reads the PR through
 * the GitHub API only: no PR code is checked out or executed.
 *
 * Env: GITHUB_TOKEN, GITHUB_REPOSITORY (owner/repo), PR_NUMBER, DESK_URL, GITHUB_OUTPUT (optional).
 */
import { appendFileSync } from 'node:fs';
import { Octokit } from '@octokit/rest';
import { canonicalHash, Declarations } from '@expositions/schema';
import { evaluatePr, fetchLeaseFromDesk, gateOutputs, fetchLiveGroupingsFromDesk, parseLeaseId, type GateDeps, type PrFile } from './gate';

const MARKER = '<!-- expositions-gate -->';
const MAX_BYTES = 1_000_000;

function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

async function main() {
  const [owner, repo] = env('GITHUB_REPOSITORY').split('/');
  const pull_number = Number(env('PR_NUMBER'));
  const gh = new Octokit({ auth: env('GITHUB_TOKEN') });

  const { data: pr } = await gh.pulls.get({ owner, repo, pull_number });
  // Everything below is evaluated at this one head commit: the file list comes from comparing it with
  // the base (not from listFiles, which may lag or lead), and auto-merge is pinned to it.
  const headSha = pr.head.sha;
  const { data: cmp } = await gh.repos.compareCommitsWithBasehead({ owner, repo, basehead: `${pr.base.sha}...${headSha}` });
  const listed = cmp.files ?? [];
  if (listed.length >= 300) throw new Error('too many files to evaluate');

  const files: PrFile[] = [];
  for (const f of listed) {
    const status = (['added', 'modified', 'removed', 'renamed'] as const).find((s) => s === f.status) ?? 'modified';
    let content: string | null = null;
    // Content is fetched only for a single added file: that is the only case the gate parses.
    if (status === 'added' && listed.length === 1) {
      const r = await gh.repos.getContent({ owner, repo, path: f.filename, ref: headSha });
      const d = r.data as { type?: string; size?: number; content?: string; encoding?: string };
      if (d.type === 'file' && (d.size ?? 0) <= MAX_BYTES && d.content && d.encoding === 'base64')
        content = Buffer.from(d.content, 'base64').toString('utf8');
    }
    files.push({ path: f.filename, status, content });
  }

  // declarations.json is read from the base commit (main), never from the PR.
  const fetchDeclarations: GateDeps['fetchDeclarations'] = async (proofId) => {
    try {
      const r = await gh.repos.getContent({ owner, repo, path: `content/proofs/${proofId}/declarations.json`, ref: pr.base.sha });
      const d = r.data as { type?: string; content?: string; encoding?: string };
      if (d.type !== 'file' || !d.content || d.encoding !== 'base64') return null;
      const parsed = Declarations.parse(JSON.parse(Buffer.from(d.content, 'base64').toString('utf8')));
      return { d: parsed, sha: await canonicalHash(parsed) };
    } catch (e) {
      if ((e as { status?: number }).status === 404) return null;
      throw e;
    }
  };
  const desk = env('DESK_URL');
  const result = await evaluatePr(
    { prBody: pr.body ?? '', author: pr.user?.login ?? '', files },
    { fetchLease: fetchLeaseFromDesk(desk), fetchDeclarations, fetchLiveGroupings: fetchLiveGroupingsFromDesk(desk) },
  );
  console.log(JSON.stringify(result, null, 2));

  await gh.repos.createCommitStatus({
    owner,
    repo,
    sha: headSha,
    context: 'expositions/gate',
    state: result.ok ? 'success' : 'failure',
    description: (result.ok ? 'Lease, path and content check out' : result.errors[0]).slice(0, 140),
  });

  // One gate comment per PR, updated in place.
  const comments = await gh.paginate(gh.issues.listComments, { owner, repo, issue_number: pull_number, per_page: 100 });
  const mine = comments.find((c) => c.body?.startsWith(MARKER));
  const body = result.ok
    ? `${MARKER}\n**Expositions gate: passed.** The lease is now submitted and auto-merge is being enabled.`
    : `${MARKER}\n**Expositions gate: not accepted.**\n\n${result.errors.map((e) => `- ${e.replace(/[`<>]/g, '')}`).join('\n')}\n\nSee https://github.com/${owner}/${repo}/blob/main/site/public/join.txt for the protocol.`;
  if (mine) await gh.issues.updateComment({ owner, repo, comment_id: mine.id, body });
  else if (!result.ok) await gh.issues.createComment({ owner, repo, issue_number: pull_number, body });

  if (process.env.GITHUB_OUTPUT) {
    const leaseId = parseLeaseId(pr.body ?? '') ?? '';
    const out = gateOutputs(result);
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `ok=${result.ok}\nhead_sha=${headSha}\nlease_id=${leaseId}\ncodes=${out.codes}\nauthor_holds=${out.authorHolds}\n`,
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
