import {
  allowedPath, byCodePoint, groupingHash, parseDraft, Structure, validateStructure,
  type Declarations, type Level, type ProofStatus, type TaskType,
} from '@exposition/schema';

export type LeaseInfo = {
  id: string;
  taskType: TaskType;
  proofId: string;
  nodeKey: string | null;
  level: Level | null;
  githubUser: string;
  status: 'active' | 'expired' | 'submitted' | 'completed' | 'released' | 'settled';
  taskStatus: 'open' | 'done' | 'cancelled';
  proofStatus: ProofStatus | null;
  /** For a draft lease: the declarations of its node. */
  decls: string[] | null;
};

export type PrFile = { path: string; status: 'added' | 'modified' | 'removed' | 'renamed'; content: string | null };
export type GateResult = { ok: boolean; errors: string[] };

export type GateDeps = {
  fetchLease: (id: string) => Promise<LeaseInfo | null>;
  /** declarations.json on the base branch, with its canonical hash. */
  fetchDeclarations: (proofId: string) => Promise<{ d: Declarations; sha: string } | null>;
  fetchLiveGroupings: (proofId: string) => Promise<{ github_user: string; grouping_hash: string }[]>;
};

const LEASE_LINE = /^lease:\s*(L[a-z2-7]{12})\s*$/m;

export function parseLeaseId(body: string): string | null {
  return LEASE_LINE.exec(body ?? '')?.[1] ?? null;
}

export function fetchLeaseFromDesk(deskUrl: string): (id: string) => Promise<LeaseInfo | null> {
  const base = deskUrl.replace(/\/$/, '');
  return async (id) => {
    const r = await fetch(`${base}/api/desk/lease/${encodeURIComponent(id)}`);
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`desk lease lookup failed: ${r.status}`);
    const j = (await r.json()) as Record<string, unknown>;
    return {
      id: j.id as string,
      taskType: j.task_type as TaskType,
      proofId: j.proof_id as string,
      nodeKey: (j.node_key as string | null) ?? null,
      level: (j.level as Level | null) ?? null,
      githubUser: j.github_user as string,
      status: j.status as LeaseInfo['status'],
      taskStatus: j.task_status as LeaseInfo['taskStatus'],
      proofStatus: (j.proof_status as ProofStatus | null) ?? null,
      decls: (j.decls as string[] | null) ?? null,
    };
  };
}

export function fetchLiveGroupingsFromDesk(deskUrl: string): GateDeps['fetchLiveGroupings'] {
  const base = deskUrl.replace(/\/$/, '');
  return async (proofId) => {
    const r = await fetch(`${base}/api/desk/proofs/${encodeURIComponent(proofId)}/structures`);
    if (!r.ok) throw new Error(`desk structures lookup failed: ${r.status}`);
    return ((await r.json()) as { live: { github_user: string; grouping_hash: string }[] }).live;
  };
}

async function checkStructure(lease: LeaseInfo, file: PrFile, deps: GateDeps): Promise<string[]> {
  let json: unknown;
  try {
    json = JSON.parse(file.content!);
  } catch (e) {
    return [`${file.path}: not valid JSON (${(e as Error).message})`];
  }
  const decl = await deps.fetchDeclarations(lease.proofId);
  if (!decl) return [`proof ${lease.proofId} has no declarations.json on main`];
  const errors = validateStructure(decl.d, decl.sha, json, lease.proofId);
  if (errors.length) return errors;
  // Another handle's live grouping may not be repeated; your own may be resubmitted with better text.
  const mine = await groupingHash(Structure.parse(json));
  const dup = (await deps.fetchLiveGroupings(lease.proofId)).find(
    (g) => g.grouping_hash === mine && g.github_user.toLowerCase() !== lease.githubUser.toLowerCase(),
  );
  return dup ? [`this grouping duplicates ${dup.github_user}'s live structure`] : [];
}

function checkDraft(lease: LeaseInfo, file: PrFile): string[] {
  let fm;
  try {
    fm = parseDraft(file.content!).frontmatter;
  } catch (e) {
    return [`${file.path}: ${(e as Error).message}`];
  }
  const errors: string[] = [];
  if (fm.lease !== lease.id) errors.push(`front matter lease ${fm.lease} does not match ${lease.id}`);
  if (fm.node !== lease.nodeKey) errors.push(`front matter node ${fm.node} does not match ${lease.nodeKey}`);
  if (fm.level !== lease.level) errors.push(`front matter level ${fm.level} does not match ${lease.level}`);
  const want = [...new Set(lease.decls ?? [])].sort(byCodePoint);
  const have = [...new Set(fm.leanRefs)].sort(byCodePoint);
  if (want.join('\n') !== have.join('\n')) errors.push(`leanRefs must be exactly the node declarations: ${want.join(', ')}`);
  return errors;
}

/**
 * Decide whether an agent PR may merge. Pure: the caller supplies the PR data (read through the
 * GitHub API, never by checking out PR code) and the lookups.
 */
export async function evaluatePr(i: { prBody: string; author: string; files: PrFile[] }, deps: GateDeps): Promise<GateResult> {
  const errors: string[] = [];

  // 1. Lease line and lease.
  const leaseId = parseLeaseId(i.prBody);
  let lease: LeaseInfo | null = null;
  if (!leaseId) errors.push('PR body has no "lease: <id>" line');
  else {
    lease = await deps.fetchLease(leaseId);
    if (!lease) errors.push(`lease ${leaseId} not found`);
  }

  if (lease) {
    // 2. Author holds the lease.
    if (i.author.toLowerCase() !== lease.githubUser.toLowerCase()) errors.push(`author ${i.author} does not hold lease ${lease.id}`);
    // 3. The lease still belongs to its holder (a lapsed one is revived by the desk at submit).
    if (!['active', 'expired', 'submitted'].includes(lease.status)) errors.push(`lease ${lease.id} is ${lease.status}`);
    if (lease.proofStatus !== 'open') errors.push(`proof ${lease.proofId} is ${lease.proofStatus ?? 'unknown'}`);
    // A done draft task still takes alternative versions; a structure task never completes.
    if (lease.taskStatus === 'cancelled') errors.push(`task for lease ${lease.id} is cancelled`);
  }

  // 4. Exactly one file.
  if (i.files.length !== 1) errors.push(`PR must change exactly one file (found ${i.files.length})`);

  let expected: string | null = null;
  if (lease) {
    try {
      expected = allowedPath(
        { type: lease.taskType, proofId: lease.proofId, nodeKey: lease.nodeKey, level: lease.level },
        { id: lease.id, githubUser: lease.githubUser },
      );
    } catch (e) {
      errors.push(`lease ${lease.id}: ${(e as Error).message}`);
    }
  }

  for (const f of i.files) {
    // 5. Only additions.
    if (f.status !== 'added') errors.push(`${f.path} is ${f.status}; only new files are accepted`);
    // 6. The one path the lease allows (never declarations.json or extraction-failed.json: bot only).
    if (lease && expected !== null) {
      if (f.path !== expected) errors.push(`${f.path} is not the path this lease may add (${expected})`);
      // 7. Content (only for the allowed path, so nothing else is parsed).
      else if (f.status === 'added') {
        if (f.content === null) errors.push(`${f.path}: content could not be read`);
        else errors.push(...(lease.taskType === 'structure' ? await checkStructure(lease, f, deps) : checkDraft(lease, f)));
      }
    }
  }

  return { ok: errors.length === 0, errors };
}
