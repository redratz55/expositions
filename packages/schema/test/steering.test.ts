import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  agingBonus, baseOf, calibrationWeight, continuity, diminishing, draftValue, enabledCategories, exploreSlots, FEATURES,
  isEnabled, leadProbabilities, pickTopK, priority, progress, proofUnits, quote, seededRandom, servingScore, settleQ,
  softCapped, stageShare, structureValue, transitiveDependents, unblocking, uncertainty, voteValue, whyValue, wipMax,
  verifyValue, roundtripValue, quizValue, signoffValue, flagReviewValue, pointsFor, type ProofState,
} from '../src/steering';

const ON = { verify: true };
const OFF = { verify: false };

describe('features', () => {
  it('verification is off until that task type exists', () => expect(FEATURES.verify).toBe(false));
  it('verify-family types are disabled while off', () => {
    for (const t of ['verify', 'roundtrip', 'quiz', 'signoff', 'flag', 'flag_review', 'gold'] as const) {
      expect(isEnabled(t, OFF)).toBe(false);
      expect(isEnabled(t, ON)).toBe(true);
    }
    for (const t of ['structure', 'draft', 'why', 'vote'] as const) expect(isEnabled(t, OFF)).toBe(true);
  });
  it('only enabled point categories are listed', () => {
    expect(enabledCategories(OFF)).toEqual(['structuring', 'explaining', 'voting']);
    expect(enabledCategories(ON)).toEqual(['structuring', 'explaining', 'verifying', 'reviewing', 'voting']);
  });
});

describe('settleQ', () => {
  it('is ½ for a fresh pool and grows with a lead', () => {
    expect(settleQ(0, 0)).toBeCloseTo(0.5);
    expect(settleQ(2, 0)).toBeCloseTo(0.875);
    expect(settleQ(3, 0)).toBeCloseTo(0.9375);
    expect(settleQ(4, 1)).toBeLessThan(0.9);
    expect(settleQ(5, 1)).toBeGreaterThanOrEqual(0.9);
  });
  it('uncertainty is 1 fresh and falls as the order becomes certain', () => {
    expect(uncertainty(0.5)).toBe(1);
    expect(uncertainty(1)).toBe(0);
    expect(uncertainty(0)).toBe(0);
  });
});

describe('marginal values', () => {
  it('structure: 1, then decays with coverage, then 0', () => {
    expect(structureValue(0, 0)).toBe(1);
    expect(structureValue(1, 0)).toBeCloseTo(0.35);
    expect(structureValue(1, 1)).toBeCloseTo(0.35 * 0.3);
    expect(structureValue(2, 0)).toBe(0);
  });
  it('draft: diminishing per existing draft, summary weighted 0.7', () => {
    expect([0, 1, 2, 3].map((n) => draftValue('full', n))).toEqual([1, 0.4, 0.1, 0]);
    expect(draftValue('summary', 0)).toBeCloseTo(0.7);
  });
  it('vote: needs two items, falls with votes and certainty; structure pool boosted', () => {
    expect(voteValue({ items: 1, q: 0.5, n: 0, structurePool: false })).toBe(0);
    expect(voteValue({ items: 2, q: 0.5, n: 0, structurePool: false })).toBe(1);
    expect(voteValue({ items: 2, q: 0.5, n: 15, structurePool: false })).toBe(0);
    expect(voteValue({ items: 2, q: 0.75, n: 5, structurePool: false })).toBeCloseTo(0.5 * (1 - 5 / 15));
    expect(voteValue({ items: 2, q: 0.75, n: 5, structurePool: true })).toBeCloseTo(1.5 * 0.5 * (1 - 5 / 15));
    expect(voteValue({ items: 2, q: 0.5, n: 0, structurePool: true })).toBe(1);
  });
  it('why: only once a structure exists and no note yet', () => {
    expect(whyValue(false, 0)).toBe(0);
    expect(whyValue(true, 0)).toBe(0.6);
    expect(whyValue(true, 1)).toBe(0);
  });
  it('verify-family values are 0 while verification is off', () => {
    expect(verifyValue({ contender: true, picks: 0, passingLeader: false }, OFF)).toBe(0);
    expect(verifyValue({ contender: true, picks: 0, passingLeader: false }, ON)).toBe(1);
    expect(verifyValue({ contender: true, picks: 3, passingLeader: true }, ON)).toBe(0.2);
    expect(verifyValue({ contender: false, picks: 0, passingLeader: false }, ON)).toBe(0);
    expect(roundtripValue({ fullLeader: true, passes: 0 }, OFF)).toBe(0);
    expect(roundtripValue({ fullLeader: true, passes: 0 }, ON)).toBe(0.8);
    expect(quizValue({ flagged: true }, OFF)).toBe(0);
    expect(quizValue({ flagged: false }, ON)).toBe(0.15);
    expect(signoffValue({ passing: true, leadsSettled: true }, OFF)).toBe(0);
    expect(signoffValue({ passing: true, leadsSettled: true }, ON)).toBe(1);
    expect(flagReviewValue({ open: true }, OFF)).toBe(0);
    expect(flagReviewValue({ open: true }, ON)).toBe(1);
  });
});

