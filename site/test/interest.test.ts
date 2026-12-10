import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadProofs, type ProofView } from '../src/lib/content';
import { loadFeatured, rankWhy } from '../src/lib/interest';

const FIXTURE = path.join(__dirname, 'fixtures', 'content');
const mergedAt = async () => 0;

afterEach(() => vi.restoreAllMocks());

describe('interest on loaded proofs', () => {
  it('ranks a proof without attention', async () => {
    const demo = (await loadProofs(FIXTURE, mergedAt)).find((p) => p.id === 'demo')!;
    // No original.lean: neutral tangle, no computation; no attention: fame 50.
    expect(demo.interest.tangle).toBeNull();
    expect(demo.interest.computeShare).toBeNull();
    expect(demo.interest.score).toBe(Math.round(30 + 5 + 0.5 * 0.5 * 10));
    expect(demo.interest.why).toBe("Not in LeftToSolve's catalogue");
  });
  it('scores tangle over the whole corpus and adds wants', async () => {
    const all = await loadProofs(FIXTURE, mergedAt, {}, { open: 3 });
    const open = all.find((p) => p.id === 'open')!;
    expect(open.interest.tangle).not.toBeNull();
    expect(open.interest.tangle!).toBeGreaterThanOrEqual(0);
    expect(open.interest.tangle!).toBeLessThanOrEqual(1);
    expect(open.interest.wants).toBe(3);
    expect(open.interest.parts.demand).toBeCloseTo(10);
    expect(open.interest.why).toContain('3 want this explained');
    for (const p of all) expect(p.interest.score).toBeGreaterThanOrEqual(0), expect(p.interest.score).toBeLessThanOrEqual(100);
  });
});

describe('rankWhy', () => {
  it('names where the problem is known, computation, tangle and demand', () => {
    expect(
      rankWhy({ fame: 72, source: 'MathOverflow', mo: { score: 12, views: 900, answers: 0 } }, 0.5, ['deeply nested', 'many case splits'], 4),
    ).toBe('Well known on MathOverflow (12 votes, 900 views) · mostly computation · deeply nested · many case splits · 4 want this explained');
  });
  it('words fame by level and leaves out what is not there', () => {
    expect(rankWhy({ fame: 33, source: 'MathOverflow', mo: { score: 2, views: 101, answers: 0 } }, 0.1, [], 0)).toBe(
      'Little known on MathOverflow (2 votes, 101 views)',
    );
    expect(rankWhy({ fame: 50, source: 'OEIS' }, null, [], 1)).toBe('Known on OEIS · 1 wants this explained');
    expect(rankWhy({ fame: 77, source: 'Open Problem Garden', stars: 4 }, 0, [], 0)).toBe('Well known on Open Problem Garden (4 stars)');
    expect(rankWhy({ fame: 70, prize: '$500' }, 0, [], 0)).toBe('Well known (prize: $500)');
  });
  it('says so when the catalogue does not list the problem', () => {
    expect(rankWhy(undefined, 0, ['cryptic names'], 0)).toBe("Not in LeftToSolve's catalogue · cryptic names");
  });
});

describe('loadFeatured', () => {
  const proof = (id: string, withdrawn = false) =>
    ({ id, source: { id, ...(withdrawn ? { withdrawn: { reason: 'x', date: '2026-12-01' } } : {}) } }) as unknown as ProofView;
  const dirWith = (json: unknown) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'featured-'));
    writeFileSync(path.join(dir, 'featured.json'), typeof json === 'string' ? json : JSON.stringify(json));
    return dir;
  };

  it('follows file order and keeps notes', () => {
    const dir = dirWith({ featured: [{ id: 'b', note: 'Read this one.' }, { id: 'a' }] });
    expect(loadFeatured(dir, [proof('a'), proof('b')]).map((f) => [f.proof.id, f.note])).toEqual([['b', 'Read this one.'], ['a', undefined]]);
  });
  it('skips unknown and withdrawn featured ids', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const dir = dirWith({ featured: [{ id: 'gone' }, { id: 'w' }, { id: 'a' }] });
    expect(loadFeatured(dir, [proof('a'), proof('w', true)]).map((f) => f.proof.id)).toEqual(['a']);
    expect(warn).toHaveBeenCalledTimes(2);
  });
  it('is empty without a file, and warns on a malformed one', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(loadFeatured(mkdtempSync(path.join(tmpdir(), 'featured-')), [proof('a')])).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
    expect(loadFeatured(dirWith('{ nope'), [proof('a')])).toEqual([]);
    expect(loadFeatured(dirWith({ featured: Array.from({ length: 21 }, (_, i) => ({ id: `p${i}` })) }), [proof('a')])).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
