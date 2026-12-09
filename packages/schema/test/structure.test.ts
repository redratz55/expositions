import { describe, it, expect } from 'vitest';
import {
  canonicalHash, groupingHash, keyStructure, nodeKey, rootNodeId, structureDeps, validateStructure, validateStructureIssues,
  type Declarations, type Structure, type StructureNode,
} from '../src';

// Mirrors tools/extract/fixture/expected-nodes.json.
const D: Declarations = {
  proofId: 'p',
  extractorVersion: '0.1.0',
  root: 'OMA.solution',
  premises: [],
  nodes: [
    { id: 'Fix.double', kind: 'def', statement: 'ℕ → ℕ', deps: [] },
    { id: 'Fix.double_eq', kind: 'theorem', statement: 's', deps: ['Fix.double'] },
    { id: 'Fix.double_even', kind: 'theorem', statement: 's', deps: ['Fix.double', 'Fix.double_eq', 'Fix.two_mul_mod'] },
    { id: 'Fix.two_mul_mod', kind: 'theorem', statement: 's', deps: [] },
    { id: 'OMA.solution', kind: 'theorem', statement: 's', deps: ['Fix.double', 'Fix.double_even'] },
  ],
};

const node = (id: string, decls: string[], kind: StructureNode['kind'] = 'lemma'): StructureNode =>
  ({ id, kind, title: `Title ${id}`, statement: `Statement $${id}$`, decls });

let SHA = '';
const cover = (): Structure => ({
  proofId: 'p',
  declarationsSha: SHA,
  nodes: [
    node('root', ['OMA.solution'], 'theorem'),
    node('a', ['Fix.double_even', 'Fix.two_mul_mod']),
    node('b', ['Fix.double', 'Fix.double_eq'], 'definition'),
  ],
});
const check = async (s: unknown) => {
  SHA = await canonicalHash(D);
  return validateStructure(D, SHA, s, 'p');
};

describe('validateStructure', () => {
  it('accepts an exact cover', async () => {
    SHA = await canonicalHash(D);
    expect(await check(cover())).toEqual([]);
  });
  it('rejects a missing declaration', async () => {
    SHA = await canonicalHash(D);
    const s = cover();
    s.nodes[1].decls = ['Fix.double_even'];
    const e = await check(s);
    expect(e).toHaveLength(1);
    expect(e[0]).toContain('Fix.two_mul_mod');
  });
  it('rejects a declaration in two nodes', async () => {
    SHA = await canonicalHash(D);
    const s = cover();
    s.nodes[1].decls.push('Fix.double');
    const e = await check(s);
    expect(e).toHaveLength(1);
    expect(e[0]).toContain('Fix.double');
  });
  it('rejects an unknown declaration', async () => {
    SHA = await canonicalHash(D);
    const s = cover();
    s.nodes[1].decls.push('Fix.nope');
    const e = await check(s);
    expect(e).toHaveLength(1);
    expect(e[0]).toContain('Fix.nope');
  });
  it('rejects an empty node', async () => {
    SHA = await canonicalHash(D);
    const s = cover();
    s.nodes.push(node('empty', []));
    const e = await check(s);
    expect(e).toHaveLength(1);
    expect(e[0]).toContain('empty');
  });
  it('rejects a grouping cycle', async () => {
    SHA = await canonicalHash(D);
    const s: Structure = {
      proofId: 'p',
      declarationsSha: SHA,
      nodes: [
        node('root', ['OMA.solution'], 'theorem'),
        node('a', ['Fix.double', 'Fix.double_even', 'Fix.two_mul_mod']),
        node('b', ['Fix.double_eq']),
      ],
    };
    const e = await check(s);
    expect(e).toHaveLength(1);
    expect(e[0]).toContain('cycle');
  });
  it('rejects a non-theorem root', async () => {
    SHA = await canonicalHash(D);
    const s = cover();
    s.nodes[0].kind = 'lemma';
    expect(await check(s)).toHaveLength(1);
  });
  it('rejects a bad node id', async () => {
    SHA = await canonicalHash(D);
    const s = cover();
    s.nodes[1].id = 'Bad Id';
    expect(await check(s)).toHaveLength(1);
  });
  it('rejects a duplicate node id', async () => {
    SHA = await canonicalHash(D);
    const s = cover();
    s.nodes[2].id = 'a';
    expect((await check(s)).some((m) => m.includes('duplicate'))).toBe(true);
  });
  it('rejects a long title', async () => {
    SHA = await canonicalHash(D);
    const s = cover();
    s.nodes[1].title = 'x'.repeat(121);
    expect(await check(s)).toHaveLength(1);
    s.nodes[1].title = 'x'.repeat(120);
    expect(await check(s)).toEqual([]);
  });
  it('accepts parts on every node but the root, and ignores them in the grouping', async () => {
    SHA = await canonicalHash(D);
    const s = cover();
    s.nodes[1].part = 'Evenness';
    s.nodes[2].part = 'Doubling';
    expect(await check(s)).toEqual([]);
    expect(await groupingHash(s)).toBe(await groupingHash(cover()));
    // The root may have a part too.
    s.nodes[0].part = 'Conclusion';
    expect(await check(s)).toEqual([]);
  });
  it('rejects parts on only some nodes', async () => {
    SHA = await canonicalHash(D);
    const s = cover();
    s.nodes[1].part = 'Evenness';
    expect(validateStructureIssues(D, SHA, s, 'p').map((i) => i.code)).toEqual(['part_missing']);
  });
  it('rejects a long or empty part', async () => {
    SHA = await canonicalHash(D);
    const s = cover();
    s.nodes[1].part = 'x'.repeat(81);
    s.nodes[2].part = ' ';
    expect(validateStructureIssues(D, SHA, s, 'p').map((i) => i.code).sort()).toEqual(['part_too_long', 'part_too_long']);
    s.nodes[1].part = 'x'.repeat(80);
    s.nodes[2].part = 'y';
    expect(await check(s)).toEqual([]);
  });
  it('rejects a long statement', async () => {
    SHA = await canonicalHash(D);
    const s = cover();
    s.nodes[1].statement = 'x'.repeat(4001);
    expect(await check(s)).toHaveLength(1);
  });
  it('rejects a wrong proofId', async () => {
    SHA = await canonicalHash(D);
    const s = cover();
    s.proofId = 'q';
    expect(await check(s)).toHaveLength(1);
  });
  it('rejects a stale declarationsSha', async () => {
    SHA = await canonicalHash(D);
    const s = { ...cover(), declarationsSha: '0'.repeat(64) };
    expect(await check(s)).toHaveLength(1);
  });
  it('rejects something that is not a structure', async () => {
    expect((await check({ nodes: 'x' })).length).toBeGreaterThan(0);
  });
});