describe('unblocking and survival', () => {
  const nodes = [
    { key: 'root', deps: ['a', 'b'] },
    { key: 'a', deps: ['c'] },
    { key: 'b', deps: ['c'] },
    { key: 'c', deps: [] },
  ];
  it('counts nodes that transitively wait on each node', () => {
    const d = transitiveDependents(nodes);
    expect(d.get('c')).toBe(3);
    expect(d.get('a')).toBe(1);
    expect(d.get('root')).toBe(0);
  });
  it('g runs from 0.75 to 1', () => {
    expect(unblocking(0, 4)).toBe(0.75);
    expect(unblocking(4, 4)).toBe(1);
    expect(unblocking(0, 0)).toBe(1);
  });
  it('lead probabilities follow the Elo scale and sum to 1', () => {
    expect(leadProbabilities([1500, 1500])).toEqual([0.5, 0.5]);
    const [a, b] = leadProbabilities([1900, 1500]);
    expect(a).toBeCloseTo(10 / 11);
    expect(a + b).toBeCloseTo(1);
    expect(leadProbabilities([])).toEqual([]);
  });
});

describe('progress and priority', () => {
  it('renormalises over the enabled stages', () => {
    expect(progress({ structure: 1, drafts: 1, ranking: 1 }, OFF)).toBeCloseTo(1);
    expect(progress({ structure: 1, drafts: 1, ranking: 1 }, ON)).toBeCloseTo(0.6);
    expect(progress({ structure: 1, drafts: 0, ranking: 0 }, OFF)).toBeCloseTo(0.25);
  });
  it('π = I/100 × m × g × σ × (1 + 0.3 M), within [0, 1.3]', () => {
    expect(priority({ interest: 50, m: 1 })).toBeCloseTo(0.5);
    expect(priority({ interest: 100, m: 1, progress: 1 })).toBeCloseTo(1.3);
    expect(priority({ interest: 80, m: 0.5, g: 0.75, sigma: 0.5, progress: 0.5 })).toBeCloseTo(0.8 * 0.5 * 0.75 * 0.5 * 1.15);
    expect(priority({ interest: 500, m: 5, g: 2, sigma: 2, progress: 3 })).toBeLessThanOrEqual(1.3);
    expect(priority({ interest: -5, m: 1 })).toBe(0);
    expect(continuity(1)).toBeCloseTo(1.3);
  });
});

describe('serving', () => {
  it('aging rises to 0.15 over 72 hours', () => {
    expect(agingBonus(0)).toBe(0);
    expect(agingBonus(36)).toBeCloseTo(0.075);
    expect(agingBonus(500)).toBeCloseTo(0.15);
  });
  it('s adds aging for started proofs and discounts unstarted ones when WIP is full', () => {
    expect(servingScore({ pi: 0.4, started: true, mainWipFull: true, hoursSinceMerge: 72 })).toBeCloseTo(0.55);
    expect(servingScore({ pi: 0.4, started: false, mainWipFull: true, hoursSinceMerge: 0 })).toBeCloseTo(0.12);
    expect(servingScore({ pi: 0.4, started: false, mainWipFull: false, hoursSinceMerge: 0 })).toBeCloseTo(0.4);
  });
  it('WIP limit from throughput, 10 before a week of data', () => {
    expect(wipMax({ mergedLast7d: 1000, daysOfData: 3 })).toBe(10);
    expect(wipMax({ mergedLast7d: 7 * 20, daysOfData: 30 })).toBe(Math.ceil((20 * 14) / 50));
    expect(wipMax({ mergedLast7d: 0, daysOfData: 30 })).toBe(5);
    expect(wipMax({ mergedLast7d: 1e6, daysOfData: 30 })).toBe(200);
    expect(exploreSlots(10)).toBe(2);
    expect(exploreSlots(5)).toBe(1);
  });
  it('top-k sampling is deterministic for a seed and stays in the top 5', () => {
    const c = [0.1, 0.9, 0.5, 0.3, 0.8, 0.7, 0.2].map((s) => ({ s }));
    const a = pickTopK(c, seededRandom('seed-1'));
    expect(pickTopK(c, seededRandom('seed-1'))).toBe(a);
    const seen = new Set<number>();
    for (let i = 0; i < 300; i++) seen.add(pickTopK(c, seededRandom(`s${i}`))!);
    expect([...seen].sort()).toEqual([1, 2, 3, 4, 5]);
    expect(pickTopK([], seededRandom('x'))).toBeNull();
    expect(pickTopK([{ s: 0 }], seededRandom('x'))).toBeNull();
  });
});

