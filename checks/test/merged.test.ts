import { describe, expect, it } from 'vitest';
import { keyStructure } from '@expositions/schema';
import { buildMergedEvent } from '../src/merged';
import { D, draft, KEY, L, lease, structure } from './fixture';

const SPATH = `content/proofs/p1/structures/alice-${L}.json`;

describe('buildMergedEvent', () => {
  it('a structure event carries node keys, decls, deps and mergedAt', async () => {
    const s = await structure();
    const ev = await buildMergedEvent({
      prNumber: 5, author: 'Alice', prBody: `lease: ${L}`, mergedAt: 1700000000,
      files: [{ path: SPATH, content: JSON.stringify(s, null, 2) }],
      lease: lease('structure', { status: 'submitted' }), declarations: D,
    });
    expect(ev).toEqual({ leaseId: L, prNumber: 5, author: 'Alice', mergedAt: 1700000000, structure: await keyStructure(D, s) });
    expect(ev!.structure!.nodes).toHaveLength(2);
  });
  it('a draft event carries no structure', async () => {
    const ev = await buildMergedEvent({
      prNumber: 6, author: 'bob', prBody: `x\nlease: ${L}\n`, mergedAt: 1,
      files: [{ path: `content/proofs/p1/drafts/${KEY}/full/bob-${L}.md`, content: draft() }],
      lease: lease('draft', { githubUser: 'bob', status: 'submitted' }), declarations: D,
    });
    expect(ev).toEqual({ leaseId: L, prNumber: 6, author: 'bob', mergedAt: 1 });
  });
  it('a why-it-matters event carries no structure', async () => {
    const ev = await buildMergedEvent({
      prNumber: 8, author: 'cy', prBody: `lease: ${L}`, mergedAt: 2,
      files: [{ path: `content/proofs/p1/why/cy-${L}.md`, content: `---
proof: p1
lease: ${L}
---
Text.` }],
      lease: lease('why', { githubUser: 'cy', status: 'submitted' }), declarations: D,
    });
    expect(ev).toEqual({ leaseId: L, prNumber: 8, author: 'cy', mergedAt: 2 });
  });
  it('a path mismatch yields null', async () => {
    const ev = await buildMergedEvent({
      prNumber: 7, author: 'alice', prBody: `lease: ${L}`, mergedAt: 1,
      files: [{ path: 'content/proofs/p1/structures/other.json', content: '{}' }],
      lease: lease('structure'), declarations: D,
    });
    expect(ev).toBeNull();
  });
  it('a structure event without declarations yields null', async () => {
    const ev = await buildMergedEvent({
      prNumber: 8, author: 'alice', prBody: `lease: ${L}`, mergedAt: 1,
      files: [{ path: SPATH, content: JSON.stringify(await structure()) }],
      lease: lease('structure'), declarations: null,
    });
    expect(ev).toBeNull();
  });
  it('a lease line naming another lease yields null', async () => {
    const ev = await buildMergedEvent({
      prNumber: 9, author: 'alice', prBody: 'lease: Lzzzzzzzzzzzz', mergedAt: 1,
      files: [{ path: SPATH, content: '{}' }], lease: lease('structure'), declarations: D,
    });
    expect(ev).toBeNull();
  });
});
