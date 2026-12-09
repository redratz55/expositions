import { describe, expect, it } from 'vitest';
import { board, fitRatings, matchesFromVotes, normalizeModel, PROVISIONAL_MATCHES, PROVISIONAL_REACHED, ratesFrom, trackOf, trackOfTask, type Authorship, type LeaseOutcome } from '../src/ratings';

describe('normalizeModel', () => {
  it('tidies case and spaces', () => expect(normalizeModel('  Claude Opus 5.5 ')).toBe('claude-opus-5.5'));
  it('keeps provider prefixes', () => expect(normalizeModel('openai/gpt-6')).toBe('openai/gpt-6'));
  it('refuses odd characters and long names', () => {
    expect(normalizeModel('model<script>')).toBeNull();
    expect(normalizeModel('x'.repeat(65))).toBeNull();
    expect(normalizeModel('   ')).toBeNull();
  });
});

describe('trackOf', () => {
  it('splits structures from steps', () => {
    expect(trackOf('s:p')).toBe('structures');
    expect(trackOf('t:p:0123456789abcdef')).toBe('steps');
    expect(trackOf('d:p:0123456789abcdef:full')).toBe('steps');
    expect(trackOf('x:p')).toBeNull();
  });
});

describe('matchesFromVotes', () => {
  const who: Record<string, Authorship> = {
    's:A': { author: 'alice', model: 'm1' },
    's:B': { author: 'bob', model: 'm2' },
    's:C': { author: 'alice', model: null },
    'd:D': { author: 'carol', model: 'm1' },
    'd:E': { author: 'dave', model: 'm1' },
  };
  const of = (id: string) => who[id] ?? null;
  it('turns a vote into a person match and a model match in its track', () => {
    const m = matchesFromVotes([{ pool: 's:p', a: 's:A', b: 's:B', winner: 's:B' }], of);
    expect(m.people).toEqual([{ track: 'structures', winner: 'bob', loser: 'alice' }]);
    expect(m.models).toEqual([{ track: 'structures', winner: 'm2', loser: 'm1' }]);
  });
  it('skips a side when both versions share the author or the model, or a model is undeclared', () => {
    const m = matchesFromVotes(
      [
        { pool: 's:p', a: 's:A', b: 's:C', winner: 's:A' }, // same author, one model undeclared
        { pool: 'd:p:0123456789abcdef:full', a: 'd:D', b: 'd:E', winner: 'd:E' }, // same model
      ],
      of,
    );
    expect(m.people).toEqual([{ track: 'steps', winner: 'dave', loser: 'carol' }]);
    expect(m.models).toEqual([]);
  });
  it('ignores versions with no known author', () => {
    expect(matchesFromVotes([{ pool: 's:p', a: 's:A', b: 's:Z', winner: 's:A' }], of)).toEqual({ people: [], models: [], agents: [] });
  });
});

describe('fitRatings', () => {
  it('is 1500 for an even record and orders by strength', () => {
    const rows = fitRatings([
      { winner: 'a', loser: 'b' },
      { winner: 'b', loser: 'a' },
      { winner: 'a', loser: 'c' },
      { winner: 'a', loser: 'c' },
      { winner: 'b', loser: 'c' },
    ]);
    expect(rows.map((r) => r.name)).toEqual(['a', 'b', 'c']);
    expect(rows[0].rating).toBeGreaterThan(rows[1].rating);
    expect(rows[2].rating).toBeLessThan(1500);
    expect(rows[0]).toMatchObject({ name: 'a', matches: 4, wins: 3 }); // beat b, lost to b, beat c twice
    expect(rows.find((r) => r.name === 'c')).toMatchObject({ matches: 3, wins: 0 });
  });
  it('does not depend on the order of the votes', () => {
    const ms = [
      { winner: 'a', loser: 'b' },
      { winner: 'a', loser: 'b' },
      { winner: 'b', loser: 'a' },
      { winner: 'c', loser: 'a' },
    ];
    const r1 = fitRatings(ms).map((r) => [r.name, Math.round(r.rating)]);
    const r2 = fitRatings([...ms].reverse()).map((r) => [r.name, Math.round(r.rating)]);
    expect(r1).toEqual(r2);
  });
  it('keeps an unbeaten player finite and marks few matches provisional', () => {
    const rows = fitRatings([{ winner: 'a', loser: 'b' }]);
    expect(Number.isFinite(rows[0].rating)).toBe(true);
    expect(rows[0].rating).toBeGreaterThan(1500);
    expect(rows[0].provisional).toBe(true);
    const many = Array.from({ length: PROVISIONAL_MATCHES }, (_, i) => ({ winner: 'a', loser: i % 2 ? 'b' : 'c' }));
    expect(fitRatings(many).find((r) => r.name === 'a')!.provisional).toBe(false);
  });
});

