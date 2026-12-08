import { describe, it, expect } from 'vitest';
import { canonicalHash, Declarations, parseDraft, allowedPath, newLeaseId } from '../src';

const K = '0123456789abcdef';

describe('canonicalHash', () => {
  it('ignores key order, keeps array order', async () => {
    expect(await canonicalHash({ b: 1, a: [2, { d: 1, c: 2 }] })).toBe(await canonicalHash({ a: [2, { c: 2, d: 1 }], b: 1 }));
    expect(await canonicalHash({ a: [1, 2] })).not.toBe(await canonicalHash({ a: [2, 1] }));
  });
  it('hashes {} to sha256("{}")', async () => {
    expect(await canonicalHash({})).toBe('44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a');
  });
});
describe('Declarations', () => {
  const ok = { proofId: 'p', extractorVersion: '0.1.0', root: 'OMA.solution', premises: [],
    nodes: [{ id: 'A', kind: 'theorem', statement: 's', deps: [] }, { id: 'OMA.solution', kind: 'theorem', statement: 't', deps: ['A'] }] };
  it('accepts a valid graph', () => expect(Declarations.safeParse(ok).success).toBe(true));
  it('rejects unknown dep', () => expect(Declarations.safeParse({ ...ok, nodes: [{ ...ok.nodes[1], deps: ['X'] }] }).success).toBe(false));
  it('rejects missing root', () => expect(Declarations.safeParse({ ...ok, root: 'Nope' }).success).toBe(false));
  it('accepts a disproof, whose root is OMA.disproof', () => {
    const dis = { ...ok, root: 'OMA.disproof', nodes: [ok.nodes[0], { ...ok.nodes[1], id: 'OMA.disproof' }] };
    expect(Declarations.safeParse(dis).success).toBe(true);
  });
});
describe('parseDraft', () => {
  it('parses front matter', () => {
    const d = parseDraft(`---\nnode: "${K}"\nlevel: full\nlease: Labcdefghijkl\nleanRefs: [A]\n---\nText $x$`);
    expect(d.frontmatter.level).toBe('full'); expect(d.body.trim()).toBe('Text $x$');
  });
  it('rejects a node that is not a node key', () =>
    expect(() => parseDraft('---\nnode: OMA.solution\nlevel: full\nlease: Labcdefghijkl\nleanRefs: [A]\n---\n')).toThrow(/invalid draft/));
  it('rejects empty leanRefs', () =>
    expect(() => parseDraft(`---\nnode: "${K}"\nlevel: full\nlease: Labcdefghijkl\nleanRefs: []\n---\n`)).toThrow(/invalid draft/));
});
describe('paths', () => {
  it('builds the draft path', () => expect(allowedPath({ type: 'draft', proofId: 'p1', nodeKey: K, level: 'full' }, { id: 'Labcdefghijkl', githubUser: 'Alice' }))
    .toBe(`content/proofs/p1/drafts/${K}/full/alice-Labcdefghijkl.md`));
  it('builds the structure path', () => expect(allowedPath({ type: 'structure', proofId: 'p1', nodeKey: null, level: null }, { id: 'Labcdefghijkl', githubUser: 'Alice' }))
    .toBe('content/proofs/p1/structures/alice-Labcdefghijkl.json'));
  it('refuses a draft path without a node key', () =>
    expect(() => allowedPath({ type: 'draft', proofId: 'p1', nodeKey: null, level: 'full' }, { id: 'Labcdefghijkl', githubUser: 'a' })).toThrow());
  it('makes well-formed lease ids', () => expect(newLeaseId()).toMatch(/^L[a-z2-7]{12}$/));
});
describe('parseDraft safety', () => {
  it('refuses JavaScript front matter', () => {
    let ran = false;
    (globalThis as Record<string, unknown>).__ranFrontMatter = () => { ran = true; };
    const md = `---js\n(globalThis.__ranFrontMatter(), {node:'${K}',level:'full',lease:'Labcdefghijkl',leanRefs:['A']})\n---\nx`;
    expect(() => parseDraft(md)).toThrow(/invalid draft/);
    expect(ran).toBe(false);
  });
  it('refuses a draft that does not start with a YAML fence', () => {
    expect(() => parseDraft('hello\n---\nnode: A\n---\n')).toThrow(/invalid draft/);
  });
});
