import { describe, expect, it } from 'vitest';
import { canonicalHash, type Graph } from '@exposition/schema';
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

describe('buildMergedEvent', () => {
  it('extract event carries the canonical graph hash', async () => {
    const ev = await buildMergedEvent({ prNumber: 5, author: 'Alice', prBody: `lease: ${L}`, files: [{ path: 'content/proofs/p1/graph.json', content: reordered }], mainGraph: null });
    expect(ev).toEqual({ leaseId: L, prNumber: 5, author: 'Alice', graphSha: await canonicalHash(g) });
  });
  it('verify event carries its own hash and the main graph summary', async () => {
    const mine = { ...g, premises: ['Nat', 'Eq'] };
    const ev = await buildMergedEvent({
      prNumber: 6, author: 'bob', prBody: `x\nlease: ${L}\n`,
      files: [{ path: `content/proofs/p1/verifications/${L}.graph.json`, content: JSON.stringify(mine) }],
      mainGraph: g,
    });
    expect(ev).toEqual({
      leaseId: L, prNumber: 6, author: 'bob', graphSha: await canonicalHash(mine),
      graph: { root: 'R', nodes: [{ id: 'A', deps: [] }, { id: 'R', deps: ['A'] }] },
    });
  });
  it('draft event has no hash', async () => {
    const ev = await buildMergedEvent({ prNumber: 7, author: 'carol', prBody: `lease: ${L}`, files: [{ path: `content/proofs/p1/drafts/A/full/carol-${L}.md`, content: '---\n---\n' }], mainGraph: g });
    expect(ev).toEqual({ leaseId: L, prNumber: 7, author: 'carol' });
  });
  it('returns null without a lease', async () => {
    expect(await buildMergedEvent({ prNumber: 8, author: 'dave', prBody: 'maintenance', files: [], mainGraph: null })).toBeNull();
  });
});
