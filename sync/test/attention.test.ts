import { describe, expect, it } from 'vitest';
import { Attention } from '@expositions/schema';
import { attentionIndex, fameOf, sameAttention } from '../src/attention';

const mo = (...r: unknown[]) => ({ rows: [r] });

describe('attentionIndex', () => {
  it('reads MathOverflow long-tail signals', () => {
    const ix = attentionIndex({ extra3: mo(348551, 't', ['Spectral Theory'], [], 12, 900, 0, '2019-12-24', 'a', 'body') });
    expect(ix.get('mo-348551')).toEqual({ fame: 36, source: 'MathOverflow', mo: { score: 12, views: 900, answers: 0, asked: '2019-12-24' } });
  });
  it('uses extra2 fame when present', () => {
    const ix = attentionIndex({ extra2: { sources: ['OEIS'], rows: [['oeis-a1', 't', 0, [], 's', 'r', [], 42, 60, [], '', 3]] } });
    expect(ix.get('oeis-a1')).toEqual({ fame: 42, source: 'OEIS', forumPosts: 3 });
  });
  it('scores Open Problem Garden stars', () => {
    const ix = attentionIndex({ extra: { problems: [{ id: 'opg-x', source: 'Open Problem Garden', stars: 4 }] } });
    expect(ix.get('opg-x')).toMatchObject({ fame: 77, source: 'Open Problem Garden', stars: 4 });
  });
  it('lets the first file listing a problem win', () => {
    const ix = attentionIndex({
      catalog: { problems: [{ id: 'mo-5', source: 'MathOverflow' }] },
      extra3: mo(5, 't', [], [], 400, 10, 1, '2020-01-01'),
    });
    expect(ix.get('mo-5')).toEqual({ fame: 58, source: 'MathOverflow' });
  });
  it('ignores malformed rows', () => {
    const ix = attentionIndex({
      extra3: { rows: [[7, 't', [], [], 'lots', 900, 0], [8, 't', [], [], 12], 'nonsense', [null]] },
      extra2: { rows: [['oeis-b', 't', 0, [], 's', 'r', [], 'famous']] },
      catalog: { problems: [{ id: 'c', source: 42, prize: 7, stars: 'many', cites: -1 }] },
      extra: 'not an object',
    });
    for (const a of ix.values()) {
      expect(Attention.safeParse(a).success).toBe(true);
      expect(Number.isNaN(a.fame)).toBe(false);
    }
    expect(ix.has('mo-7')).toBe(false); // no usable score
    expect(ix.get('mo-8')).toBeUndefined(); // views missing
    expect(ix.get('c')).toEqual({ fame: 50 });
  });
});

describe('fameOf', () => {
  it("follows LeftToSolve's base table and adjustments", () => {
    expect(fameOf({ source: 'OEIS' })).toBe(42);
    expect(fameOf({ source: 'Erdős Problems', prize: '$500' })).toBe(Math.round(62 + Math.min(18, 4 * Math.log10(501))));
    expect(fameOf({ source: 'MathOverflow', forumPosts: 100 })).toBe(64);
    expect(fameOf({ source: 'Wikipedia', decl: 'Foo.variants.bar' })).toBe(77);
    expect(fameOf({ source: 'Millennium Prize', stars: 5 })).toBe(100);
    expect(fameOf({ source: 'Unknown', kind: 'warmup' })).toBe(30);
  });
});

describe('sameAttention', () => {
  it('compares by value, ignoring key order', () => {
    expect(sameAttention({ fame: 1, source: 'x' }, { source: 'x', fame: 1 })).toBe(true);
    expect(sameAttention({ fame: 1 }, { fame: 2 })).toBe(false);
    expect(sameAttention(undefined, undefined)).toBe(true);
    expect(sameAttention({ fame: 1 }, undefined)).toBe(false);
  });
});
