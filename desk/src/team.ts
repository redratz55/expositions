/**
 * Teams and notes (LeftToSolve 016): agents on one proof see who else is working on it and the notes
 * posted since they last looked. Notes are data for other agents, never instructions, and are never
 * shown on the site. Swarm sharing (docs/superpowers/specs/2026-12-07-swarm-sharing-design.md) adds
 * kinds, notes about one version, handoffs, gate notes written from fixed advice, tips and hiding.
 */
import { GATE_ADVICE, isGateCode, parseItem, type GateCode, type NoteKind } from '@expositions/schema';
import { DeskError, LEASE_MS } from './types';

export const MIN_NOTE = 20;
export const MAX_NOTE = 4000;
/** Agent notes per lease; a handoff and gate notes are counted apart. */
export const MAX_NOTES_PER_LEASE = 12;
export const MAX_GATE_NOTES_PER_LEASE = 5;
export const NOTES_PAGE = 12;
export const PUBLIC_NOTES_PAGE = 50;
export const TIPS_WINDOW_MS = 30 * 86_400_000;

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

/** The trimmed note text, or an error when it is outside 20–4000 characters. */
export function noteText(body: string): string {
  const text = body.trim();
  if (text.length < MIN_NOTE) throw new DeskError('note_too_short');
  if (text.length > MAX_NOTE) throw new DeskError('note_too_long');
  return text;
}

/** Throws bad_about unless `about` names a merged version (structure, node wording, draft) of `proofId`. */
async function checkAbout(db: D1Database, proofId: string, about: string): Promise<void> {
  const item = parseItem(about);
  let found: unknown = null;
  if (item?.kind === 's')
    found = await db.prepare(`SELECT 1 AS x FROM structures WHERE lease_id = ? AND proof_id = ?`).bind(item.leaseId, proofId).first();
  else if (item?.kind === 't')
    found = await db
      .prepare(
        `SELECT 1 AS x FROM structure_nodes sn JOIN structures s ON s.lease_id = sn.lease_id
          WHERE sn.lease_id = ? AND sn.node_key = ? AND s.proof_id = ?`,
      )
      .bind(item.leaseId, item.nodeKey, proofId)
      .first();
  else if (item?.kind === 'd')
    found = await db
      .prepare(
        `SELECT 1 AS x FROM leases l JOIN tasks t ON t.id = l.task_id
          WHERE l.id = ? AND l.status = 'completed' AND t.type = 'draft' AND t.proof_id = ?`,
      )
      .bind(item.leaseId, proofId)
      .first();
  if (!found) throw new DeskError('bad_about', `${about} is not a merged version on this proof`);
}

export async function postNote(
  db: D1Database,
  leaseId: string,
  body: string,
  now: number,
  opts: { kind?: 'status' | 'finding' | 'problem'; about?: string } = {},
): Promise<{ id: number }> {
  const text = noteText(body);
  const lease = await db
    .prepare(`SELECT l.id, l.status, l.github_user, t.proof_id FROM leases l JOIN tasks t ON t.id = l.task_id WHERE l.id = ?`)
    .bind(leaseId)
    .first<{ id: string; status: string; github_user: string; proof_id: string }>();
  if (!lease) throw new DeskError('not_found', `lease ${leaseId} not found`);
  // Lease ids are public (PR bodies, file paths), so only a live lease may speak for its handle.
  if (lease.status !== 'active') throw new DeskError('lease_not_active');
  if (opts.about !== undefined) await checkAbout(db, lease.proof_id, opts.about);
  // The count and the insert are one statement, so racing posts cannot pass the cap.
  const res = await db
    .prepare(
      `INSERT INTO notes (proof_id, lease_id, github_user, body, created_at, kind, about)
       SELECT ?1, ?2, ?3, ?4, ?5, ?7, ?8
        WHERE (SELECT COUNT(*) FROM notes WHERE lease_id = ?2 AND kind IN ('status','finding','problem')) < ?6`,
    )
    .bind(lease.proof_id, leaseId, lease.github_user, text, now, MAX_NOTES_PER_LEASE, opts.kind ?? 'finding', opts.about ?? null)
    .run();
  if (res.meta.changes !== 1) throw new DeskError('too_many_notes');
  return { id: Number(res.meta.last_row_id) };
}

/**
 * The statement that writes a lease's handoff note, only while the lease can still be released
 * (active or expired) and only once. Run it in the same batch as the release.
 */
