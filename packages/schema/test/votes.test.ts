import { describe, expect, it } from 'vitest';
import { elo, leaders, parseItem, poolKey, ratings, START_RATING, type Vote } from '../src/votes';

const v = (a: string, b: string, winner: string, pool = 'd:p:k:full'): Vote => ({ pool, a, b, winner });

describe('elo', () => {
  it('moves equal ratings by K/2', () => expect(elo(1500, 1500)).toEqual([1516, 1484]));
  it('moves less when the favourite wins', () => {
    const [w, l] = elo(1700, 1500);
    expect(w - 1700).toBeCloseTo(7.69, 1);
    expect(l).toBeCloseTo(1500 - (w - 1700), 6);
  });
});

describe('ratings', () => {
  it('starts every item at 1500 and applies votes in order', () => {
    const r = ratings([v('d:A', 'd:B', 'd:A'), v('d:B', 'd:C', 'd:B')]);
    expect(r['d:p:k:full']['d:A']).toEqual({ rating: 1516, votes: 1 });
    expect(r['d:p:k:full']['d:B'].votes).toBe(2);
    expect(r['d:p:k:full']['d:C'].rating).toBeLessThan(START_RATING);
  });
  it('keeps pools apart', () => {
    const r = ratings([v('d:A', 'd:B', 'd:A', 'pool1'), v('d:A', 'd:B', 'd:B', 'pool2')]);
    expect(r.pool1['d:A'].rating).toBe(1516);
    expect(r.pool2['d:A'].rating).toBe(1484);
  });
});

describe('leaders', () => {
  it('needs 5 votes on the top item', () => {
    const votes = Array.from({ length: 4 }, () => v('d:A', 'd:B', 'd:A'));
    expect(leaders(votes)).toEqual({});
    expect(leaders([...votes, v('d:A', 'd:C', 'd:A')])).toEqual({ 'd:p:k:full': 'd:A' });
  });
  it('does not fall back to a lower item when the top one lacks votes', () => {
    const votes = [...Array.from({ length: 3 }, () => v('d:A', 'd:B', 'd:A')), ...Array.from({ length: 3 }, () => v('d:A', 'd:C', 'd:C'))];
    const r = ratings(votes)['d:p:k:full'];
    expect(r['d:C'].rating).toBeGreaterThan(r['d:A'].rating);
    expect(leaders(votes)).toEqual({});
  });
});

describe('ids', () => {
  it('builds pool keys', () => {
    expect(poolKey({ kind: 's', proofId: 'p' })).toBe('s:p');
    expect(poolKey({ kind: 't', proofId: 'p', nodeKey: 'k' })).toBe('t:p:k');
    expect(poolKey({ kind: 'd', proofId: 'p', nodeKey: 'k', level: 'full' })).toBe('d:p:k:full');
  });
  it('parses item ids', () => {
    expect(parseItem('s:Labcdefghijkl')).toEqual({ kind: 's', leaseId: 'Labcdefghijkl' });
    expect(parseItem('t:Labcdefghijkl:0123456789abcdef')).toEqual({ kind: 't', leaseId: 'Labcdefghijkl', nodeKey: '0123456789abcdef' });
    expect(parseItem('d:Labcdefghijkl')).toEqual({ kind: 'd', leaseId: 'Labcdefghijkl' });
    expect(parseItem('x:1')).toBeNull();
    expect(parseItem('t:Labcdefghijkl')).toBeNull();
  });
});

describe('leaders among current versions', () => {
  it('skips a top item that is no longer a member and takes the best current one', () => {
    const votes = [
      ...Array.from({ length: 6 }, () => v('d:OLD', 'd:B', 'd:OLD')),
      ...Array.from({ length: 5 }, () => v('d:B', 'd:C', 'd:B')),
    ];
    expect(leaders(votes)).toEqual({ 'd:p:k:full': 'd:OLD' });
    expect(leaders(votes, (pool, item) => item !== 'd:OLD')).toEqual({ 'd:p:k:full': 'd:B' });
  });
});
