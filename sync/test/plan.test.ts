import { describe, expect, it } from 'vitest';
import type { SourceRecord } from '@expositions/schema';
import { deskCalls, planSync, type OpenReview } from '../src/plan';
import review from './fixtures/open_review.json';

const all = new Set(['opg-switching-reconstruction-of-digraphs', 'oeis-a000001', 'Erdos1.erdos_1.R1.H1']);
const rec = (id: string, withdrawn?: SourceRecord['withdrawn']): SourceRecord => ({
  id,
  upstream: { repo: 'lefttosolve2/open-math-agents', commit: 'abcdef0' },
  proofPath: `proofs/${id}.lean`,
  statementPath: `statements/${id}.lean`,
  verdict: { status: 'confirmed', pr: 1, reviewed: '2026-11-01', evidence: [] },
  license: 'Apache-2.0',
  ...(withdrawn ? { withdrawn } : {}),
});
const base = { review: review as OpenReview, ingested: {}, available: all, commit: 'bc639d2', today: '2026-12-06', max: 25 };

describe('planSync', () => {
  it('ingests confirmed whole-problem proofs, non-OEIS first', () => {
    const r = planSync(base);
    expect(r.ingest.map((s) => s.id)).toEqual(['opg-switching-reconstruction-of-digraphs', 'oeis-a000001']);
    expect(r.ingest[0].verdict).toMatchObject({ status: 'confirmed', pr: 30488 });
    expect(r.ingest[0].license).toBe('Apache-2.0');
    expect(r.ingest[0]).toMatchObject({
      upstream: { repo: 'lefttosolve2/open-math-agents', commit: 'bc639d2' },
      proofPath: 'proofs/opg-switching-reconstruction-of-digraphs.lean',
      statementPath: 'statements/opg-switching-reconstruction-of-digraphs.lean',
    });
    expect(r.ingest[0].verdict.reviewed).toBe('2026-11-28');
    expect(r.withdraw).toEqual([]);
  });
  it('skips proofs whose file is missing upstream', () => {
    expect(planSync({ ...base, available: new Set() }).ingest).toEqual([]);
  });
  it('respects max and only', () => {
    expect(planSync({ ...base, max: 1 }).ingest.map((s) => s.id)).toEqual(['opg-switching-reconstruction-of-digraphs']);
    expect(planSync({ ...base, only: 'oeis-a000001' }).ingest.map((s) => s.id)).toEqual(['oeis-a000001']);
    expect(planSync({ ...base, ingested: { 'oeis-a000001': rec('oeis-a000001') }, only: 'oeis-a000001' }).ingest).toEqual([]);
  });
  it("keeps the reviewer's note, and refreshes it on proofs already ingested", () => {
    const withNote = { ...review, confirmed: { ...review.confirmed, 'oeis-a000001': { ...review.confirmed['oeis-a000001'], note: 'Why it is new.' } } } as OpenReview;
    const r = planSync({ ...base, review: withNote, only: 'oeis-a000001' });
    expect(r.ingest[0].verdict.note).toBe('Why it is new.');
    const old = planSync({ ...base, review: withNote, ingested: { 'oeis-a000001': rec('oeis-a000001') } });
    expect(old.refresh.map((x) => [x.id, x.verdict.note])).toEqual([['oeis-a000001', 'Why it is new.']]);
    // Nothing to refresh once the note matches, or when upstream has none.
    const same = { ...rec('oeis-a000001'), verdict: { ...rec('oeis-a000001').verdict, note: 'Why it is new.' } };
    expect(planSync({ ...base, review: withNote, ingested: { 'oeis-a000001': same } }).refresh).toEqual([]);
    expect(planSync({ ...base, ingested: { 'oeis-a000001': rec('oeis-a000001') } }).refresh).toEqual([]);
  });
  it("copies LeftToSolve's fields, and refreshes them on proofs already ingested", () => {
    const fields = new Map([['oeis-a000001', ['Number Theory']]]);
    expect(planSync({ ...base, fields, only: 'oeis-a000001' }).ingest[0].fields).toEqual(['Number Theory']);
    // A proof the catalogue does not list gets no fields key.
    expect(planSync({ ...base, fields, only: 'opg-switching-reconstruction-of-digraphs' }).ingest[0]).not.toHaveProperty('fields');
    const old = planSync({ ...base, fields, ingested: { 'oeis-a000001': rec('oeis-a000001') } });
    expect(old.refresh.map((x) => [x.id, x.fields])).toEqual([['oeis-a000001', ['Number Theory']]]);
    // Unchanged: nothing to refresh. Missing from the catalogue (or the catalogue failed to load): keep what we have.
    const same = { ...rec('oeis-a000001'), fields: ['Number Theory'] };
    expect(planSync({ ...base, fields, ingested: { 'oeis-a000001': same } }).refresh).toEqual([]);
    expect(planSync({ ...base, fields: new Map(), ingested: { 'oeis-a000001': same } }).refresh).toEqual([]);
    expect(planSync({ ...base, ingested: { 'oeis-a000001': same } }).refresh).toEqual([]);
    // A recategorised problem is refreshed, keeping its note.
    const noted = { ...same, verdict: { ...same.verdict, note: 'kept' } };
    const moved = planSync({ ...base, fields: new Map([['oeis-a000001', ['Combinatorics']]]), ingested: { 'oeis-a000001': noted } });
    expect(moved.refresh.map((x) => [x.fields, x.verdict.note])).toEqual([[['Combinatorics'], 'kept']]);
  });
  it("copies LeftToSolve's attention, and refreshes it when it changes", () => {
    const attention = new Map([['oeis-a000001', { fame: 42, source: 'OEIS' }]]);
    expect(planSync({ ...base, attention, only: 'oeis-a000001' }).ingest[0].attention).toEqual({ fame: 42, source: 'OEIS' });
    expect(planSync({ ...base, attention, only: 'opg-switching-reconstruction-of-digraphs' }).ingest[0]).not.toHaveProperty('attention');
    const old = planSync({ ...base, attention, ingested: { 'oeis-a000001': rec('oeis-a000001') } });
    expect(old.refresh.map((x) => [x.id, x.attention])).toEqual([['oeis-a000001', { fame: 42, source: 'OEIS' }]]);
    const same = { ...rec('oeis-a000001'), attention: { source: 'OEIS', fame: 42 } };
    expect(planSync({ ...base, attention, ingested: { 'oeis-a000001': same } }).refresh).toEqual([]);
    const moved = planSync({ ...base, attention: new Map([['oeis-a000001', { fame: 50, source: 'OEIS' }]]), ingested: { 'oeis-a000001': same } });
    expect(moved.refresh.map((x) => x.attention?.fame)).toEqual([50]);
  });
  it('keeps attention when the catalogue drops the proof', () => {
    const same = { ...rec('oeis-a000001'), attention: { fame: 42 } };
    expect(planSync({ ...base, attention: new Map(), ingested: { 'oeis-a000001': same } }).refresh).toEqual([]);
  });
  it('counts the proofs still waiting after this run, so the workflow can start the next one', () => {
    expect(planSync({ ...base, max: 1 }).waiting).toBe(1);
    expect(planSync(base).waiting).toBe(0);
    expect(planSync({ ...base, max: 0 }).waiting).toBe(2);
  });
  it('withdraws when verdict moves to known', () => {
    const r = planSync({ ...base, ingested: { 'mo-114530': rec('mo-114530') }, available: new Set() });
    expect(r.withdraw).toEqual([{ id: 'mo-114530', reason: 'verdict changed to known' }]);
    const f = planSync({ ...base, ingested: { x: rec('x'), gone: rec('gone') }, available: new Set() });
    expect(f.withdraw).toEqual([
      { id: 'gone', reason: 'no longer confirmed' },
      { id: 'x', reason: 'verdict changed to flagged' },
    ]);
  });
  it('does not withdraw twice', () => {
    const r = planSync({ ...base, ingested: { 'mo-114530': rec('mo-114530', { reason: 'verdict changed to known', date: '2026-12-01' }) } });
    expect(r.withdraw).toEqual([]);
  });
});

