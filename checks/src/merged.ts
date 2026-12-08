import { allowedPath, keyStructure, Structure, type Declarations, type MergedEvent } from '@expositions/schema';
import { parseLeaseId, type LeaseInfo } from './gate';

/**
 * The desk event for a merged agent PR, or null when there is nothing trustworthy to report.
 * The PR body is editable after the gate ran, so the event is only built when the PR added exactly
 * one file and it is the path the named lease allows. The task type and proof come from the lease.
 * The desk then checks the lease holder and the PR number the gate bound to the lease.
 */
export async function buildMergedEvent(i: {
  prNumber: number;
  author: string;
  prBody: string;
  mergedAt: number;
  files: { path: string; content: string }[];
  lease: LeaseInfo | null;
  declarations: Declarations | null;
}): Promise<MergedEvent | null> {
  const leaseId = parseLeaseId(i.prBody);
  if (!leaseId || !i.lease || i.lease.id !== leaseId || i.files.length !== 1) return null;
  const lease = i.lease;
  let expected: string;
  try {
    expected = allowedPath(
      { type: lease.taskType, proofId: lease.proofId, nodeKey: lease.nodeKey, level: lease.level },
      { id: lease.id, githubUser: lease.githubUser },
    );
  } catch {
    return null;
  }
  const file = i.files[0];
  if (file.path !== expected) return null;
  const ev: MergedEvent = { leaseId, prNumber: i.prNumber, author: i.author, mergedAt: i.mergedAt };
  if (lease.taskType === 'structure') {
    if (!i.declarations) return null;
    let parsed;
    try {
      parsed = Structure.safeParse(JSON.parse(file.content));
    } catch {
      return null;
    }
    if (!parsed.success) return null;
    ev.structure = await keyStructure(i.declarations, parsed.data);
  }
  return ev;
}
