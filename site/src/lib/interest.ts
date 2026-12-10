/**
 * Which proofs are most worth explaining: the "Why it ranks here" line and the owner's Featured list.
 * The score itself is in @expositions/schema (proof-value.ts); content.ts computes it for every proof.
 * Specs: docs/superpowers/specs/2026-12-09-interest-ranking-design.md, 2026-12-10-proof-value-scoring-design.md.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { type Attention, Featured, MOSTLY_COMPUTATION } from '@expositions/schema';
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

/**
 * content/featured.json: the owner's picks, in file order. Unknown and withdrawn ids are skipped with a warning;
 * a missing file means no Featured section, a malformed one is warned about and ignored.
 */
export function loadFeatured(contentDir: string, proofs: ProofView[]): { proof: ProofView; note?: string }[] {
  const file = path.join(contentDir, 'featured.json');
  if (!existsSync(file)) return [];
  let parsed;
  try {
    parsed = Featured.safeParse(JSON.parse(readFileSync(file, 'utf8')));
  } catch (e) {
    console.warn(`featured: content/featured.json is not valid JSON (${(e as Error).message}); no Featured section`);
    return [];
  }
  if (!parsed.success) {
    console.warn(`featured: content/featured.json is malformed (${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}); no Featured section`);
    return [];
  }
  const byId = new Map(proofs.map((p) => [p.id, p]));
  const out: { proof: ProofView; note?: string }[] = [];
  for (const f of parsed.data.featured) {
    const p = byId.get(f.id);
    if (!p) console.warn(`featured: ${f.id} is not a proof on the site; skipped`);
    else if (p.source.withdrawn) console.warn(`featured: ${f.id} is withdrawn; skipped`);
    else out.push({ proof: p, ...(f.note ? { note: f.note } : {}) });
  }
  return out;
}
