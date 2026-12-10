import { describe, expect, it } from 'vitest';
import {
  computeShare,
  dependencyDepth,
  interestScore,
  isOpaqueName,
  leanCode,
  NEUTRAL_TANGLE,
  tangleRaw,
  tangleScores,
  type TangleRaw,
  Attention,
  Featured,
} from '../src/proof-value';
import { SourceRecord } from '../src/index';

const lean = (...lines: string[]) => lines.join('\n');

describe('leanCode', () => {
  it('drops blank lines, line comments and block comments', () => {
    const text = lean('/-! header', 'more -/', '', 'lemma a : True := by', '  trivial -- done', '-- only a comment');
    expect(leanCode(text)).toEqual(['lemma a : True := by', 'trivial']);
  });
});

describe('computeShare', () => {
  it('is the share of code lines that use a computation tactic', () => {
    expect(computeShare(lean('lemma a : 2 + 2 = 4 := by', '  decide', 'lemma b : True := by', '  norm_num'))).toBe(0.5);
  });
  it('ignores tactics inside comments', () => {
    expect(computeShare(lean('lemma a : True := by', '  trivial -- decide', '/- norm_num -/'))).toBe(0);
  });
  it('matches whole words only', () => {
    expect(computeShare(lean('lemma a := decide_eq_true rfl', 'lemma b := Nat.decide_spec'))).toBe(0);
  });
  it('is null without a file and 0 for a file with no code', () => {
    expect(computeShare(null)).toBeNull();
    expect(computeShare('-- nothing here')).toBe(0);
  });
});

describe('dependencyDepth', () => {
  it('is the longest chain of local dependencies below the root', () => {
    const g = { root: 'R', nodes: [{ id: 'R', deps: ['A', 'B'] }, { id: 'A', deps: ['C'] }, { id: 'B', deps: [] }, { id: 'C', deps: [] }] };
    expect(dependencyDepth(g)).toBe(2);
  });
  it('ignores dependencies outside the file and is 0 for a lone root', () => {
    expect(dependencyDepth({ root: 'R', nodes: [{ id: 'R', deps: ['Mathlib.foo'] }] })).toBe(0);
  });
  it('survives a cycle', () => {
    const g = { root: 'R', nodes: [{ id: 'R', deps: ['A'] }, { id: 'A', deps: ['B'] }, { id: 'B', deps: ['A'] }] };
    expect(dependencyDepth(g)).toBe(2);
  });
  it('is 0 when the root is missing', () => {
    expect(dependencyDepth({ root: 'X', nodes: [{ id: 'A', deps: [] }] })).toBe(0);
  });
});

describe('isOpaqueName', () => {
  it.each(['OMA.BoundedGap.Q6', 'Q0', 'h3', 'aux', 'key_lemma', 'step4', 'sm2', '_private', 'foo.match_1', 'bar._proof_2'])(
    'flags %s',
    (n) => expect(isOpaqueName(n)).toBe(true),
  );
  it.each(['A', 'E', 'tri_succ', 'card_quotient', 'block_exists', 'g_period', 'Letter'])('accepts %s', (n) =>
    expect(isOpaqueName(n)).toBe(false),
  );
});

describe('tangleRaw', () => {
  const text = lean(
    'lemma Q1 (n : ℕ) : P n := by',
    '  induction n with',
    '  | zero => simp',
    '  | succ n ih => aesop',
    'lemma tri_succ : Q := by',
    '  rcases h with h | h <;> simp only [a, b, c, d, e]',
    'theorem OMA.solution : S := by',
    '  exact tri_succ',
  );
  const g = { root: 'OMA.solution', nodes: [{ id: 'OMA.solution', deps: ['tri_succ'] }, { id: 'tri_succ', deps: ['Q1'] }, { id: 'Q1', deps: [] }] };

  it('measures depth, branching, opacity and names', () => {
    expect(tangleRaw(text, g)).toEqual({ depth: 2, branchPer100: 25, opaqueShare: 0.25, opaqueNames: 0.5 });
  });
  it('leaves graph signals unknown without declarations', () => {
    expect(tangleRaw(text, null)).toMatchObject({ depth: null, opaqueNames: null });
  });
  it('is null without a file', () => expect(tangleRaw(null, g)).toBeNull());
});