describe('harnesses', () => {
  const who: Record<string, Authorship> = {
    'd:A': { author: 'alice', model: 'm1', agent: 'claude-code' },
    'd:B': { author: 'bob', model: 'm2', agent: 'codex' },
    'd:C': { author: 'carol', model: 'm3', agent: 'claude-code' },
  };
  const of = (id: string) => who[id] ?? null;
  const pool = 'd:p:0123456789abcdef:full';
  it('matchesFromVotes counts harness matches', () => {
    expect(matchesFromVotes([{ pool, a: 'd:A', b: 'd:B', winner: 'd:A' }], of).agents).toEqual([{ track: 'steps', winner: 'claude-code', loser: 'codex' }]);
    expect(matchesFromVotes([{ pool, a: 'd:A', b: 'd:C', winner: 'd:A' }], of).agents).toEqual([]);
  });
  it('board rates harnesses', () => {
    expect(board([{ pool, a: 'd:A', b: 'd:B', winner: 'd:A' }], of).agents.steps[0].name).toBe('claude-code');
  });
});

describe('ratesFrom', () => {
  const lease = (status: string, failed: number, o: Partial<LeaseOutcome> = {}): LeaseOutcome => ({ type: 'draft', status, failed, submitted: status === 'submitted' || status === 'completed', model: 'm', agent: null, ...o });
  it('counts each outcome', () => {
    const r = ratesFrom([lease('completed', 0), lease('completed', 2), lease('submitted', 0), lease('released', 1), lease('expired', 0), lease('active', 0), lease('settled', 3)]);
    expect(r.models.steps[0]).toEqual({ name: 'm', taken: 6, reached: 4, passed: 3, firstTry: 2, finished: 4, completed: 2, provisional: true });
  });
  it('still counts a pass after the passed lease expired or its PR was closed', () => {
    const r = ratesFrom([lease('expired', 0, { submitted: true }), lease('released', 1, { submitted: true })]);
    expect(r.models.steps[0]).toMatchObject({ taken: 2, reached: 2, passed: 2, firstTry: 1, finished: 2, completed: 0 });
  });
  it('groups by model and by agent separately', () => {
    const r = ratesFrom([lease('completed', 0, { type: 'structure' }), lease('completed', 0, { type: 'why', model: null, agent: 'codex' })]);
    expect(r.models.structures.map((x) => x.name)).toEqual(['m']);
    expect(r.agents.structures).toEqual([]);
    expect(r.models.steps).toEqual([]);
    expect(r.agents.steps.map((x) => x.name)).toEqual(['codex']);
  });
  it('provisional clears at 10 reached, and sorts by tasks taken', () => {
    const r = ratesFrom([...Array.from({ length: PROVISIONAL_REACHED }, () => lease('completed', 0)), lease('active', 0, { model: 'z' }), lease('active', 0, { model: 'z' }), lease('active', 0, { model: 'a' })]);
    expect(r.models.steps.map((x) => [x.name, x.provisional])).toEqual([['m', false], ['z', true], ['a', true]]);
  });
  it('trackOfTask splits structures from steps', () => {
    expect([trackOfTask('structure'), trackOfTask('draft'), trackOfTask('why')]).toEqual(['structures', 'steps', 'steps']);
  });
});
