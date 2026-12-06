import { canonicalHash, type Graph, type MergedEvent } from '@exposition/schema';
import { parseLeaseId } from './gate';

const GRAPH_PATH = /^content\/proofs\/[^/]+\/graph\.json$/;
const VERIFY_PATH = /^content\/proofs\/[^/]+\/verifications\/[^/]+\.graph\.json$/;

/** The desk event for a merged agent PR, or null when the PR declares no lease. */
export async function buildMergedEvent(i: {
  prNumber: number;
  author: string;
  prBody: string;
  files: { path: string; content: string }[];
  mainGraph: Graph | null;
}): Promise<MergedEvent | null> {
  const leaseId = parseLeaseId(i.prBody);
  if (!leaseId) return null;
  const ev: MergedEvent = { leaseId, prNumber: i.prNumber, author: i.author };
  const extract = i.files.find((f) => GRAPH_PATH.test(f.path));
  const verify = i.files.find((f) => VERIFY_PATH.test(f.path));
  if (extract) {
    ev.graphSha = await canonicalHash(JSON.parse(extract.content));
  } else if (verify) {
    ev.graphSha = await canonicalHash(JSON.parse(verify.content));
    if (i.mainGraph) ev.graph = { root: i.mainGraph.root, nodes: i.mainGraph.nodes.map((n) => ({ id: n.id, deps: n.deps })) };
  }
  return ev;
}