describe('tangleScores', () => {
  const raw = (depth: number, branchPer100: number, opaqueShare: number, opaqueNames: number): TangleRaw => ({
    depth,
    branchPer100,
    opaqueShare,
    opaqueNames,
  });

  it('ranks proofs between 0 and 1 by weighted percentiles', () => {
    const s = tangleScores({ low: raw(0, 0, 0, 0), mid: raw(2, 10, 0.1, 0.2), high: raw(9, 40, 0.5, 0.9) });
    expect(s.low!.score).toBeLessThan(s.mid!.score);
    expect(s.mid!.score).toBeLessThan(s.high!.score);
    for (const v of Object.values(s)) {
      expect(v!.score).toBeGreaterThanOrEqual(0);
      expect(v!.score).toBeLessThanOrEqual(1);
    }
  });
  it('gives identical proofs the same middle score', () => {
    const s = tangleScores({ a: raw(1, 1, 0, 0), b: raw(1, 1, 0, 0) });
    expect(s.a!.score).toBeCloseTo(0.5);
    expect(s.b!.score).toBeCloseTo(0.5);
  });
  it('treats an unknown signal as the middle', () => {
    const s = tangleScores({ a: { depth: null, branchPer100: 0, opaqueShare: 0, opaqueNames: null }, b: raw(3, 5, 0.1, 0.1) });
    expect(s.a!.score).toBeGreaterThan(0);
  });
  it('keeps a proof without a file unscored', () => expect(tangleScores({ a: null }).a).toBeNull());
  it('tags the signals in the top fifth', () => {
    const many: Record<string, TangleRaw> = {};
    for (let i = 0; i < 9; i++) many[`p${i}`] = raw(i, 0, 0, 0);
    many.top = raw(99, 0, 0, 0);
    expect(tangleScores(many).top!.tags).toEqual(['deeply nested']);
    expect(tangleScores(many).p0!.tags).toEqual([]);
  });
});

describe('interestScore', () => {
  it('matches the worked examples in the spec', () => {
    expect(interestScore({ fame: 80, computeShare: 0, tangle: 0.9, wants: 3 }).score).toBe(74);
    expect(interestScore({ fame: 80, computeShare: 0, tangle: 0.1, wants: 3 }).score).toBe(60);
    expect(interestScore({ fame: 40, computeShare: 0, tangle: 0.9, wants: 0 }).score).toBe(37);
  });
  it('never exceeds 100', () => {
    expect(interestScore({ fame: 100, computeShare: 0, tangle: 1, wants: 1e6 }).score).toBe(100);
    expect(interestScore({ fame: 250, computeShare: 0, tangle: 1, wants: 1e6 }).score).toBe(100);
  });
  it('defaults fame to 50, computation to 0 and tangle to the middle', () => {
    const r = interestScore({ computeShare: null, wants: 0 });
    expect(r.parts.attention).toBeCloseTo(30);
    expect(r.parts.tangle).toBeCloseTo(10 * NEUTRAL_TANGLE);
  });
  it('halves attention for an all-computation proof', () => {
    expect(interestScore({ fame: 80, computeShare: 1, tangle: 0, wants: 0 }).parts.attention).toBeCloseTo(24);
  });
  it('fills demand at 15 wants', () => {
    expect(interestScore({ fame: 50, computeShare: 0, wants: 15 }).parts.demand).toBeCloseTo(20);
    expect(interestScore({ fame: 50, computeShare: 0, wants: 1 }).parts.demand).toBeCloseTo(5);
    expect(interestScore({ fame: 50, computeShare: 0, wants: -3 }).parts.demand).toBe(0);
  });
  it('score is the rounded sum of its parts', () => {
    const { score, parts } = interestScore({ fame: 63, computeShare: 0.2, tangle: 0.4, wants: 2 });
    expect(score).toBe(Math.round(parts.attention + parts.tangle + parts.synergy + parts.demand));
  });
});

describe('Attention and Featured', () => {
  it('rejects fame above 100 or not a whole number', () => {
    expect(Attention.safeParse({ fame: 101 }).success).toBe(false);
    expect(Attention.safeParse({ fame: 40.5 }).success).toBe(false);
    expect(Attention.safeParse({ fame: 66, mo: { score: 40, views: 900, answers: 0, asked: '2019-12-24' } }).success).toBe(true);
  });
  it('caps featured at 20 entries and notes at 280 characters', () => {
    expect(Featured.safeParse({ featured: Array.from({ length: 21 }, (_, i) => ({ id: `p${i}` })) }).success).toBe(false);
    expect(Featured.safeParse({ featured: [{ id: 'a', note: 'x'.repeat(281) }] }).success).toBe(false);
    expect(Featured.safeParse({ featured: [{ id: 'a', note: 'Why it is worth reading.' }, { id: 'b' }] }).success).toBe(true);
  });
  it('accepts a source record with attention', () => {
    const rec = {
      id: 'mo-1',
      upstream: { repo: 'lefttosolve2/open-math-agents', commit: 'abcdef1' },
      proofPath: 'proofs/mo-1.lean',
      statementPath: 'statements/mo-1.lean',
      verdict: { status: 'confirmed', pr: 1, reviewed: '2026-12-01', evidence: [] },
      license: 'Apache-2.0',
      attention: { fame: 66, source: 'MathOverflow', mo: { score: 40, views: 900, answers: 0 } },
    };
    expect(SourceRecord.safeParse(rec).success).toBe(true);
    expect(SourceRecord.safeParse({ ...rec, attention: { fame: 'high' } }).success).toBe(false);
  });
});
