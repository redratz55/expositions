import { describe, expect, it } from 'vitest';
import { noteExcerpt } from '../src/lib/note';

describe('noteExcerpt', () => {
  it('keeps a short note whole', () => {
    expect(noteExcerpt('Short and sweet.')).toEqual({ text: 'Short and sweet.', cut: false });
  });
  it('takes whole opening sentences up to the limit', () => {
    const n = 'First sentence here. Second one is a bit longer. Third would go past the limit for sure.';
    expect(noteExcerpt(n, 50)).toEqual({ text: 'First sentence here. Second one is a bit longer.', cut: true });
  });
  it('cuts one very long first sentence at a word, with an ellipsis', () => {
    const r = noteExcerpt('word '.repeat(100).trim() + '.', 40);
    expect(r.cut).toBe(true);
    expect(r.text.endsWith('…')).toBe(true);
    expect(r.text.length).toBeLessThanOrEqual(41);
    expect(r.text).not.toMatch(/ …$/);
  });
  it('does not split inside "e.g." or a decimal', () => {
    const n = 'Uses A = [1] (+) [[0,1],[1/4,0]], e.g. rho=1.5 at most. Then more text follows here to be cut.';
    expect(noteExcerpt(n, 60).text).toBe('Uses A = [1] (+) [[0,1],[1/4,0]], e.g. rho=1.5 at most.');
  });
});
