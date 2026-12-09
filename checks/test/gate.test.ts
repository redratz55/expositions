import { describe, expect, it } from 'vitest';
import { groupingHash } from '@expositions/schema';
import { evaluatePr, gateOutputs, parseLeaseId, type GateDeps, type LeaseInfo, type PrFile } from '../src/gate';
import { D, draft, KEY, L, lease, sha, structure } from './fixture';

const SPATH = `content/proofs/p1/structures/alice-${L}.json`;
const DPATH = `content/proofs/p1/drafts/${KEY}/full/alice-${L}.md`;

function deps(l: LeaseInfo | null, live: { github_user: string; grouping_hash: string }[] = []): GateDeps {
  return {
    fetchLease: async (id) => (l && l.id === id ? l : null),
    fetchDeclarations: async (proofId) => (proofId === 'p1' ? { d: D, sha: await sha() } : null),
    fetchLiveGroupings: async () => live,
  };
}
const pr = (files: PrFile[], over: { prBody?: string; author?: string } = {}) => ({
  prBody: `Structure for p1.\n\nlease: ${L}\n`,
  author: 'Alice',
  files,
  ...over,
});
const structurePr = async (over: Parameters<typeof structure>[0] = {}) =>
  pr([{ path: SPATH, status: 'added', content: JSON.stringify(await structure(over)) }]);
const draftPr = (content = draft()) => pr([{ path: DPATH, status: 'added', content }]);

describe('parseLeaseId', () => {
  it('finds the lease line', () => expect(parseLeaseId(`hi\nlease: ${L}\n`)).toBe(L));
  it('ignores malformed ids', () => expect(parseLeaseId('lease: Labc')).toBeNull());
});

describe('evaluatePr: leases and paths', () => {
  it('rejects a missing lease line', async () => {
    const r = await evaluatePr({ ...(await structurePr()), prBody: 'no lease here' }, deps(lease('structure')));
    expect(r.errors).toContain('PR body has no "lease: <id>" line');
  });
  it('rejects author mismatch', async () => {
    const r = await evaluatePr({ ...(await structurePr()), author: 'bob' }, deps(lease('structure')));
    expect(r.errors).toContain(`author bob does not hold lease ${L}`);
  });
  it('accepts an expired lease (the desk revives it at submit)', async () => {
    expect(await evaluatePr(await structurePr(), deps(lease('structure', { status: 'expired' })))).toEqual({ ok: true, errors: [], issues: [] });
  });
  it('rejects a settled lease', async () => {
    const r = await evaluatePr(await structurePr(), deps(lease('structure', { status: 'settled' })));
    expect(r.errors).toContain(`lease ${L} is settled`);
  });
  it('rejects when the proof is frozen', async () => {
    const r = await evaluatePr(await structurePr(), deps(lease('structure', { proofStatus: 'frozen' })));
    expect(r.errors).toContain('proof p1 is frozen');
  });
  it('rejects paths outside the lease', async () => {
    const r = await evaluatePr(pr([{ path: '.github/workflows/x.yml', status: 'added', content: 'on: push' }]), deps(lease('structure')));
    expect(r.errors).toContain(`.github/workflows/x.yml is not the path this lease may add (${SPATH})`);
  });
  it('rejects agent PRs adding declarations.json', async () => {
    const r = await evaluatePr(pr([{ path: 'content/proofs/p1/declarations.json', status: 'added', content: JSON.stringify(D) }]), deps(lease('structure')));
    expect(r.ok).toBe(false);
  });
  it('rejects more than one file and non-additions', async () => {
    const two = await evaluatePr(pr([{ path: SPATH, status: 'added', content: '{}' }, { path: 'x', status: 'added', content: '' }]), deps(lease('structure')));
    expect(two.errors).toContain('PR must change exactly one file (found 2)');
    const mod = await evaluatePr(pr([{ path: SPATH, status: 'modified', content: '{}' }]), deps(lease('structure')));
    expect(mod.errors).toContain(`${SPATH} is modified; only new files are accepted`);
  });
});

