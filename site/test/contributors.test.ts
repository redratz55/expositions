import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadProofs } from '../src/lib/content';
import { contributions, provenance, ratedText } from '../src/lib/contributors';

const FIXTURE = path.join(__dirname, 'fixtures', 'content');

describe('contributions', () => {
  it('counts structures and explanations per person, leaving out withdrawn proofs', async () => {
    const rows = contributions((await loadProofs(FIXTURE, async () => 0)).filter((p) => !p.source.withdrawn));
    const by = Object.fromEntries(rows.map((r) => [r.user, r]));
    expect(by.alice).toMatchObject({ structures: 2, explanations: 2 });
    expect(by.bob).toMatchObject({ structures: 1, explanations: 1 });
    expect(by.dave).toMatchObject({ structures: 0, explanations: 2 });
    expect(by.alice.leading).toBeGreaterThanOrEqual(1);
    // Sorted by everything they wrote, most first.
    const total = (r: (typeof rows)[number]) => r.structures + r.explanations;
    expect(rows.map(total)).toEqual([...rows.map(total)].sort((a, b) => b - a));
  });
});

describe('ratedText', () => {
  it('says nothing until a version has votes', () => {
    expect(ratedText(undefined)).toBe('');
    expect(ratedText({ rating: 1500, votes: 0 })).toBe('');
  });
  it('rounds the rating and counts votes', () => {
    expect(ratedText({ rating: 1531.6, votes: 1 })).toBe('rated 1,532 · 1 vote');
    expect(ratedText({ rating: 1488.2, votes: 12 })).toBe('rated 1,488 · 12 votes');
  });
});

describe('provenance', () => {
  const verified = { by: 'Ada Lovelace', date: '2026-12-08', structure: 'Lstructure0001', versions: { 'k/full': 'Ldraft0000001', 'k/title': 'Lstructure0001' } };
  it('marks agent work as an AI draft, naming the declared model', () => {
    expect(provenance('Lother0000001', null, { Lother0000001: 'claude-opus-5-5' })).toEqual({ checked: false, text: 'AI draft · claude-opus-5-5 · not checked by a person' });
  });
  it('leaves the model out when the agent did not declare one', () => {
    expect(provenance('Lother0000001', verified, {})).toEqual({ checked: false, text: 'AI draft · not checked by a person' });
  });
  it('shows who checked a version recorded by the verify workflow, structure or explanation', () => {
    expect(provenance('Ldraft0000001', verified, { Ldraft0000001: 'm' })).toEqual({ checked: true, text: '✓ Checked by Ada Lovelace · 8 Dec 2026' });
    expect(provenance('Lstructure0001', verified, {}).checked).toBe(true);
  });
});
