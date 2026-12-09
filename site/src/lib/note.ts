const GREEK: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', iota: 'ι', kappa: 'κ',
  lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
};
// A Greek name standing alone, or followed by a script that clearly is one (sigma_2, phi^{-m}, but not lambda_hat_n).
const GREEK_RE = new RegExp(
  String.raw`(?<![A-Za-z0-9_])(${Object.keys(GREEK).join('|')})(?=$|[^A-Za-z0-9_^]|[_^](?:[{(]|-?[0-9]|[A-Za-z](?![A-Za-z0-9_])))`,
  'g',
);
const esc = (c: string) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : c);
const isWord = (c: string | undefined) => !!c && /[A-Za-z0-9_Ͱ-Ͽ]/.test(c);
const isLetter = (c: string | undefined) => !!c && /[A-Za-zͰ-Ͽ]/.test(c);

/** The index of the bracket closing the one at `open`, or -1. */
function closing(s: string, open: number): number {
  const [o, c] = s[open] === '{' ? ['{', '}'] : ['(', ')'];
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === o) depth++;
    else if (s[i] === c && --depth === 0) return i;
  }
  return -1;
}

/**
 * A reviewer's note as HTML. Notes are plain text that often carry typed math ("M_n", "P^T", "V_{k+1}",
 * "<=", "Gamma"), with no $…$ around it, so it cannot go to KaTeX. This renders just those habits: sub-
 * and superscripts after a lone letter, a number or a closing bracket; comparisons, Greek names and sqrt as
 * symbols. Everything else, Lean names such as no_self_decider included, is kept as typed, and escaped.
 */
export function noteMathHtml(note: string): string {
  const s = note.replace(/<=/g, '≤').replace(/>=/g, '≥').replace(/!=/g, '≠').replace(/\bsqrt\(/g, '√(').replace(GREEK_RE, (g) => GREEK[g]);
  return scripts(s);
}

function scripts(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if ((ch === '_' || ch === '^') && i > 0) {
      const p = s[i - 1];
      // The base: a closing bracket, |, *, a digit, or a letter standing alone (not the end of a word or name).
      const base = /[)\]|*'0-9]/.test(p) || (isLetter(p) && !isWord(s[i - 2]));
      const script = base ? readScript(s, i + 1, ch === '^') : null;
      if (script) {
        const tag = ch === '_' ? 'sub' : 'sup';
        out += `<${tag}>${scripts(script.body)}</${tag}>`;
        i = script.end - 1;
        continue;
      }
    }
    out += esc(ch);
  }
  return out;
}

/** The script starting at `at`: {…}, (…) for superscripts, a signed number, or 1 to 3 letters/digits ending a word. */
function readScript(s: string, at: number, sup: boolean): { body: string; end: number } | null {
  const c = s[at];
  if (c === '{' || (sup && c === '(')) {
    const close = closing(s, at);
    return close > at + 1 ? { body: s.slice(at + 1, close), end: close + 1 } : null;
  }
  const num = /^-?[0-9]+/.exec(s.slice(at));
  if (num && (sup || num[0][0] !== '-')) return { body: num[0], end: at + num[0].length };
  const word = /^[A-Za-zͰ-Ͽ]{1,3}/.exec(s.slice(at));
  if (word && !isWord(s[at + word[0].length])) return { body: word[0], end: at + word[0].length };
  return null;
}

/**
 * The opening of a reviewer's note, for the "Why this is new" box: whole sentences up to `max` characters
 * (at least the first, cut at a word with "…" if that alone is too long). The note itself is never
 * reworded; the page offers the full text beside the excerpt.
 */
export function noteExcerpt(note: string, max = 280): { text: string; cut: boolean } {
  const s = note.trim().replace(/\s+/g, ' ');
  if (s.length <= max) return { text: s, cut: false };
  // A sentence ends at . ! or ? followed by a space and a capital or an opening bracket/quote;
  // so "e.g. rho" and "1.5" do not end one.
  const ends = [...s.matchAll(/[.!?](?=\s+[A-Z("'[])/g)].map((m) => m.index! + 1);
  let end = 0;
  for (const e of ends) {
    if (e > max) break;
    end = e;
  }
  if (end > 0) return { text: s.slice(0, end), cut: true };
  const cutAt = s.lastIndexOf(' ', max);
  return { text: s.slice(0, cutAt > 0 ? cutAt : max).replace(/[\s,;:]+$/, '') + '…', cut: true };
}