describe('structureDeps', () => {
  it('computes dependencies from declarations', async () => {
    SHA = await canonicalHash(D);
    const deps = structureDeps(D, cover());
    expect(Object.fromEntries(deps)).toEqual({ root: ['a', 'b'], a: ['b'], b: [] });
  });
  it('finds the root node', async () => {
    SHA = await canonicalHash(D);
    expect(rootNodeId(cover())).toBe('root');
  });
});

describe('nodeKey', () => {
  it('ignores order', async () => expect(await nodeKey(['b', 'a'])).toBe(await nodeKey(['a', 'b'])));
  it('treats names as opaque, case-sensitive strings', async () =>
    expect(await nodeKey(['«x».y'])).not.toBe(await nodeKey(['«X».y'])));
  it('is 16 hex characters', async () => expect(await nodeKey(['a'])).toMatch(/^[0-9a-f]{16}$/));
});

describe('groupingHash', () => {
  it('ignores ids, titles and order', async () => {
    SHA = await canonicalHash(D);
    const a = cover();
    const b = cover();
    b.nodes.reverse();
    b.nodes.forEach((n, i) => { n.id = `n${i}`; n.title = 'other'; n.decls.reverse(); });
    expect(await groupingHash(a)).toBe(await groupingHash(b));
  });
  it('changes with the grouping', async () => {
    SHA = await canonicalHash(D);
    const a = cover();
    const b = cover();
    b.nodes[1].decls = ['Fix.double_even'];
    b.nodes[2].decls.push('Fix.two_mul_mod');
    expect(await groupingHash(a)).not.toBe(await groupingHash(b));
  });
});

describe('keyStructure', () => {
  it('keys nodes and their dependencies', async () => {
    SHA = await canonicalHash(D);
    const k = await keyStructure(D, cover());
    const ka = await nodeKey(['Fix.double_even', 'Fix.two_mul_mod']);
    const kb = await nodeKey(['Fix.double', 'Fix.double_eq']);
    const kr = await nodeKey(['OMA.solution']);
    expect(k.rootKey).toBe(kr);
    expect(k.groupingHash).toBe(await groupingHash(cover()));
    expect(k.nodes.find((n) => n.key === kr)?.deps).toEqual([ka, kb].sort());
    expect(k.nodes.find((n) => n.key === ka)).toEqual({ key: ka, decls: ['Fix.double_even', 'Fix.two_mul_mod'], deps: [kb] });
  });
});

describe('keyStructure root', () => {
  it("uses the declarations' own root declaration", async () => {
    const d: Declarations = { ...D, root: 'Fix.double_even' };
    const s: Structure = {
      proofId: 'p', declarationsSha: await canonicalHash(d),
      nodes: [
        { id: 'top', kind: 'theorem', title: 't', statement: 's', decls: ['Fix.double_even', 'Fix.two_mul_mod', 'OMA.solution'] },
        { id: 'base', kind: 'definition', title: 't', statement: 's', decls: ['Fix.double', 'Fix.double_eq'] },
      ],
    };
    expect(validateStructure(d, await canonicalHash(d), s, 'p')).toEqual([]);
    expect((await keyStructure(d, s)).rootKey).toBe(await nodeKey(['Fix.double_even', 'Fix.two_mul_mod', 'OMA.solution']));
    const d2: Declarations = { ...D, root: 'Fix.double' };
    expect(rootNodeId(s, d2.root)).toBe('base');
  });
});
