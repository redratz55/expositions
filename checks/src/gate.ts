import {
  allowedPath, byCodePoint, groupingHash, parseDraft, parseWhy, Structure, validateStructureIssues,
  type Declarations, type GateCode, type GateIssue, type Level, type ProofStatus, type TaskType,
} from '@expositions/schema';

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
/** `errors` are the messages of `issues`; only the codes ever leave the gate job (gate.yml's report job). */
export type GateResult = { ok: boolean; errors: string[]; issues: GateIssue[] };
const issue = (code: GateCode, message: string): GateIssue => ({ code, message });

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

async function checkStructure(lease: LeaseInfo, file: PrFile, deps: GateDeps): Promise<GateIssue[]> {
  let json: unknown;
  try {
    json = JSON.parse(file.content!);
  } catch (e) {
    return [issue('bad_json', `${file.path}: not valid JSON (${(e as Error).message})`)];
  }
  const decl = await deps.fetchDeclarations(lease.proofId);
  if (!decl) return [issue('no_declarations', `proof ${lease.proofId} has no declarations.json on main`)];
  const errors = validateStructureIssues(decl.d, decl.sha, json, lease.proofId);
  if (errors.length) return errors;
  // Another handle's live grouping may not be repeated; your own may be resubmitted with better text.
  const mine = await groupingHash(Structure.parse(json));
  const dup = (await deps.fetchLiveGroupings(lease.proofId)).find(
    (g) => g.grouping_hash === mine && g.github_user.toLowerCase() !== lease.githubUser.toLowerCase(),
  );
  return dup ? [issue('duplicate_grouping', `this grouping duplicates ${dup.github_user}'s live structure`)] : [];
}

/** A why-it-matters note: YAML front matter naming its proof and lease, then 80 to 1200 characters of plain text. */
function checkWhy(lease: LeaseInfo, file: PrFile): GateIssue[] {
  let fm;
  try {
    fm = parseWhy(file.content!).frontmatter;
  } catch (e) {
    return [issue('bad_draft', `${file.path}: ${(e as Error).message}`)];
  }
  const errors: GateIssue[] = [];
  if (fm.lease !== lease.id) errors.push(issue('front_matter_mismatch', `front matter lease ${fm.lease} does not match ${lease.id}`));
  if (fm.proof !== lease.proofId) errors.push(issue('front_matter_mismatch', `front matter proof ${fm.proof} does not match ${lease.proofId}`));
  return errors;
}

function checkDraft(lease: LeaseInfo, file: PrFile): GateIssue[] {
  let fm;
  try {
    fm = parseDraft(file.content!).frontmatter;
  } catch (e) {
    return [issue('bad_draft', `${file.path}: ${(e as Error).message}`)];
  }
  const errors: GateIssue[] = [];
  if (fm.lease !== lease.id) errors.push(issue('front_matter_mismatch', `front matter lease ${fm.lease} does not match ${lease.id}`));
  if (fm.node !== lease.nodeKey) errors.push(issue('front_matter_mismatch', `front matter node ${fm.node} does not match ${lease.nodeKey}`));
  if (fm.level !== lease.level) errors.push(issue('front_matter_mismatch', `front matter level ${fm.level} does not match ${lease.level}`));
  const want = [...new Set(lease.decls ?? [])].sort(byCodePoint);
  const have = [...new Set(fm.leanRefs)].sort(byCodePoint);
  if (want.join('\n') !== have.join('\n')) errors.push(issue('lean_refs_mismatch', `leanRefs must be exactly the node declarations: ${want.join(', ')}`));
  return errors;
}

/**
 * Decide whether an agent PR may merge. Pure: the caller supplies the PR data (read through the
 * GitHub API, never by checking out PR code) and the lookups.
 */
export async function evaluatePr(i: { prBody: string; author: string; files: PrFile[] }, deps: GateDeps): Promise<GateResult> {
  const errors: GateIssue[] = [];
  const err = (code: GateCode, message: string) => void errors.push(issue(code, message));

  // 1. Lease line and lease.
  const leaseId = parseLeaseId(i.prBody);
  let lease: LeaseInfo | null = null;
  if (!leaseId) err('no_lease_line', 'PR body has no "lease: <id>" line');
  else {
    lease = await deps.fetchLease(leaseId);
    if (!lease) err('lease_not_found', `lease ${leaseId} not found`);
  }

  if (lease) {
    // 2. Author holds the lease.
    if (i.author.toLowerCase() !== lease.githubUser.toLowerCase()) err('author_not_holder', `author ${i.author} does not hold lease ${lease.id}`);
    // 3. The lease still belongs to its holder (a lapsed one is revived by the desk at submit).
    if (!['active', 'expired', 'submitted'].includes(lease.status)) err('lease_not_open', `lease ${lease.id} is ${lease.status}`);
    if (lease.proofStatus !== 'open') err('proof_not_open', `proof ${lease.proofId} is ${lease.proofStatus ?? 'unknown'}`);
    // A done draft task still takes alternative versions; a structure task never completes.
    if (lease.taskStatus === 'cancelled') err('task_cancelled', `task for lease ${lease.id} is cancelled`);
  }

  // 4. Exactly one file.
  if (i.files.length !== 1) err('not_one_file', `PR must change exactly one file (found ${i.files.length})`);

  let expected: string | null = null;
  if (lease) {
    try {
      expected = allowedPath(
        { type: lease.taskType, proofId: lease.proofId, nodeKey: lease.nodeKey, level: lease.level },
        { id: lease.id, githubUser: lease.githubUser },
      );
    } catch (e) {
      err('bad_lease_path', `lease ${lease.id}: ${(e as Error).message}`);
    }
  }

  for (const f of i.files) {
    // 5. Only additions.
    if (f.status !== 'added') err('not_added', `${f.path} is ${f.status}; only new files are accepted`);
    // 6. The one path the lease allows (never declarations.json or extraction-failed.json: bot only).
    if (lease && expected !== null) {
      if (f.path !== expected) err('wrong_path', `${f.path} is not the path this lease may add (${expected})`);
      // 7. Content (only for the allowed path, so nothing else is parsed).
      else if (f.status === 'added') {
        if (f.content === null) err('unreadable', `${f.path}: content could not be read`);
        else
          errors.push(
            ...(lease.taskType === 'structure' ? await checkStructure(lease, f, deps) : lease.taskType === 'why' ? checkWhy(lease, f) : checkDraft(lease, f)),
          );
      }
    }
  }

  return { ok: errors.length === 0, errors: errors.map((e) => e.message), issues: errors };
}

/**
 * What gate.yml's report job may forward: the sorted distinct codes, and whether a lease was found and
 * the PR author holds it (only then is a failure reported, so nobody can put notes on another's lease).
 */
export function gateOutputs(r: GateResult): { codes: string; authorHolds: boolean } {
  const codes = [...new Set(r.issues.map((i) => i.code))].sort();
  const authorHolds = !codes.some((c) => c === 'no_lease_line' || c === 'lease_not_found' || c === 'author_not_holder');
  return { codes: codes.join(','), authorHolds };
}
