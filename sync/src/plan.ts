import { type Attention, LICENSE, PARTIAL_PROOF_RE, SourceRecord, UPSTREAM_REPO } from '@expositions/schema';
import { sameAttention } from './attention';
import { sameFields } from './fields';

export type OpenReview = {
  confirmed: Record<string, { pr: number; date: string; evidence: string[]; note?: unknown }>;
  known: Record<string, unknown>;
  flagged: Record<string, unknown>;
};

export type SyncPlan = {
  ingest: SourceRecord[];
  withdraw: { id: string; reason: string }[];
  /** Upstream records that do not fit the schema; logged and retried on later runs. */
  skipped: { id: string; error: string }[];
  /** Ingested proofs whose reviewer note, fields or attention changed upstream (or were never copied): rewritten source.json. */
  refresh: SourceRecord[];
  /** New proofs left for later runs because of max. */
  waiting: number;
};

const isOeis = (id: string) => id.startsWith('oeis-') || id.startsWith('Oeis');

export function planSync(i: {
  review: OpenReview;
  ingested: Record<string, SourceRecord>;
  available: Set<string>;
  commit: string;
  today: string;
  max: number;
  only?: string;
  /** Problem id → fields, from LeftToSolve's catalogue (see fields.ts). A proof it does not list keeps what it has. */
  fields?: Map<string, string[]>;
  /** Problem id → attention, from LeftToSolve's catalogue (see attention.ts). A proof it does not list keeps what it has. */
  attention?: Map<string, Attention>;
}): SyncPlan {
  const confirmed = i.review.confirmed ?? {};
  const inScope = (id: string) => i.only === undefined || id === i.only;

  const skipped: SyncPlan['skipped'] = [];
  const noteOf = (id: string) => {
    const n = confirmed[id]?.note;
    return typeof n === 'string' && n.trim() ? n.trim().slice(0, 20000) : undefined;
  };
  const build = (id: string): SourceRecord | null => {
    const v = confirmed[id];
    const r = SourceRecord.safeParse({
      id,
      upstream: { repo: UPSTREAM_REPO, commit: i.commit },
      proofPath: `proofs/${id}.lean`,
      statementPath: `statements/${id}.lean`,
      verdict: { status: 'confirmed', pr: v?.pr, reviewed: v?.date, evidence: Array.isArray(v?.evidence) ? [...new Set(v.evidence)] : v?.evidence, note: noteOf(id) },
      license: LICENSE,
      ...(i.fields?.get(id) ? { fields: i.fields.get(id) } : {}),
      ...(i.attention?.get(id) ? { attention: i.attention.get(id) } : {}),
    });
    if (r.success) return r.data;
    skipped.push({ id, error: r.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ') });
    return null;
  };

  const candidates = Object.keys(confirmed)
    .filter((id) => inScope(id) && !(id in i.ingested) && i.available.has(id) && !PARTIAL_PROOF_RE.test(id))
    .map((id) => build(id))
    .filter((r): r is SourceRecord => r !== null)
    .sort((ra, rb) => {
      const [a, b] = [ra.id, rb.id];
      const o = Number(isOeis(a)) - Number(isOeis(b));
      if (o) return o;
      const d = ra.verdict.reviewed.localeCompare(rb.verdict.reviewed);
      if (d) return d;
      return a < b ? -1 : a > b ? 1 : 0;
    });

  const ingest = candidates.slice(0, Math.max(0, i.max));
  const waiting = candidates.length - ingest.length;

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

  const refresh = Object.keys(i.ingested)
    .filter((id) => inScope(id) && !i.ingested[id].withdrawn && id in confirmed)
    .sort()
    .flatMap((id) => {
      const rec = i.ingested[id];
      const note = noteOf(id);
      const fields = i.fields?.get(id);
      const noteChanged = !!note && note !== rec.verdict.note;
      const fieldsChanged = !!fields && !sameFields(fields, rec.fields);
      const attention = i.attention?.get(id);
      const attentionChanged = !!attention && !sameAttention(attention, rec.attention);
      if (!noteChanged && !fieldsChanged && !attentionChanged) return [];
      return [{ ...rec, ...(fieldsChanged ? { fields } : {}), ...(attentionChanged ? { attention } : {}), verdict: noteChanged ? { ...rec.verdict, note } : rec.verdict }];
    });

  return { ingest, withdraw, skipped, refresh, waiting };
}

/**
 * Every desk call for the content's current state. Both endpoints are idempotent, so sending them all
 * on each run retries any call a previous run lost.
 */
// Live proofs go to the desk 1000 at a time: Cloudflare's free plan allows 100,000 Worker requests a day,
// and one request per proof per run used them all up.
const BULK = 1000;
const chunks = <T>(xs: T[], n: number): T[][] => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

export function deskCalls(ingested: Record<string, SourceRecord>): { route: string; body: unknown }[] {
  const ids = Object.keys(ingested).sort();
  return [
    ...ids
      .filter((id) => ingested[id].withdrawn)
      .map((id) => ({ route: `/api/admin/proofs/${encodeURIComponent(id)}/withdraw`, body: { reason: ingested[id].withdrawn!.reason } })),
    ...chunks(ids.filter((id) => !ingested[id].withdrawn), BULK).map((proof_ids) => ({ route: '/api/admin/proofs/bulk', body: { proof_ids } })),
  ];
}
