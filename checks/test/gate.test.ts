import { describe, expect, it } from 'vitest';
import { evaluatePr, parseLeaseId, type LeaseInfo } from '../src/gate';

const L = 'Labcdefghijkl';
const graph = (proofId = 'p1') =>
  JSON.stringify({ proofId, extractorVersion: '0.1.0', root: 'OMA.solution', premises: ['Nat'],
    nodes: [{ id: 'OMA.solution', kind: 'theorem', statement: 's', deps: [] }] });
const draft = (lease = L, node = 'OMA.solution', level = 'full') =>
  `---\nnode: ${node}\nlevel: ${level}\nlease: ${lease}\nleanRefs: [OMA.solution]\n---\nThe vertex $v$ works.\n`;

const leases: Record<string, LeaseInfo> = {
  extract: { id: L, taskType: 'extract', proofId: 'p1', nodeId: null, level: null, githubUser: 'alice', status: 'active', taskStatus: 'open' },
  draft: { id: L, taskType: 'draft', proofId: 'p1', nodeId: 'OMA.solution', level: 'full', githubUser: 'alice', status: 'active', taskStatus: 'open' },
};
const fetchAs = (l: LeaseInfo | null) => async (id: string) => (l && l.id === id ? l : null);
const extractPr = (over: Partial<Parameters<typeof evaluatePr>[0]> = {}) => ({
  prBody: `Extraction for p1.\n\nlease: ${L}\n`,
  author: 'Alice',
  files: [{ path: 'content/proofs/p1/graph.json', status: 'added' as const, content: graph() }],
  ...over,
});

describe('parseLeaseId', () => {
  it('finds the lease line', () => expect(parseLeaseId(`hi\nlease: ${L}\n`)).toBe(L));
  it('ignores malformed ids', () => expect(parseLeaseId('lease: Labc')).toBeNull());
});

describe('evaluatePr', () => {
  it('rejects a missing lease line', async () => {
    const r = await evaluatePr(extractPr({ prBody: 'no lease here' }), fetchAs(leases.extract));
    expect(r.ok).toBe(false);
    expect(r.errors).toContain('PR body has no "lease: <id>" line');
  });
  it('rejects author mismatch', async () => {
    const r = await evaluatePr(extractPr({ author: 'bob' }), fetchAs(leases.extract));
    expect(r.ok).toBe(false);
    expect(r.errors).toContain(`author bob does not hold lease ${L}`);
  });
  it('rejects an expired lease', async () => {
    const r = await evaluatePr(extractPr(), fetchAs({ ...leases.extract, status: 'expired' }));
    expect(r.ok).toBe(false);
    expect(r.errors).toContain(`lease ${L} is expired`);
  });
  it('accepts a submitted lease', async () => {
    const r = await evaluatePr(extractPr(), fetchAs({ ...leases.extract, status: 'submitted' }));
    expect(r).toEqual({ ok: true, errors: [] });
  });
  it('rejects paths outside the lease', async () => {
    const r = await evaluatePr(
      extractPr({ files: [{ path: '.github/workflows/x.yml', status: 'added', content: 'on: push' }] }),
      fetchAs(leases.extract),
    );
    expect(r.ok).toBe(false);
    expect(r.errors).toContain('.github/workflows/x.yml is not the path this lease may add (content/proofs/p1/graph.json)');
  });
  it('rejects more than one file', async () => {
    const r = await evaluatePr(
      extractPr({
        files: [
          { path: 'content/proofs/p1/graph.json', status: 'added', content: graph() },
          { path: 'checks/src/gate.ts', status: 'modified', content: '' },
        ],
      }),
      fetchAs(leases.extract),
    );
    expect(r.ok).toBe(false);
    expect(r.errors).toContain('PR must change exactly one file (found 2)');
  });
  it('rejects a removed file', async () => {
    const r = await evaluatePr(
      extractPr({ files: [{ path: 'content/proofs/p1/graph.json', status: 'removed', content: null }] }),
      fetchAs(leases.extract),
    );
    expect(r.ok).toBe(false);
    expect(r.errors).toContain('content/proofs/p1/graph.json is removed; only new files are accepted');
  });
  it('rejects a draft whose front matter names another lease', async () => {
    const r = await evaluatePr(
      {
        prBody: `lease: ${L}`,
        author: 'alice',
        files: [{ path: `content/proofs/p1/drafts/OMA.solution/full/alice-${L}.md`, status: 'added', content: draft('Lzzzzzzzzzzzz') }],
      },
      fetchAs(leases.draft),
    );
    expect(r.ok).toBe(false);
    expect(r.errors).toContain(`front matter lease Lzzzzzzzzzzzz does not match ${L}`);
  });
  it('rejects a graph for another proof', async () => {
    const r = await evaluatePr(
      extractPr({ files: [{ path: 'content/proofs/p1/graph.json', status: 'added', content: graph('p2') }] }),
      fetchAs(leases.extract),
    );
    expect(r.errors).toContain('graph proofId p2 does not match lease proof p1');
  });
  it('rejects a lease whose task was cancelled (withdrawn proof)', async () => {
    const r = await evaluatePr(extractPr(), fetchAs({ ...leases.extract, taskStatus: 'cancelled' }));
    expect(r.ok).toBe(false);
    expect(r.errors).toContain(`task for lease ${L} is cancelled`);
  });
  it('accepts an alternative draft for a task that is already done', async () => {
    const r = await evaluatePr(
      { prBody: `lease: ${L}`, author: 'alice', files: [{ path: `content/proofs/p1/drafts/OMA.solution/full/alice-${L}.md`, status: 'added', content: draft() }] },
      fetchAs({ ...leases.draft, taskStatus: 'done' }),
    );
    expect(r.ok).toBe(true);
  });
  it('accepts a valid extract', async () => {
    expect(await evaluatePr(extractPr(), fetchAs(leases.extract))).toEqual({ ok: true, errors: [] });
  });
  it('accepts a valid draft', async () => {
    const r = await evaluatePr(
      {
        prBody: `Draft.\nlease: ${L}`,
        author: 'ALICE',
        files: [{ path: `content/proofs/p1/drafts/OMA.solution/full/alice-${L}.md`, status: 'added', content: draft() }],
      },
      fetchAs(leases.draft),
    );
    expect(r).toEqual({ ok: true, errors: [] });
  });
});

describe('evaluatePr untrusted front matter', () => {
  it('rejects JavaScript front matter without running it', async () => {
    let ran = false;
    (globalThis as Record<string, unknown>).__gateRan = () => { ran = true; };
    const md = `---js\n(globalThis.__gateRan(), {node:'OMA.solution',level:'full',lease:'${L}',leanRefs:['OMA.solution']})\n---\nx`;
    const r = await evaluatePr(
      { prBody: `lease: ${L}`, author: 'alice', files: [{ path: `content/proofs/p1/drafts/OMA.solution/full/alice-${L}.md`, status: 'added', content: md }] },
      fetchAs(leases.draft),
    );
    expect(r.ok).toBe(false);
    expect(ran).toBe(false);
  });
});
