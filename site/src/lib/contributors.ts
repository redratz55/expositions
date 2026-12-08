/** Who wrote what, from the content, and how a version's rating reads (docs/superpowers/specs/2026-12-08-ratings-design.md). */
import type { ProofView } from './content';

export type Contribution = { user: string; structures: number; explanations: number; leading: number };

/** Per GitHub account: structures proposed, explanations and summaries written, and how many of those readers see first. */
export function contributions(proofs: ProofView[]): Contribution[] {
  const rows = new Map<string, Contribution>();
  const row = (user: string) => rows.get(user) ?? rows.set(user, { user, structures: 0, explanations: 0, leading: 0 }).get(user)!;
  for (const p of proofs) {
    for (const s of p.structures) {
      row(s.author).structures++;
      if (s.leading) row(s.author).leading++;
    }
    for (const levels of Object.values(p.drafts))
      for (const d of Object.values(levels)) {
        if (!d) continue;
        for (const v of d.all) row(v.author).explanations++;
        row(d.leading.author).leading++;
      }
  }
  return [...rows.values()].sort((a, b) => b.structures + b.explanations - (a.structures + a.explanations) || a.user.localeCompare(b.user));
}

export type VersionRating = { rating: number; votes: number };

/** "rated 1,532 · 12 votes", or nothing before the first vote. */
export function ratedText(r: VersionRating | undefined): string {
  if (!r || r.votes === 0) return '';
  return `rated ${Math.round(r.rating).toLocaleString('en-US')} · ${r.votes} vote${r.votes === 1 ? '' : 's'}`;
}
