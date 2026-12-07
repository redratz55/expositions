import { allowedPath, canonicalHash, type Graph, type MergedEvent } from '@exposition/schema';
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
  files: { path: string; content: string }[];
  lease: LeaseInfo | null;
  mainGraph: Graph | null;
}): Promise<MergedEvent | null> {
  const leaseId = parseLeaseId(i.prBody);
  if (!leaseId || !i.lease || i.lease.id !== leaseId || i.files.length !== 1) return null;
  const lease = i.lease;
  const expected = allowedPath(
    { type: lease.taskType, proofId: lease.proofId, nodeId: lease.nodeId, level: lease.level },
    { id: lease.id, githubUser: lease.githubUser },
  );
  const file = i.files[0];
  if (file.path !== expected) return null;
  const ev: MergedEvent = { leaseId, prNumber: i.prNumber, author: i.author };
  if (lease.taskType === 'extract') {
    ev.graphSha = await canonicalHash(JSON.parse(file.content));
  } else if (lease.taskType === 'verify') {
    ev.graphSha = await canonicalHash(JSON.parse(file.content));
    if (i.mainGraph && i.mainGraph.proofId === lease.proofId)
      ev.graph = { root: i.mainGraph.root, nodes: i.mainGraph.nodes.map((n) => ({ id: n.id, deps: n.deps })) };
  }
  return ev;
}
