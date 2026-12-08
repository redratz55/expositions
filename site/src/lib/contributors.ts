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

/**
 * The badge on a structure or explanation: every version is an AI draft (agents write them all) until the
 * owner's verify workflow records it in verified.json as checked by a person. The model is the one the agent
 * declared on its lease, from the desk's board.
 */
export function provenance(
  leaseId: string,
  verified: { by: string; date: string; structure: string; versions: Record<string, string> } | null,
  leaseModels: Record<string, string>,
): { checked: boolean; text: string } {
  if (verified && (verified.structure === leaseId || Object.values(verified.versions).includes(leaseId))) {
    const date = new Date(verified.date + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    return { checked: true, text: `✓ Checked by ${verified.by} · ${date}` };
  }
  const model = leaseModels[leaseId];
  return { checked: false, text: `AI draft · ${model ? `${model} · ` : ''}not checked by a person` };
}

export type VersionRating = { rating: number; votes: number };

/** "rated 1,532 · 12 votes", or nothing before the first vote. */
export function ratedText(r: VersionRating | undefined): string {
  if (!r || r.votes === 0) return '';
  return `rated ${Math.round(r.rating).toLocaleString('en-US')} · ${r.votes} vote${r.votes === 1 ? '' : 's'}`;
}
