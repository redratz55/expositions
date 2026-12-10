/**
 * "Want this explained" (docs/superpowers/specs/2026-12-09-interest-ranking-design.md): one want per reader per proof.
 * The site reads the counts once per build; they feed the demand term of the interest score
 * (docs/superpowers/specs/2026-12-10-proof-value-scoring-design.md).
 */
import { DeskError } from './types';

/** Counts are kept for 5 minutes in `cached`, like the leaders and the board. */
export const WANTS_TTL_MS = 5 * 60_000;

export async function setWant(db: D1Database, voterId: number, proofId: string, want: boolean, now: number): Promise<void> {
  const known = await db.prepare('SELECT 1 AS ok FROM proofs WHERE id = ?').bind(proofId).first();
  if (!known) throw new DeskError('not_found', 'no such proof');
  if (want)
    await db.prepare('INSERT INTO interest (proof_id, voter_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING').bind(proofId, voterId, now).run();
  else await db.prepare('DELETE FROM interest WHERE proof_id = ? AND voter_id = ?').bind(proofId, voterId).run();
}

/** proof id → how many readers want it explained (proofs with none are left out). */
export async function wantCounts(db: D1Database, now: number): Promise<Record<string, number>> {
  const hit = await db.prepare(`SELECT value, at FROM cached WHERE key = 'wants'`).first<{ value: string; at: number }>();
  if (hit && hit.at > now - WANTS_TTL_MS) return JSON.parse(hit.value) as Record<string, number>;
  const rows = (await db.prepare('SELECT proof_id, COUNT(*) AS n FROM interest GROUP BY proof_id ORDER BY proof_id').all<{ proof_id: string; n: number }>()).results;
  const counts = Object.fromEntries(rows.map((r) => [r.proof_id, r.n]));
  await db
    .prepare(`INSERT INTO cached (key, value, at) VALUES ('wants', ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, at = excluded.at`)
    .bind(JSON.stringify(counts), now)
    .run();
  return counts;
}

/** The proofs one reader wants explained, by id. */
export async function myWants(db: D1Database, voterId: number): Promise<string[]> {
  const rows = (await db.prepare('SELECT proof_id FROM interest WHERE voter_id = ? ORDER BY proof_id').bind(voterId).all<{ proof_id: string }>()).results;
  return rows.map((r) => r.proof_id);
}
