import { describe, expect, it } from 'vitest';
import { BIG_GRAPH, graphHeight } from '../src/lib/graph';

describe('graphHeight', () => {
  it('keeps small graphs at 300px', () => {
    expect(graphHeight(1)).toBe(300);
    expect(graphHeight(BIG_GRAPH)).toBe(300);
  });
  it('grows with the node count, up to 640px', () => {
    expect(graphHeight(BIG_GRAPH + 8)).toBe(396);
    expect(graphHeight(420)).toBe(640);
  });
});
