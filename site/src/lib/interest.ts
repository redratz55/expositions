/**
 * Which proofs are most worth explaining: the "Why it ranks here" line and the home page's top five.
 * The score itself is in @expositions/schema (proof-value.ts); content.ts computes it for every proof.
 * Specs: docs/superpowers/specs/2026-12-09-interest-ranking-design.md, 2026-12-10-proof-value-scoring-design.md.
 */
import { type Attention, MOSTLY_COMPUTATION } from '@expositions/schema';
import type { ProofView } from './content';

const fmt = (n: number) => n.toLocaleString('en-US');
const plural = (n: number, one: string, many = one + 's') => `${fmt(n)} ${n === 1 ? one : many}`;

/** How well known, in words: the fame number itself is not shown. */
function fameWords(fame: number): string {
  if (fame >= 60) return 'Well known';
  if (fame >= 40) return 'Known';
  return 'Little known';
}

function details(a: Attention): string[] {
  const d: string[] = [];
  if (a.mo) d.push(plural(a.mo.score, 'vote'), plural(a.mo.views, 'view'));
  if (a.prize) d.push(`prize: ${a.prize}`);
  if (a.stars) d.push(plural(a.stars, 'star'));
  if (a.cites) d.push(plural(a.cites, 'citation'));
  return d;
}

/**
 * The parts of the score in words, e.g.
 * "Well known on MathOverflow (12 votes, 900 views) · mostly computation · deeply nested · 4 want this explained".
 */
export function rankWhy(attention: Attention | undefined, computeShare: number | null, tangleTags: string[], wants: number): string {
  const bits: string[] = [];
  if (attention) {
    const d = details(attention);
    bits.push(`${fameWords(attention.fame)}${attention.source ? ` on ${attention.source}` : ''}${d.length ? ` (${d.join(', ')})` : ''}`);
  } else bits.push("Not in LeftToSolve's catalogue");
  if (computeShare !== null && computeShare >= MOSTLY_COMPUTATION) bits.push('mostly computation');
  bits.push(...tangleTags);
  if (wants > 0) bits.push(`${fmt(wants)} ${wants === 1 ? 'wants' : 'want'} this explained`);
  return bits.join(' · ');
}

/** The n open proofs most worth explaining: highest score first, then newest, then by id. */
export function mostWorthExplaining(proofs: ProofView[], n: number): ProofView[] {
  return proofs
    .filter((p) => !p.source.withdrawn)
    .sort((a, b) => b.interest.score - a.interest.score || b.source.verdict.reviewed.localeCompare(a.source.verdict.reviewed) || a.id.localeCompare(b.id))
    .slice(0, n);
}
