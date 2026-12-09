import { describe, expect, it } from 'vitest';
import { noteExcerpt, noteMathHtml } from '../src/lib/note';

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

describe('noteMathHtml', () => {
  const h = noteMathHtml;
  it('turns typed subscripts and superscripts into sub and sup', () => {
    expect(h('M_n with P+P^T=1')).toBe('M<sub>n</sub> with P+P<sup>T</sup>=1');
    expect(h('|V_{k+1}| and 2^{s+1}')).toBe('|V<sub>k+1</sub>| and 2<sup>s+1</sup>');
    expect(h('n^-1, 2^22 and (x+y)^(n+1)')).toBe('n<sup>-1</sup>, 2<sup>22</sup> and (x+y)<sup>n+1</sup>');
    expect(h('t_ac and A_{j,k}')).toBe('t<sub>ac</sub> and A<sub>j,k</sub>');
    expect(h('(1+x)^{x_j}')).toBe('(1+x)<sup>x<sub>j</sub></sup>');
  });
  it('writes comparisons, Greek names and sqrt as symbols', () => {
    expect(h('a <= b, c >= d, e != f')).toBe('a ≤ b, c ≥ d, e ≠ f');
    expect(h('Gamma*_4 and rho=1.5 on a Pi-topology')).toBe('Γ*<sub>4</sub> and ρ=1.5 on a Π-topology');
    expect(h('phi(k) | sigma_2(k), sigma_{4j} and phi^{-m}, pi^2')).toBe('φ(k) | σ<sub>2</sub>(k), σ<sub>4j</sub> and φ<sup>-m</sup>, π<sup>2</sup>');
    expect(h('sqrt(2)')).toBe('√(2)');
  });
  it('leaves Lean names, words and file names alone', () => {
    for (const s of ['no_self_decider', 'lambda_hat_n', 'ncard_mul_prime', 'e_decide', 'alphabet', 'Lambda_n_x', 'a_b_c'])
      expect(h(s)).toBe(s);
    expect(h('y_region')).toBe('y_region');
  });
  it('escapes HTML, also inside a script', () => {
    expect(h('a<b & x^{<i>}')).toBe('a&lt;b &amp; x<sup>&lt;i&gt;</sup>');
    expect(h('<script>alert(1)</script>')).toBe('&lt;script&gt;alert(1)&lt;/script&gt;');
  });
  it('keeps unmatched braces as typed', () => {
    expect(h('x^{oops and A_')).toBe('x^{oops and A_');
  });
});
