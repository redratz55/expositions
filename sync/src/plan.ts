import { LICENSE, PARTIAL_PROOF_RE, UPSTREAM_REPO, type SourceRecord } from '@exposition/schema';

export type OpenReview = {
  confirmed: Record<string, { pr: number; date: string; evidence: string[] }>;
  known: Record<string, unknown>;
  flagged: Record<string, unknown>;
};

export type SyncPlan = { ingest: SourceRecord[]; withdraw: { id: string; reason: string }[] };

const isOeis = (id: string) => id.startsWith('oeis-') || id.startsWith('Oeis');

export function planSync(i: {
  review: OpenReview;
  ingested: Record<string, SourceRecord>;
  available: Set<string>;
  commit: string;
  today: string;
  max: number;
  only?: string;
}): SyncPlan {
  const confirmed = i.review.confirmed ?? {};
  const inScope = (id: string) => i.only === undefined || id === i.only;

  const candidates = Object.keys(confirmed)
    .filter((id) => inScope(id) && !(id in i.ingested) && i.available.has(id) && !PARTIAL_PROOF_RE.test(id))
    .sort((a, b) => {
      const o = Number(isOeis(a)) - Number(isOeis(b));
      if (o) return o;
      const d = confirmed[a].date.localeCompare(confirmed[b].date);
      if (d) return d;
      return a < b ? -1 : a > b ? 1 : 0;
    })
    .slice(0, Math.max(0, i.max));

  const ingest: SourceRecord[] = candidates.map((id) => {
    const v = confirmed[id];
    return {
      id,
      upstream: { repo: UPSTREAM_REPO, commit: i.commit },
      proofPath: `proofs/${id}.lean`,
      statementPath: `statements/${id}.lean`,
      verdict: { status: 'confirmed', pr: v.pr, reviewed: v.date, evidence: [...new Set(v.evidence ?? [])] },
      license: LICENSE,
    };
  });

  const withdraw = Object.keys(i.ingested)
    .filter((id) => inScope(id) && !i.ingested[id].withdrawn && !(id in confirmed))
    .sort()
    .map((id) => ({
      id,
      reason: id in (i.review.known ?? {})
        ? 'verdict changed to known'
        : id in (i.review.flagged ?? {})
          ? 'verdict changed to flagged'
          : 'no longer confirmed',
    }));

  return { ingest, withdraw };
}