describe('robustness', () => {
  it('skips malformed upstream records instead of failing the run', () => {
    const bad = {
      ...(review as OpenReview),
      confirmed: {
        ...(review as OpenReview).confirmed,
        'opg-bad-date': { pr: 1, date: '2026-11-28T10:00:00Z', evidence: [] },
        'opg-bad-evidence': { pr: 2, date: '2026-11-21', evidence: 'x' as unknown as string[] },
      },
    };
    const r = planSync({ ...base, review: bad, available: new Set([...all, 'opg-bad-date', 'opg-bad-evidence']) });
    expect(r.ingest.map((s) => s.id)).toEqual(['opg-switching-reconstruction-of-digraphs', 'oeis-a000001']);
    expect(r.skipped.map((s) => s.id).sort()).toEqual(['opg-bad-date', 'opg-bad-evidence']);
  });
});

describe('deskCalls', () => {
  it('re-sends every proof state so a lost call is retried next run', () => {
    const ingested = {
      live: rec('live'),
      gone: rec('gone', { reason: 'verdict changed to known', date: '2026-12-01' }),
    };
    const calls = deskCalls(ingested);
    expect(calls).toEqual([
      { route: '/api/admin/proofs/gone/withdraw', body: { reason: 'verdict changed to known' } },
      { route: '/api/admin/proofs/bulk', body: { proof_ids: ['live'] } },
    ]);
  });

  it('sends live proofs in batches of 1000, not one request each', () => {
    const ingested = Object.fromEntries(Array.from({ length: 2500 }, (_, i) => [`p${String(i).padStart(4, '0')}`, rec(`p${i}`)]));
    const calls = deskCalls(ingested);
    expect(calls.map((c) => (c.body as { proof_ids: string[] }).proof_ids.length)).toEqual([1000, 1000, 500]);
    expect(calls.every((c) => c.route === '/api/admin/proofs/bulk')).toBe(true);
  });
});
