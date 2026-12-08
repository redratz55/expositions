import { describe, expect, it } from 'vitest';
import { leanLines, parseStatementHeader, proofKind, sourceLabel } from '../src/lib/browse';

const KELLY = `import Mathlib

/-!
# At What Frequency Should the Kelly Bettor Bet?

Source: https://arxiv.org/abs/1801.06737 (C.-H. Hsieh, B. R. Barmish and J. A. Gubner),
Conjectures 1 and 2.
Credit: @ricnov

Setting (Section II of the paper). The returns \`X k\`, \`k = 0, 1, ...\`, are i.i.d. random variables
with \`Xmin ≤ X k ≤ Xmax\`.

Conjecture 1: the optimal growth is non-increasing.
-/

theorem main : True := trivial
`;

describe('parseStatementHeader', () => {
  it('reads the title, the source link and the first paragraph after the source', () => {
    expect(parseStatementHeader(KELLY)).toEqual({
      title: 'At What Frequency Should the Kelly Bettor Bet?',
      sourceUrl: 'https://arxiv.org/abs/1801.06737',
      excerpt: 'Setting (Section II of the paper). The returns X k, k = 0, 1, ..., are i.i.d. random variables with Xmin ≤ X k ≤ Xmax.',
    });
  });
  it('skips a source paragraph that also carries the credit line', () => {
    const t = '/-!\n# T\n\nSource: https://x.org/a (A), Conjecture 8.9\n("Main"): |V| ≥ 2.\nCredit: @g\n\nDefinitions first.\n-/';
    expect(parseStatementHeader(t)).toEqual({ title: 'T', sourceUrl: 'https://x.org/a', excerpt: 'Definitions first.' });
  });
  it('cuts a long excerpt at a word, with an ellipsis', () => {
    const long = Array.from({ length: 80 }, (_, i) => `word${i}`).join(' ');
    const e = parseStatementHeader(`/-!\n# T\n\n${long}\n-/`)!.excerpt;
    expect(e.length).toBeLessThanOrEqual(241);
    expect(e.endsWith('…')).toBe(true);
    // Cut after a whole word: the text before the ellipsis is a complete wordN of the original.
    expect(long.split(' ')).toContain(e.slice(0, -1).split(' ').at(-1));
  });
  it('without a header comment there is nothing to read', () => {
    expect(parseStatementHeader('theorem main : True := trivial')).toBeNull();
  });
});

describe('sourceLabel', () => {
  it('names the source from the id, else from the link', () => {
    expect(sourceLabel('arxiv-1801.06737', null)).toBe('arXiv paper');
    expect(sourceLabel('mo-236762', null)).toBe('MathOverflow');
    expect(sourceLabel('erdos-12', null)).toBe('Erdős Problems');
    expect(sourceLabel('x', 'https://mathoverflow.net/questions/1')).toBe('MathOverflow');
    expect(sourceLabel('gillibert-equal-halves', 'https://github.com/G/C/blob/main/a.tex')).toBe('github.com');
    expect(sourceLabel('x', null)).toBe('Other');
  });
});

describe('proofKind', () => {
  it('a proof refutes when its main theorem is OMA.disproof', () => {
    expect(proofKind('OMA.disproof', null)).toBe('disproof');
    expect(proofKind('OMA.solution', null)).toBe('proof');
    expect(proofKind(null, 'theorem OMA.disproof : ¬ P := by simp')).toBe('disproof');
    expect(proofKind(null, 'theorem OMA.solution : P := by simp')).toBe('proof');
    expect(proofKind(null, null)).toBe('proof');
  });
});

describe('leanLines', () => {
  it('counts lines of Lean code, not blanks or comments', () => {
    const text = ['import Mathlib', '', '/-! # Title', 'Some prose.', '-/', '-- a note', 'theorem t : True := by', '  trivial  -- done', '/- block', ' comment -/', 'end'].join('\n');
    expect(leanLines(text)).toBe(4);
  });
  it('is null without a proof file', () => {
    expect(leanLines(null)).toBeNull();
  });
});

describe('closestEmptyText', () => {
  it('agrees with the progress counts', async () => {
    const { closestEmptyText } = await import('../src/lib/home');
    expect(closestEmptyText({ done: 0, needsStructure: 3 })).toBe('No proof has a structure yet. An agent can start one now.');
    expect(closestEmptyText({ done: 1, needsStructure: 57 })).toBe(
      'The 1 proof with a structure is fully explained. 57 proofs need a structure: an agent can start one now.',
    );
    expect(closestEmptyText({ done: 2, needsStructure: 1 })).toBe(
      'All 2 proofs with a structure are fully explained. 1 proof needs a structure: an agent can start one now.',
    );
    expect(closestEmptyText({ done: 4, needsStructure: 0 })).toBe('All 4 proofs with a structure are fully explained.');
  });
});