describe('evaluatePr: structures', () => {
  it('accepts a valid structure', async () => {
    expect(await evaluatePr(await structurePr(), deps(lease('structure')))).toEqual({ ok: true, errors: [], issues: [] });
  });
  it('rejects a structure with a stale declarationsSha', async () => {
    const r = await evaluatePr(await structurePr({ declarationsSha: '0'.repeat(64) }), deps(lease('structure')));
    expect(r.errors).toContain('declarationsSha does not match the current declarations.json');
  });
  it('rejects invalid JSON', async () => {
    const r = await evaluatePr(pr([{ path: SPATH, status: 'added', content: '{nope' }]), deps(lease('structure')));
    expect(r.errors[0]).toMatch(/not valid JSON/);
  });
  it('rejects when the proof has no declarations yet', async () => {
    const r = await evaluatePr(await structurePr(), { ...deps(lease('structure')), fetchDeclarations: async () => null });
    expect(r.errors).toContain('proof p1 has no declarations.json on main');
  });
  it("rejects another handle's grouping but accepts a resubmission of your own", async () => {
    const g = await groupingHash(await structure());
    const theirs = await evaluatePr(await structurePr(), deps(lease('structure'), [{ github_user: 'bob', grouping_hash: g }]));
    expect(theirs.errors).toContain("this grouping duplicates bob's live structure");
    const mine = await evaluatePr(await structurePr(), deps(lease('structure'), [{ github_user: 'alice', grouping_hash: g }]));
    expect(mine).toEqual({ ok: true, errors: [], issues: [] });
  });
});

describe('evaluatePr: drafts', () => {
  it('accepts a draft whose leanRefs are the node', async () => {
    expect(await evaluatePr(draftPr(), deps(lease('draft')))).toEqual({ ok: true, errors: [], issues: [] });
  });
  it('accepts a draft on a done task (an alternative version)', async () => {
    expect(await evaluatePr(draftPr(), deps(lease('draft', { taskStatus: 'done' })))).toEqual({ ok: true, errors: [], issues: [] });
  });
  it('rejects a draft on a cancelled task', async () => {
    const r = await evaluatePr(draftPr(), deps(lease('draft', { taskStatus: 'cancelled' })));
    expect(r.errors).toContain(`task for lease ${L} is cancelled`);
  });
  it('rejects a draft whose leanRefs differ from the node', async () => {
    const r = await evaluatePr(draftPr(draft({ refs: '[Fix.double]' })), deps(lease('draft')));
    expect(r.errors).toContain('leanRefs must be exactly the node declarations: Fix.double, Fix.double_even');
  });
  it('rejects front matter that disagrees with the lease', async () => {
    const r = await evaluatePr(draftPr(draft({ node: 'fedcba9876543210', level: 'summary' })), deps(lease('draft')));
    expect(r.errors).toContain(`front matter node fedcba9876543210 does not match ${KEY}`);
    expect(r.errors).toContain('front matter level summary does not match full');
  });
});

