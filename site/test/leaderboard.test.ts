import { describe, expect, it } from 'vitest';
import { boardRows, fmtPoints, pctOf, pointColumns, pointsRows, takenOf, visibleRows } from '../src/lib/leaderboard';
import type { Board } from '../src/lib/data';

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

describe('boardRows', () => {
  const rating = (name: string, rating = 1500, provisional = true) => ({ name, rating, matches: 3, wins: 2, provisional });
  const rate = (name: string, taken = 4) => ({ name, taken, reached: 3, passed: 2, firstTry: 1, finished: 3, completed: 2, provisional: true });
  const empty = { structures: [], steps: [] };
  const b: Board = {
    people: { structures: [], steps: [rating('alice')] },
    models: { structures: [], steps: [rating('m', 1600)] },
    agents: { structures: [], steps: [] },
    versions: {},
    rates: { models: { structures: [], steps: [rate('m'), rate('n', 2)] }, agents: { ...empty, steps: [rate('claude-code')] } },
  };
  it('merges ratings and rates for a model', () => {
    expect(boardRows(b, 'models', 'steps')[0]).toEqual({ name: 'm', rating: rating('m', 1600), rate: rate('m') });
  });
  it('adds rows for names with rates but no votes', () => {
    expect(boardRows(b, 'models', 'steps').map((l) => [l.name, l.rating === null])).toEqual([['m', false], ['n', true]]);
    expect(boardRows(b, 'agents', 'steps')).toEqual([{ name: 'claude-code', rating: null, rate: rate('claude-code') }]);
  });
  it('people never get rates', () => {
    expect(boardRows(b, 'people', 'steps').every((l) => l.rate === null)).toBe(true);
  });
  it('boardRows tolerates an older board', () => {
    const old: Board = { people: b.people, models: b.models, versions: {} };
    expect(boardRows(old, 'agents', 'steps')).toEqual([]);
    expect(boardRows(old, 'models', 'steps')).toEqual([{ name: 'm', rating: rating('m', 1600), rate: null }]);
  });
  it('shows Taken as – when the desk sent no rates, 0 when it did', () => {
    const old: Board = { people: b.people, models: b.models, versions: {} };
    expect(takenOf(boardRows(old, 'models', 'steps')[0], old)).toBe('–');
    expect(takenOf({ name: 'x', rating: null, rate: null }, b)).toBe('0');
    expect(takenOf(boardRows(b, 'models', 'steps')[0], b)).toBe('4');
  });
  it('shows – without a denominator', () => {
    expect(pctOf(0, 0)).toBe('–');
    expect(pctOf(2, 3)).toBe('67%');
  });
});

describe('points', () => {
  const pts = {
    season: 0,
    policyVersion: 1,
    categories: ['structuring', 'explaining', 'voting'] as const,
    all: [
      { name: 'alice', total: 41.6, by: { explaining: 40, voting: 1.6 } },
      { name: 'bob', total: 9, by: { structuring: 9 } },
    ],
    recent: [{ name: 'bob', total: 9, by: { structuring: 9 } }],
  };
  const b = { people: { structures: [], steps: [] }, models: { structures: [], steps: [] }, versions: {}, points: { ...pts, categories: [...pts.categories] } } as Board;
  it('rows for a period, in board order', () => {
    expect(pointsRows(b, 'all').map((r) => r.name)).toEqual(['alice', 'bob']);
    expect(pointsRows(b, 'recent').map((r) => r.name)).toEqual(['bob']);
  });
  it('no rows from an older desk without points', () => {
    expect(pointsRows({ ...b, points: undefined }, 'all')).toEqual([]);
  });
  it('columns follow the enabled categories, with labels', () => {
    expect(pointColumns(b)).toEqual([['structuring', 'Structuring'], ['explaining', 'Explaining'], ['voting', 'Voting']]);
  });
  it('whole points, a dash for nothing', () => {
    expect(fmtPoints(41.6)).toBe('42');
    expect(fmtPoints(1234)).toBe('1,234');
    expect(fmtPoints(undefined)).toBe('–');
    expect(fmtPoints(0)).toBe('–');
  });
});