describe('points', () => {
  it('quote stays within 0.5·B and 1.8·B', () => {
    expect(quote(40, 0)).toBe(20);
    expect(quote(40, 1.3)).toBe(72);
    expect(quote(20, 0.5)).toBe(20);
    expect(quote(20, 5)).toBe(36);
    expect(quote(20, -1)).toBe(10);
  });
  it('bases', () => {
    expect(baseOf('structure')).toBe(40);
    expect(baseOf('draft', 'full')).toBe(20);
    expect(baseOf('draft', 'summary')).toBe(12);
    expect(baseOf('vote')).toBe(2);
  });
  it('payment stages; the passing stage waits for verification', () => {
    expect(stageShare('structure', 'merge', OFF)).toBe(0.3);
    expect(stageShare('structure', 'lead', OFF)).toBe(0.7);
    expect(stageShare('draft', 'passing', OFF)).toBe(0);
    expect(stageShare('draft', 'passing', ON)).toBe(0.35);
    expect(stageShare('draft', 'runner_up', OFF)).toBe(0.15);
    expect(stageShare('why', 'merge', OFF)).toBe(0.5);
    expect(stageShare('vote', 'complete', OFF)).toBe(1);
    expect(stageShare('why', 'passing', ON)).toBe(0);
  });
  it('calibration weight', () => {
    expect(calibrationWeight(0, 0)).toBe(0.5);
    expect(calibrationWeight(10, 9)).toBeCloseTo(1);
    expect(calibrationWeight(10, 7)).toBeCloseTo(0.5);
    expect(calibrationWeight(10, 5)).toBe(0.1);
  });
  it('diminishing returns and the daily soft cap', () => {
    expect(diminishing(1)).toBe(1);
    expect(diminishing(2)).toBeCloseTo(0.8);
    expect(diminishing(50)).toBe(0.2);
    expect(softCapped(0, 10)).toBe(10);
    expect(softCapped(195, 10)).toBe(7.5);
    expect(softCapped(300, 10)).toBe(5);
  });
});

describe('proofUnits', () => {
  // Two live structures; node k1 shared, k2 only in the weaker rival. The leader has k1 (root) and k0.
  const state: ProofState = {
    id: 'p',
    structures: [
      { id: 'S1', rootKey: 'k1', rating: 1700, nodes: [{ key: 'k1', deps: ['k0'] }, { key: 'k0', deps: [] }] },
      { id: 'S2', rootKey: 'k1', rating: 1500, nodes: [{ key: 'k1', deps: ['k2'] }, { key: 'k2', deps: [] }] },
    ],
    drafts: { 'k0:full': 1 },
    whys: 0,
    pools: {},
  };
  const units = proofUnits(state, 80, OFF);
  const by = (id: string) => units.find((u) => u.unit === id)!;
  it('lists structure, drafts of every live key, why and votes', () => {
    expect(units.map((u) => u.unit).sort()).toEqual(['draft:k0:full', 'draft:k1:full', 'draft:k2:full', 'structure', 'why'].sort());
  });
  it('gives the rival-only key lower survival, shared keys full survival', () => {
    expect(by('draft:k1:full').sigma).toBeCloseTo(1);
    expect(by('draft:k2:full').sigma).toBeLessThan(0.5);
    expect(by('draft:k2:full').pi).toBeLessThan(by('draft:k1:full').pi);
  });
  it('a second draft is worth less than a first', () => {
    expect(by('draft:k0:full').m).toBeCloseTo(0.4);
    expect(by('draft:k1:full').m).toBe(1);
  });
  it('structure value is 0 with two live structures', () => expect(by('structure').m).toBe(0));
  it('offers a summary only once the root has a full draft', () => {
    const s = proofUnits({ ...state, drafts: { 'k1:full': 1 } }, 80, OFF);
    expect(s.find((u) => u.unit === 'draft:k1:summary')?.m).toBeCloseTo(0.7);
  });
  it('an untouched proof is all structure', () => {
    const u = proofUnits({ id: 'q', structures: [], drafts: {}, whys: 0, pools: {} }, 50, OFF);
    expect(u.map((x) => [x.unit, x.m])).toEqual([['structure', 1], ['why', 0]]);
  });
  it('vote units carry pool value; structure pool boosted', () => {
    const v = proofUnits({ ...state, pools: { 's:p': { items: 2, votes: 0, w: 0, l: 0 }, 'd:p:k0:full': { items: 2, votes: 0, w: 0, l: 0 } } }, 80, OFF);
    expect(v.find((u) => u.unit === 'vote:s:p')!.m).toBe(1);
    expect(v.find((u) => u.unit === 'vote:d:p:k0:full')!.m).toBe(1);
  });
  it('π is always within [0, 1.3]', () => {
    for (const u of units) expect(u.pi).toBeGreaterThanOrEqual(0), expect(u.pi).toBeLessThanOrEqual(1.3);
  });
});

describe('firewall', () => {
  it('ratings and votes never import the steering module', () => {
    for (const f of ['ratings.ts', 'votes.ts']) {
      const src = readFileSync(path.join(__dirname, '../src', f), 'utf8');
      expect(src).not.toMatch(/steering/);
    }
  });
});

describe('pointsFor', () => {
  it('agent tasks: the quote; votes: what a person earns (quote × w)', () => {
    expect(pointsFor('structure', null, 0.8)).toBe(52);
    expect(pointsFor('draft', 'summary', 0)).toBe(6);
    expect(pointsFor('vote', null, 0.5)).toBe(1);
    expect(pointsFor('vote', null, 1.3)).toBe(2);
  });
});