describe('evaluatePr: error codes', () => {
  const codes = async (p: Promise<{ issues: { code: string }[] }>) => (await p).issues.map((i) => i.code);
  it('codes every failure, alongside the same messages', async () => {
    expect(await codes(evaluatePr({ ...(await structurePr()), prBody: 'none' }, deps(lease('structure'))))).toContain('no_lease_line');
    expect(await codes(evaluatePr(await structurePr(), deps(null)))).toContain('lease_not_found');
    expect(await codes(evaluatePr({ ...(await structurePr()), author: 'bob' }, deps(lease('structure'))))).toContain('author_not_holder');
    expect(await codes(evaluatePr(await structurePr(), deps(lease('structure', { status: 'settled' }))))).toContain('lease_not_open');
    expect(await codes(evaluatePr(await structurePr(), deps(lease('structure', { proofStatus: 'frozen' }))))).toContain('proof_not_open');
    expect(await codes(evaluatePr(draftPr(), deps(lease('draft', { taskStatus: 'cancelled' }))))).toContain('task_cancelled');
    expect(await codes(evaluatePr(pr([{ path: 'x', status: 'added', content: '' }]), deps(lease('structure'))))).toContain('wrong_path');
    expect(await codes(evaluatePr(pr([{ path: SPATH, status: 'added', content: '{}' }, { path: 'x', status: 'added', content: '' }]), deps(lease('structure'))))).toContain('not_one_file');
    expect(await codes(evaluatePr(pr([{ path: SPATH, status: 'modified', content: '{}' }]), deps(lease('structure'))))).toContain('not_added');
    expect(await codes(evaluatePr(pr([{ path: SPATH, status: 'added', content: null }]), deps(lease('structure'))))).toContain('unreadable');
    expect(await codes(evaluatePr(pr([{ path: SPATH, status: 'added', content: '{nope' }]), deps(lease('structure'))))).toEqual(['bad_json']);
    expect(await codes(evaluatePr(await structurePr({ declarationsSha: '0'.repeat(64) }), deps(lease('structure'))))).toEqual(['stale_declarations']);
    expect(await codes(evaluatePr(await structurePr(), { ...deps(lease('structure')), fetchDeclarations: async () => null }))).toEqual(['no_declarations']);
    const g = await groupingHash(await structure());
    expect(await codes(evaluatePr(await structurePr(), deps(lease('structure'), [{ github_user: 'bob', grouping_hash: g }])))).toEqual(['duplicate_grouping']);
    expect(await codes(evaluatePr(draftPr(draft({ refs: '[Fix.double]' })), deps(lease('draft'))))).toEqual(['lean_refs_mismatch']);
    expect(await codes(evaluatePr(draftPr(draft({ level: 'summary' })), deps(lease('draft'))))).toEqual(['front_matter_mismatch']);
    expect(await codes(evaluatePr(draftPr('no front matter'), deps(lease('draft'))))).toEqual(['bad_draft']);
  });
  it('errors are the issue messages', async () => {
    const r = await evaluatePr({ ...(await structurePr()), author: 'bob' }, deps(lease('structure')));
    expect(r.errors).toEqual(r.issues.map((i) => i.message));
    expect(await evaluatePr(await structurePr(), deps(lease('structure')))).toEqual({ ok: true, errors: [], issues: [] });
  });
});

describe('gateOutputs', () => {
  it('gives sorted distinct codes, and whether the author holds the found lease', async () => {
    const bad = await evaluatePr(pr([{ path: SPATH, status: 'modified', content: '{}' }, { path: 'x', status: 'removed', content: null }]), deps(lease('structure')));
    expect(gateOutputs(bad)).toEqual({ codes: 'not_added,not_one_file,wrong_path', authorHolds: true });
    const other = await evaluatePr({ ...(await structurePr()), author: 'bob' }, deps(lease('structure')));
    expect(gateOutputs(other).authorHolds).toBe(false);
    expect(gateOutputs(await evaluatePr(await structurePr(), deps(null))).authorHolds).toBe(false);
    expect(gateOutputs(await evaluatePr({ ...(await structurePr()), prBody: '' }, deps(lease('structure')))).authorHolds).toBe(false);
  });
});

describe('evaluatePr: why it matters', () => {
  const WPATH = `content/proofs/p1/why/alice-${L}.md`;
  const text = 'A plain-language note on why this result matters to people outside the field, in a few sentences.';
  const note = (fm = `proof: p1\nlease: ${L}`, body = text) => `---\n${fm}\n---\n${body}\n`;
  const whyPr = (content = note(), path = WPATH) => pr([{ path, status: 'added', content }]);
  const why = (over: Parameters<typeof lease>[1] = {}) => lease('why', { nodeKey: null, level: null, decls: null, ...over });
  it('accepts a note at the lease path, also on a done task', async () => {
    expect(await evaluatePr(whyPr(), deps(why()))).toEqual({ ok: true, errors: [], issues: [] });
    expect((await evaluatePr(whyPr(), deps(why({ taskStatus: 'done' })))).ok).toBe(true);
  });
  it('rejects a note for another proof or lease', async () => {
    const r = await evaluatePr(whyPr(note(`proof: p2\nlease: ${L}`)), deps(why()));
    expect(r.issues.map((i) => i.code)).toEqual(['front_matter_mismatch']);
  });
  it('rejects a note too short, or at another path', async () => {
    expect((await evaluatePr(whyPr(note(undefined, 'Too short.')), deps(why()))).issues.map((i) => i.code)).toEqual(['bad_draft']);
    expect((await evaluatePr(whyPr(note(), `content/proofs/p1/why/bob-${L}.md`), deps(why()))).issues.map((i) => i.code)).toEqual(['wrong_path']);
  });
});
