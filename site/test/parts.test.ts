import { describe, expect, it } from 'vitest';
import { groupParts, partGraph } from '../src/lib/parts';

const part: Record<string, string | undefined> = { a: 'Setup', b: 'Bounds', c: 'Setup', d: 'Bounds' };

describe('groupParts', () => {
  it('is null when no step has a part', () => {
    expect(groupParts(['a', 'b'], () => undefined)).toBeNull();
  });
  it('groups steps by part, parts in order of their first step, steps in their own order', () => {
    expect(groupParts(['a', 'b', 'c', 'd'], (id) => part[id])).toEqual([
      { no: 1, title: 'Setup', ids: ['a', 'c'] },
      { no: 2, title: 'Bounds', ids: ['b', 'd'] },
    ]);
  });
});

describe('partGraph', () => {
  const groups = groupParts(['a', 'b', 'c', 'd'], (id) => part[id])!;
  const deps: Record<string, string[]> = { b: ['a'], d: ['c', 'b'], a: [], c: ['a'], r: ['d', 'a'] };
  const g = partGraph(groups, deps, 'r', (id) => id !== 'd');
  it('has one node per part plus the theorem', () => {
    expect(g.root).toBe('r');
    expect(g.nodes.map((n) => n.id)).toEqual(['part-1', 'part-2', 'r']);
  });
  it('joins parts when a step of one uses a step of the other, never a part to itself', () => {
    const by = Object.fromEntries(g.nodes.map((n) => [n.id, n]));
    expect(by['part-1'].deps).toEqual([]);
    expect(by['part-2'].deps).toEqual(['part-1']);
    expect(by.r.deps).toEqual(['part-1', 'part-2']);
  });
  it('labels, links and fills each part', () => {
    const p2 = g.nodes.find((n) => n.id === 'part-2')!;
    expect(p2).toMatchObject({ label: 'Part 2', href: '#part-2', drafted: false, hover: 'Part 2: Bounds (2 steps, 1 explained)' });
    expect(g.nodes.find((n) => n.id === 'part-1')!.drafted).toBe(true);
    expect(g.nodes.find((n) => n.id === 'r')).toMatchObject({ label: 'Theorem', href: '#step-r', drafted: true });
  });
});