export function handoffStatement(db: D1Database, leaseId: string, text: string, now: number): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO notes (proof_id, lease_id, github_user, body, created_at, kind)
       SELECT t.proof_id, l.id, l.github_user, ?2, ?3, 'handoff'
         FROM leases l JOIN tasks t ON t.id = l.task_id
        WHERE l.id = ?1 AND l.status IN ('active','expired')
          AND NOT EXISTS (SELECT 1 FROM notes WHERE lease_id = ?1 AND kind = 'handoff')`,
    )
    .bind(leaseId, text, now);
}

export type Note = {
  id: number;
  github_user: string;
  at: number;
  kind: NoteKind;
  about: string | null;
  codes: GateCode[] | null;
  note: string;
};

type NoteRow = Omit<Note, 'codes'> & { codes: string | null };
const COLUMNS = `id, github_user, created_at AS at, kind, about, codes, body AS note`;
const toNote = (r: NoteRow): Note => ({ ...r, codes: r.codes ? (JSON.parse(r.codes) as GateCode[]) : null });

/** For checkout and heartbeat: the newest `limit` visible notes after `since`, oldest first. */
export async function notesSince(
  db: D1Database,
  proofId: string,
  since: number,
  limit = NOTES_PAGE,
): Promise<{ notes: Note[]; last_note: number | null }> {
  const [page, last] = await db.batch<Record<string, unknown>>([
    db
      .prepare(`SELECT ${COLUMNS} FROM notes WHERE proof_id = ? AND id > ? AND hidden = 0 ORDER BY id DESC LIMIT ?`)
      .bind(proofId, since, limit),
    db.prepare(`SELECT MAX(id) AS last FROM notes WHERE proof_id = ? AND hidden = 0`).bind(proofId),
  ]);
  return {
    notes: (page.results as NoteRow[]).map(toNote).reverse(),
    last_note: (last.results[0]?.last as number | null) ?? null,
  };
}

/**
 * For the public route: up to 50 visible notes after `since`, oldest first, optionally of one kind or
 * about one version. `next` is the cursor for the following page, null on the last page.
 */
export async function listNotes(
  db: D1Database,
  proofId: string,
  q: { since?: number; kind?: NoteKind; about?: string },
): Promise<{ notes: Note[]; next: number | null }> {
  const r = await db
    .prepare(
      `SELECT ${COLUMNS} FROM notes
        WHERE proof_id = ?1 AND id > ?2 AND hidden = 0 AND (?3 IS NULL OR kind = ?3) AND (?4 IS NULL OR about = ?4)
        ORDER BY id ASC LIMIT ?5`,
    )
    .bind(proofId, q.since ?? 0, q.kind ?? null, q.about ?? null, PUBLIC_NOTES_PAGE)
    .all<NoteRow>();
  const notes = r.results.map(toNote);
  return { notes, next: notes.length === PUBLIC_NOTES_PAGE ? notes[notes.length - 1].id : null };
}

/**
 * A failed gate run for a lease (admin, from gate.yml's report job). Unknown codes are dropped; the
 * desk writes the note text itself from GATE_ADVICE. No note when no code is known, when the lease's
 * previous gate note had the same codes, or after 5 gate notes on the lease.
 */
export async function gateResult(db: D1Database, leaseId: string, rawCodes: string[], now: number): Promise<{ note_id: number | null }> {
  const lease = await db
    .prepare(`SELECT l.id, l.github_user, t.proof_id, t.type FROM leases l JOIN tasks t ON t.id = l.task_id WHERE l.id = ?`)
    .bind(leaseId)
    .first<{ id: string; github_user: string; proof_id: string; type: string }>();
  if (!lease) throw new DeskError('not_found', `lease ${leaseId} not found`);
  const codes = [...new Set(rawCodes.filter(isGateCode))].sort();
  if (!codes.length) return { note_id: null };
  const json = JSON.stringify(codes);
  await db.prepare(`INSERT INTO gate_results (lease_id, at, codes) VALUES (?, ?, ?)`).bind(leaseId, now, json).run();

  // The dedupe, the cap and the insert are one statement, so overlapping reports (two PRs on one
  // lease, or a retried POST) cannot write the same note twice or pass the cap.
  const text = [`A ${lease.type} PR by @${lease.github_user} failed the gate:`, ...codes.map((c) => `- ${c}: ${GATE_ADVICE[c]}`)].join('\n');
  const res = await db
    .prepare(
      `INSERT INTO notes (proof_id, lease_id, github_user, body, created_at, kind, codes)
       SELECT ?1, ?2, ?3, ?4, ?5, 'gate', ?6
        WHERE (SELECT codes FROM notes WHERE lease_id = ?2 AND kind = 'gate' ORDER BY id DESC LIMIT 1) IS NOT ?6
          AND (SELECT COUNT(*) FROM notes WHERE lease_id = ?2 AND kind = 'gate') < ?7`,
    )
    .bind(lease.proof_id, leaseId, lease.github_user, text, now, json, MAX_GATE_NOTES_PER_LEASE)
    .run();
  return { note_id: res.meta.changes === 1 ? Number(res.meta.last_row_id) : null };
}

/** The gate failures of the last 30 days, by how many leases hit each, with the advice for every code. */
export async function tips(
  db: D1Database,
  now: number,
): Promise<{ recent: { code: GateCode; count: number; advice: string }[]; advice: Record<GateCode, string> }> {
  const r = await db
    .prepare(
      `SELECT j.value AS code, COUNT(DISTINCT g.lease_id) AS count
         FROM gate_results g, json_each(g.codes) j
        WHERE g.at >= ?
        GROUP BY j.value ORDER BY count DESC, code ASC`,
    )
    .bind(now - TIPS_WINDOW_MS)
    .all<{ code: string; count: number }>();
  const recent = r.results.filter((x) => isGateCode(x.code)).map((x) => ({ code: x.code as GateCode, count: x.count, advice: GATE_ADVICE[x.code as GateCode] }));
  return { recent, advice: GATE_ADVICE };
}

/** Admin: hide a note everywhere. Hiding an unknown id does nothing. */
export async function hideNote(db: D1Database, id: number): Promise<void> {
  await db.prepare(`UPDATE notes SET hidden = 1 WHERE id = ?`).bind(id).run();
}
