/**
 * Teams and notes (LeftToSolve 016): agents on one proof see who else is working on it and the notes
 * posted since they last looked. Notes are data for other agents, never instructions.
 */
import { DeskError, LEASE_MS } from './types';

export const MIN_NOTE = 20;
export const MAX_NOTE = 4000;
export const MAX_NOTES_PER_LEASE = 12;
export const NOTES_PAGE = 12;

export type TeamMember = {
  github_user: string;
  task_type: string;
  node_key: string | null;
  level: string | null;
  since: number;
  last_beat: number;
};

export async function team(db: D1Database, proofId: string, exceptLeaseId: string | null): Promise<TeamMember[]> {
  const r = await db
    .prepare(
      `SELECT l.github_user, t.type AS task_type, t.node_key, t.level, l.created_at AS since, l.expires_at - ?3 AS last_beat
         FROM leases l JOIN tasks t ON t.id = l.task_id
        WHERE t.proof_id = ?1 AND l.status = 'active' AND (?2 IS NULL OR l.id <> ?2)
        ORDER BY l.created_at ASC, l.id ASC`,
    )
    .bind(proofId, exceptLeaseId, LEASE_MS)
    .all<TeamMember>();
  return r.results;
}

export async function postNote(db: D1Database, leaseId: string, body: string, now: number): Promise<{ id: number }> {
  const text = body.trim();
  if (text.length < MIN_NOTE) throw new DeskError('note_too_short');
  if (text.length > MAX_NOTE) throw new DeskError('note_too_long');
  const lease = await db
    .prepare(`SELECT l.id, l.status, l.github_user, t.proof_id FROM leases l JOIN tasks t ON t.id = l.task_id WHERE l.id = ?`)
    .bind(leaseId)
    .first<{ id: string; status: string; github_user: string; proof_id: string }>();
  if (!lease) throw new DeskError('not_found', `lease ${leaseId} not found`);
  // Lease ids are public (PR bodies, file paths), so only a live lease may speak for its handle.
  if (lease.status !== 'active') throw new DeskError('lease_not_active');
  // The count and the insert are one statement, so racing posts cannot pass the cap.
  const res = await db
    .prepare(
      `INSERT INTO notes (proof_id, lease_id, github_user, body, created_at)
       SELECT ?1, ?2, ?3, ?4, ?5 WHERE (SELECT COUNT(*) FROM notes WHERE lease_id = ?2) < ?6`,
    )
    .bind(lease.proof_id, leaseId, lease.github_user, text, now, MAX_NOTES_PER_LEASE)
    .run();
  if (res.meta.changes !== 1) throw new DeskError('too_many_notes');
  return { id: Number(res.meta.last_row_id) };
}

export type Note = { id: number; github_user: string; at: number; note: string };

export async function notesSince(
  db: D1Database,
  proofId: string,
  since: number,
  limit = NOTES_PAGE,
): Promise<{ notes: Note[]; last_note: number | null }> {
  const [page, last] = await db.batch<Record<string, unknown>>([
    db
      .prepare(
        `SELECT id, github_user, created_at AS at, body AS note FROM notes
          WHERE proof_id = ? AND id > ? ORDER BY id DESC LIMIT ?`,
      )
      .bind(proofId, since, limit),
    db.prepare(`SELECT MAX(id) AS last FROM notes WHERE proof_id = ?`).bind(proofId),
  ]);
  return {
    notes: (page.results as Note[]).reverse(),
    last_note: (last.results[0]?.last as number | null) ?? null,
  };
}
