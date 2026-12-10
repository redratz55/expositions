import { describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { declarationsToSend, nextFailure, pickProofs, planBatch, selectArtifacts, type FailureRecord } from '../src/extract-plan';

const today = '2026-12-06';
const fail = (attempts: number, date: string): FailureRecord => ({ attempts, lastExit: 1, lastLog: 'x', upstreamCommit: 'abc1234', date });
const p = (id: string, over: Partial<Parameters<typeof pickProofs>[0][number]> = {}) => ({
  id, hasSource: true, withdrawn: false, hasDeclarations: false, failure: null, ...over,
});

describe('pickProofs', () => {
  it('picks proofs without declarations', () => {
    expect(pickProofs([p('b'), p('a'), p('c', { hasDeclarations: true }), p('d', { hasSource: false })], today, 5)).toEqual(['a', 'b']);
  });
  it('skips withdrawn and frozen-out proofs', () => {
    expect(pickProofs([p('a', { withdrawn: true }), p('b', { failure: fail(3, '2026-11-01') })], today, 5)).toEqual([]);
  });
  it('retries a failure at most once per day', () => {
    expect(pickProofs([p('a', { failure: fail(1, today) }), p('b', { failure: fail(2, '2026-12-05') })], today, 5)).toEqual(['b']);
  });
  it('caps the batch', () => {
    expect(pickProofs(['e', 'd', 'c', 'b', 'a'].map((id) => p(id)), today, 2)).toEqual(['a', 'b']);
  });
});

describe('planBatch', () => {
  it('takes ten proofs a run and says whether more are waiting', () => {
    const many = Array.from({ length: 12 }, (_, i) => p('p' + String(i).padStart(2, '0')));
    expect(planBatch(many, today)).toEqual({ ids: many.slice(0, 10).map((x) => x.id), more: true });
    expect(planBatch(many.slice(0, 10), today)).toEqual({ ids: many.slice(0, 10).map((x) => x.id), more: false });
  });
  it('does not count proofs that already failed today as waiting', () => {
    const ps = [...Array.from({ length: 10 }, (_, i) => p('a' + i)), p('z', { failure: fail(1, today) })];
    expect(planBatch(ps, today).more).toBe(false);
  });
});

describe('nextFailure', () => {
  it('starts at one attempt', () => {
    expect(nextFailure(null, 2, 'rejected', 'abc1234', today)).toEqual({ attempts: 1, lastExit: 2, lastLog: 'rejected', upstreamCommit: 'abc1234', date: today });
  });
  it('increments attempts and truncates the log to 4000 characters', () => {
    const n = nextFailure(fail(2, '2026-12-05'), 1, 'y'.repeat(5000), 'def5678', today);
    expect(n.attempts).toBe(3);
    expect(n.lastLog).toHaveLength(4000);
    expect(n.lastLog.endsWith('y')).toBe(true);
  });
});

describe('selectArtifacts', () => {
  const setup = () => {
    const root = mkdtempSync(path.join(tmpdir(), 'sel-'));
    const proofs = path.join(root, 'proofs');
    const art = path.join(root, 'art');
    for (const id of ['x', 'y', 'z']) {
      mkdirSync(path.join(proofs, id), { recursive: true });
      writeFileSync(path.join(proofs, id, 'source.json'), '{}');
    }
    writeFileSync(path.join(proofs, 'z', 'declarations.json'), '{}');
    mkdirSync(path.join(art, 'extract-x'), { recursive: true });
    mkdirSync(path.join(art, 'extract-z'), { recursive: true });
    writeFileSync(path.join(art, 'extract-x', 'x.json'), '{}');
    writeFileSync(path.join(art, 'extract-x', 'y.json'), '{}'); // x's run wrote y's output
    writeFileSync(path.join(art, 'extract-z', 'z.json'), '{}');
    return { proofs, art };
  };
  it("takes only each planned proof's own file from its own artifact", () => {
    const { proofs, art } = setup();
    expect(selectArtifacts(art, ['x', 'y'], proofs)).toEqual([{ id: 'x', file: path.join(art, 'extract-x', 'x.json'), failed: false }]);
  });
  it('never replaces existing declarations', () => {
    const { proofs, art } = setup();
    expect(selectArtifacts(art, ['z'], proofs)).toEqual([]);
  });
  it('prefers the failure record when both exist', () => {
    const { proofs, art } = setup();
    writeFileSync(path.join(art, 'extract-x', 'x.failed.json'), '{}');
    expect(selectArtifacts(art, ['x'], proofs)).toEqual([{ id: 'x', file: path.join(art, 'extract-x', 'x.failed.json'), failed: true }]);
  });
});

describe('declarationsToSend', () => {
  it('sends only proofs with declarations that the desk is still waiting for', () => {
    const states = [p('a', { hasDeclarations: true }), p('b', { hasDeclarations: true }), p('c'), p('d', { hasDeclarations: true, withdrawn: true })];
    expect(declarationsToSend(states, new Set(['a', 'c', 'd', 'unknown']))).toEqual(['a']);
  });
  it('sends nothing when the desk waits for nothing', () => {
    expect(declarationsToSend([p('a', { hasDeclarations: true })], new Set())).toEqual([]);
  });
});
