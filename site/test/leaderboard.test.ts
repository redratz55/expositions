import { describe, expect, it } from 'vitest';
import { visibleRows } from '../src/lib/leaderboard';

const names = Array.from({ length: 60 }, (_, i) => `user${i + 1}`);

describe('visibleRows', () => {
  it('shows the top rows up to the limit', () => {
    const r = visibleRows(names, '', 25);
    expect(r.shown).toEqual(Array.from({ length: 25 }, (_, i) => i));
    expect(r.matching).toBe(60);
  });
  it('finds a name anywhere in the board, ignoring case and a leading @', () => {
    expect(visibleRows(names, '@USER42', 25)).toEqual({ shown: [41], matching: 1 });
    expect(visibleRows(names, 'user5', 25).shown).toEqual([4, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
  });
  it('limits search results too, and reports how many matched', () => {
    expect(visibleRows(names, 'user', 10)).toEqual({ shown: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], matching: 60 });
  });
  it('shows nothing when no name matches', () => {
    expect(visibleRows(names, 'nobody', 25)).toEqual({ shown: [], matching: 0 });
  });
});
