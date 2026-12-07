import { describe, expect, it } from 'vitest';
import { canonicalHash, type Graph } from '@exposition/schema';
import type { LeaseInfo } from '../src/gate';
import { buildMergedEvent } from '../src/merged';

const L = 'Labcdefghijkl';
const g: Graph = {
  proofId: 'p1', extractorVersion: '0.1.0', root: 'R', premises: ['Nat'],
  nodes: [
    { id: 'A', kind: 'theorem', statement: 'a', deps: [] },
    { id: 'R', kind: 'theorem', statement: 'r', deps: ['A'] },
  ],
};
// Same graph, keys in another order and pretty-printed: must hash the same.
const reordered = JSON.stringify({ premises: g.premises, root: g.root, nodes: g.nodes.map((n) => ({ deps: n.deps, statement: n.statement, kind: n.kind, id: n.id })), extractorVersion: g.extractorVersion, proofId: g.proofId }, null, 2);
const lease = (taskType: LeaseInfo['taskType'], githubUser: string, over: Partial<LeaseInfo> = {}): LeaseInfo => ({
  id: L, taskType, proofId: 'p1', nodeId: taskType === 'draft' ? 'A' : null, level: taskType === 'draft' ? 'full' : null,
  githubUser, status: 'submitted', taskStatus: 'open', ...over,
});

describe('buildMergedEvent', () => {
  it('extract event carries the canonical graph hash', async () => {
    const ev = await buildMergedEvent({ prNumber: 5, author: 'Alice', prBody: `lease: ${L}`, files: [{ path: 'content/proofs/p1/graph.json', content: reordered }], lease: lease('extract', 'alice'), mainGraph: null });
    expect(ev).toEqual({ leaseId: L, prNumber: 5, author: 'Alice', graphSha: await canonicalHash(g) });
  });
  it('verify event carries its own hash and the main graph summary', async () => {
    const mine = { ...g, premises: ['Nat', 'Eq'] };
    const ev = await buildMergedEvent({
      prNumber: 6, author: 'bob', prBody: `x\nlease: ${L}\n`,
      files: [{ path: `content/proofs/p1/verifications/${L}.graph.json`, content: JSON.stringify(mine) }],
      lease: lease('verify', 'bob'), mainGraph: g,
    });
    expect(ev).toEqual({
      leaseId: L, prNumber: 6, author: 'bob', graphSha: await canonicalHash(mine),
      graph: { root: 'R', nodes: [{ id: 'A', deps: [] }, { id: 'R', deps: ['A'] }] },
    });
  });
  it('draft event has no hash', async () => {
    const ev = await buildMergedEvent({ prNumber: 7, author: 'carol', prBody: `lease: ${L}`, files: [{ path: `content/proofs/p1/drafts/A/full/carol-${L}.md`, content: '---\n---\n' }], lease: lease('draft', 'carol'), mainGraph: g });
    expect(ev).toEqual({ leaseId: L, prNumber: 7, author: 'carol' });
  });
  it('returns null without a lease', async () => {
    expect(await buildMergedEvent({ prNumber: 8, author: 'dave', prBody: 'maintenance', files: [], lease: null, mainGraph: null })).toBeNull();
  });
  it("returns null when the merged file is not the lease's path (body edited to another lease)", async () => {
    // Mallory merged a draft, then pointed the body at an extract lease for proof p1.
    const ev = await buildMergedEvent({
      prNumber: 9, author: 'mallory', prBody: `lease: ${L}`,
      files: [{ path: `content/proofs/p2/drafts/A/full/mallory-Lmmmmmmmmmmmm.md`, content: '---\n---\n' }],
      lease: lease('extract', 'alice'), mainGraph: null,
    });
    expect(ev).toBeNull();
  });
  it('returns null when the PR merged more than one added file', async () => {
    const ev = await buildMergedEvent({
      prNumber: 10, author: 'Alice', prBody: `lease: ${L}`,
      files: [{ path: 'content/proofs/p1/graph.json', content: reordered }, { path: 'content/proofs/p1/notes.md', content: 'x' }],
      lease: lease('extract', 'alice'), mainGraph: null,
    });
    expect(ev).toBeNull();
  });
});
