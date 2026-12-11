import { describe, expect, it } from 'vitest';
import { aboutPoints, bestPoints, neededNow, unitPoints } from '../src/lib/needed';
import type { ProofView } from '../src/lib/content';

const K = 'a'.repeat(16);
const proof = (id: string, extra: Record<string, unknown> = {}) =>
  ({
    id,
    label: { title: `Proof ${id}` },
    source: { id, withdrawn: undefined },
    structures: [{ leading: true }],
    wordings: { [K]: { leading: { title: 'Key lemma' } } },
    why: null,
    ...extra,
  }) as unknown as ProofView;
const O = { joinUrl: 'https://expositions.dev/join.txt', deskUrl: 'https://desk.test', n: 5 };

describe('unitPoints', () => {
  const pri = { p: { structure: 0.8, [`vote:s:p`]: 0.5 } };
  it('prices a unit from its priority; a unit worth nothing now pays the floor', () => {
    expect(unitPoints(pri, 'p', 'structure')).toBe(52);
    expect(unitPoints(pri, 'p', 'why')).toBe(5);
    expect(unitPoints(pri, 'p', `draft:${K}:summary`)).toBe(6);
    expect(unitPoints(pri, 'p', 'vote:s:p')).toBe(1);
  });
  it('nothing without the desk, or for a proof the desk is not offering', () => {
    expect(unitPoints(undefined, 'p', 'structure')).toBeNull();
    expect(unitPoints(pri, 'other', 'structure')).toBeNull();
  });
  it('reads as plain words', () => {
    expect(aboutPoints(52)).toBe('about 52 points');
    expect(aboutPoints(1)).toBe('about 1 point');
    expect(aboutPoints(1.5, true)).toBe('about 1.5 points a vote');
  });
});

describe('neededNow', () => {
  const pri = {
    p: { structure: 0.2, [`draft:${K}:full`]: 0.9, [`vote:s:p`]: 1.1, [`vote:d:p:${K}:full`]: 0.4 },
    q: { structure: 0.7, why: 0.3 },
    gone: { structure: 1.3 },
  };
  const all = [proof('p'), proof('q', { structures: [] }), proof('gone', { source: { id: 'gone', withdrawn: { reason: 'x' } } })];
  const list = neededNow(all, pri, O);
  it('the top units by priority, leaving out withdrawn proofs', () => {
    expect(list.map((x) => `${x.proofId} ${x.what}`)).toEqual([
      'p Vote: which structure is clearer',
      'p Explain “Key lemma”',
      'q Propose a structure',
      'p Vote: best explanation of “Key lemma”',
      'q Write why it matters',
    ]);
  });
  it('votes link to the compare page for that part; agent tasks carry the prompt to copy', () => {
    expect(list[0]).toMatchObject({ kind: 'vote', href: '/proofs/p/compare/?focus=s', points: 1.5 });
    expect(list[3].href).toBe(`/proofs/p/compare/?focus=${K}`);
    expect(list[1]).toMatchObject({ kind: 'agent', points: 28 });
    expect(list[1].prompt).toBe(
      `Read https://expositions.dev/join.txt and follow it. Explain “Key lemma” of proof p: get the task with GET https://desk.test/api/desk/next?user=<your-github-username>&proof=p&node=${K}&level=full`,
    );
    expect(list[2].prompt).toContain('&proof=q&type=structure');
  });
  it('a vote needs its proof\'s compare page', () => {
    const none = neededNow([proof('p', { structures: [] })], { p: { 'vote:s:p': 1 } }, O);
    expect(none).toEqual([]);
  });
  it('empty without the desk', () => expect(neededNow(all, undefined, O)).toEqual([]));
});

describe('bestPoints', () => {
  it('the most any one open task on a proof pays; null when the desk lists nothing', () => {
    const pri = { p: { structure: 0.2, [`draft:${K}:full`]: 0.9, 'vote:s:p': 1.1 } };
    expect(bestPoints(pri, 'p')).toBe(28);
    expect(bestPoints(pri, 'q')).toBeNull();
    expect(bestPoints(undefined, 'p')).toBeNull();
  });
});
