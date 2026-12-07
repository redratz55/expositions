import { allowedPath, Graph, parseDraft, type Level, type TaskType } from '@exposition/schema';

export type LeaseInfo = {
  id: string;
  taskType: TaskType;
  proofId: string;
  nodeId: string | null;
  level: Level | null;
  githubUser: string;
  status: 'active' | 'released' | 'expired' | 'submitted' | 'completed';
  taskStatus: 'blocked' | 'open' | 'done' | 'frozen' | 'cancelled';
};

export type PrFile = { path: string; status: 'added' | 'modified' | 'removed' | 'renamed'; content: string | null };
export type GateResult = { ok: boolean; errors: string[] };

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
      nodeId: (j.node_id as string | null) ?? null,
      level: (j.level as Level | null) ?? null,
      githubUser: j.github_user as string,
      status: j.status as LeaseInfo['status'],
      taskStatus: j.task_status as LeaseInfo['taskStatus'],
    };
  };
}

function checkContent(lease: LeaseInfo, file: PrFile): string[] {
  if (file.content === null) return [`${file.path}: content could not be read`];
  if (lease.taskType === 'extract' || lease.taskType === 'verify') {
    let json: unknown;
    try {
      json = JSON.parse(file.content);
    } catch (e) {
      return [`${file.path}: not valid JSON (${(e as Error).message})`];
    }
    const g = Graph.safeParse(json);
    if (!g.success) return [`${file.path}: invalid graph: ${g.error.issues.map((i) => i.message).join('; ')}`];
    return g.data.proofId === lease.proofId ? [] : [`graph proofId ${g.data.proofId} does not match lease proof ${lease.proofId}`];
  }
  let fm;
  try {
    fm = parseDraft(file.content).frontmatter;
  } catch (e) {
    return [`${file.path}: ${(e as Error).message}`];
  }
  const errors: string[] = [];
  if (fm.lease !== lease.id) errors.push(`front matter lease ${fm.lease} does not match ${lease.id}`);
  if (fm.node !== lease.nodeId) errors.push(`front matter node ${fm.node} does not match ${lease.nodeId}`);
  if (fm.level !== lease.level) errors.push(`front matter level ${fm.level} does not match ${lease.level}`);
  return errors;
}

/**
 * Decide whether an agent PR may merge. Pure: the caller supplies the PR data (read through the
 * GitHub API, never by checking out PR code) and a lease lookup.
 */
export async function evaluatePr(
  i: { prBody: string; author: string; files: PrFile[] },
  fetchLease: (id: string) => Promise<LeaseInfo | null>,
): Promise<GateResult> {
  const errors: string[] = [];

  // 1. Lease line and lease.
  const leaseId = parseLeaseId(i.prBody);
  let lease: LeaseInfo | null = null;
  if (!leaseId) errors.push('PR body has no "lease: <id>" line');
  else {
    lease = await fetchLease(leaseId);
    if (!lease) errors.push(`lease ${leaseId} not found`);
  }

  if (lease) {
    // 2. Author holds the lease.
    if (i.author.toLowerCase() !== lease.githubUser.toLowerCase()) errors.push(`author ${i.author} does not hold lease ${lease.id}`);
    // 3. Lease is live.
    if (lease.status !== 'active' && lease.status !== 'submitted') errors.push(`lease ${lease.id} is ${lease.status}`);
    // A done task still takes alternative drafts; a cancelled or frozen one takes nothing.
    if (lease.taskStatus === 'cancelled' || lease.taskStatus === 'frozen') errors.push(`task for lease ${lease.id} is ${lease.taskStatus}`);
  }

  // 4. Exactly one file.
  if (i.files.length !== 1) errors.push(`PR must change exactly one file (found ${i.files.length})`);

  let expected: string | null = null;
  if (lease) {
    try {
      expected = allowedPath(
        { type: lease.taskType, proofId: lease.proofId, nodeId: lease.nodeId, level: lease.level },
        { id: lease.id, githubUser: lease.githubUser },
      );
    } catch (e) {
      errors.push(`lease ${lease.id}: ${(e as Error).message}`);
    }
  }

  for (const f of i.files) {
    // 5. Only additions.
    if (f.status !== 'added') errors.push(`${f.path} is ${f.status}; only new files are accepted`);
    // 6. The one path the lease allows.
    if (lease && expected !== null) {
      if (f.path !== expected) errors.push(`${f.path} is not the path this lease may add (${expected})`);
      // 7. Content (only for the allowed path, so nothing else is parsed).
      else if (f.status === 'added') errors.push(...checkContent(lease, f));
    }
  }

  return { ok: errors.length === 0, errors };
}
