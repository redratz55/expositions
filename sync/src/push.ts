import { execFileSync } from 'node:child_process';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'inherit'] });

/**
 * Push HEAD to origin/<branch>. A large sync can take many minutes, and main may move meanwhile (a merged
 * explanation, a deploy); then fetch, replay the sync's commit on top, and try again. The sync only adds
 * or edits files under content/proofs/<id>/ for proofs it ingests or withdraws, so the replay does not conflict
 * with agents' drafts or structures; if it ever does, the rebase fails and the run fails loudly.
 */
export function pushRebasing(repo: string, branch: string, attempts = 3): void {
  for (let i = 1; ; i++) {
    try {
      git(repo, 'push', '--quiet', 'origin', `HEAD:${branch}`);
      return;
    } catch (e) {
      if (i >= attempts) throw e;
      console.warn(`sync: push rejected (attempt ${i}); rebasing onto origin/${branch} and retrying`);
      git(repo, 'fetch', '--quiet', 'origin', branch);
      git(repo, '-c', 'user.name=expositions-bot', '-c', 'user.email=expositions-bot@users.noreply.github.com', 'rebase', '--quiet', 'FETCH_HEAD');
    }
  }
}
