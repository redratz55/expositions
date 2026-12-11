import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { z } from 'zod';
import { GITHUB_USER_RE, LEASE_ID_RE, NODE_KEY_RE, AGENT_NOTE_KINDS, NOTE_KINDS, TaskType, normalizeModel } from '@expositions/schema';
import { freezeProof, ingestProof, ingestProofs, liveGroupings, onMerged, setDeclarations, unfreezeProof, withdrawProof } from './advance';
import { checkout, expireLeases, getLease, heartbeat, release, releaseSubmitted, submit } from './leases';
import { awardVote, pointsBoard } from './points';
import { policyFor, priorities, quoteFor, refreshInterest, serveNext, snapshot } from './steering';
import { POLICY_VERSION } from '@expositions/schema';
import { gateResult, hideNote, listNotes, notesSince, postNote, team, tips } from './team';
import { auth, requireSiteOrigin, sessionUser, type AuthEnv, type Voter } from './auth';
import { myWants, setWant, wantCounts } from './interest';
import { allLeaders, castVote, deskBoard, nextPair, proofRatings } from './votes';
import { DeskError, type DeskErrorCode, type Task } from './types';

export interface Env extends AuthEnv {
  DB: D1Database;
  ADMIN_TOKEN: string;
  CONTENT_BASE_URL: string;
  /** Salt for hashing client IPs (rate limit). Set with `wrangler secret put IP_SALT`. */
  IP_SALT?: string;
  /** Steering rollout (docs/superpowers/plans/2026-12-10-steering.md): v0, v1 or alternate; unset means v1. */
  SERVE_POLICY?: string;
  /** Where the cron reads interest scores; default ${SITE_ORIGIN}/interest.json, empty to switch the fetch off (tests). */
  INTEREST_URL?: string;
}

const STATUS: Record<DeskErrorCode, number> = {
  bad_request: 400,
  note_too_short: 400,
  note_too_long: 400,
  unauthorized: 401,
  not_found: 404,
  task_not_open: 409,
  already_held: 409,
  lease_not_active: 410,
  too_many_leases: 429,
  rate_limited: 429,
  too_many_notes: 429,
  own_work: 403,
  too_many_votes: 429,
  bad_about: 400,
};

const GithubUser = z.string().regex(GITHUB_USER_RE);
const LeaseId = z.string().regex(LEASE_ID_RE);
const ProofId = z.string().min(1).max(200).regex(/^[A-Za-z0-9._-]+$/);
const NodeKey = z.string().regex(NODE_KEY_RE);

const taskJson = (t: Task) => ({ id: t.id, proof_id: t.proofId, type: t.type, node_key: t.nodeKey, level: t.level, status: t.status });

async function body<T extends z.ZodTypeAny>(c: Context, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new DeskError('bad_request', 'body must be JSON');
  }
  const r = schema.safeParse(raw);
  if (!r.success) throw new DeskError('bad_request', r.error.message);
  return r.data;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Only a salted hash of the client address is stored, never the address. */
async function ipHash(c: Context<{ Bindings: Env }>): Promise<string> {
  const raw = (c.env.IP_SALT ?? '') + (c.req.header('cf-connecting-ip') ?? 'none');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

const app = new Hono<{ Bindings: Env }>();

app.onError((err, c) => {
  if (err instanceof DeskError) return c.json({ error: err.code }, STATUS[err.code] as 400);
  console.error(err);
  return c.json({ error: 'internal' }, 500);
});

app.use('*', async (c, next) => {
  await expireLeases(c.env.DB, Date.now());
  await next();
});

// CORS only for read routes: browsers may read desk state, but never write it cross-origin.
app.use('/api/desk/*', async (c, next) => {
  if (c.req.method === 'GET' || c.req.method === 'OPTIONS') return cors({ origin: '*', allowMethods: ['GET'] })(c, next);
  await next();
});

// The site reads the signed-in state and votes with credentials; only the site's own origin may.
const siteCors = (c: Context<{ Bindings: Env }>, next: () => Promise<void>) =>
  cors({ origin: c.env.SITE_ORIGIN, credentials: true, allowMethods: ['GET', 'POST'], allowHeaders: ['content-type'] })(c, next);
app.use('/api/auth/*', siteCors);
app.route('/api/auth', auth);
app.use('/api/votes', siteCors);
app.use('/api/votes/*', siteCors);
app.use('/api/interest', siteCors);
app.use('/api/interest/*', siteCors);

async function voter(c: Context<{ Bindings: Env }>): Promise<Voter> {
  const v = await sessionUser(c);
  if (!v) throw new DeskError('unauthorized');
  return v;
}

app.get('/api/votes/next', async (c) => {
  const who = await voter(c);
  const proof = ProofId.safeParse(c.req.query('proof'));
  if (!proof.success) throw new DeskError('bad_request');
  const skip = new Set((c.req.query('skip') ?? '').split(';').filter(Boolean).slice(0, 50));
  // focus: "s" for the structures only, "w" for why it matters, or a node key for that step's wordings and explanations.
  const focus = z.union([z.literal('s'), z.literal('w'), NodeKey]).optional().safeParse(c.req.query('focus'));
  if (!focus.success) throw new DeskError('bad_request');
  const pair = await nextPair(c.env.DB, proof.data, who, skip, focus.data);
  return pair ? c.json(pair) : c.body(null, 204);
});

const ItemId = z.string().min(3).max(64);
app.post('/api/votes', async (c) => {
  requireSiteOrigin(c);
  const who = await voter(c);
  const b = await body(c, z.object({ pool: z.string().min(3).max(260), a: ItemId, b: ItemId, winner: ItemId }));
  const now = Date.now();
  const cast = await castVote(c.env.DB, who, b, now);
  // Points for a new vote (steering spec §6.2); changing a vote on the same pair pays nothing more.
  if (cast.fresh) await awardVote(c.env.DB, who.login, cast.proofId, b.pool, cast.a, cast.b, now);
  return c.body(null, 201);
});

app.get('/api/votes/ratings', async (c) => {
  const proof = ProofId.safeParse(c.req.query('proof'));
  if (!proof.success) throw new DeskError('bad_request');
  return c.json({ ratings: await proofRatings(c.env.DB, proof.data) });
});

app.get('/api/votes/leaders', async (c) => c.json({ leaders: await allLeaders(c.env.DB, Date.now()) }));
// Ratings, rates, people's points and every open task's priority in one response, so a site build reads the board with one request.
app.get('/api/votes/board', async (c) => {
  const now = Date.now();
  const snap = await snapshot(c.env.DB, now);
  return c.json({ ...(await deskBoard(c.env.DB, now)), points: await pointsBoard(c.env.DB, now), steer: { at: snap.at, priorities: priorities(snap) } });
});

// "Want this explained": one per reader per proof. Counts are public; the site reads them once per build.
app.post('/api/interest', async (c) => {
  requireSiteOrigin(c);
  const who = await voter(c);
  const b = await body(c, z.object({ proof_id: ProofId, want: z.boolean() }));
  await setWant(c.env.DB, who.id, b.proof_id, b.want, Date.now());
  return c.body(null, 204);
});
app.get('/api/interest/counts', async (c) => c.json({ counts: await wantCounts(c.env.DB, Date.now()) }));
app.get('/api/interest/mine', async (c) => c.json({ proof_ids: await myWants(c.env.DB, (await voter(c)).id) }));

app.get('/api/desk/next', async (c) => {
  const q = z
    .object({
      user: GithubUser,
      type: TaskType.optional(),
      proof: ProofId.optional(),
      node: NodeKey.optional(),
      level: z.enum(['full', 'summary']).optional(),
    })
    .refine((x) => !x.node || x.proof, 'node needs proof')
    .safeParse(c.req.query());
  if (!q.success) throw new DeskError('bad_request');
  const { user, type, proof, node, level } = q.data;
  const now = Date.now();
  const s = await serveNext(c.env.DB, { githubUser: user, type, proofId: proof, nodeKey: node, level, now, policy: policyFor(c.env.SERVE_POLICY, now) });
  // priority (π), the points this task pays (locked at checkout) and why it was chosen (steering spec §5.6).
  return s ? c.json({ task: taskJson(s.task), priority: s.priority, points: s.points, reason: s.reason }) : c.body(null, 204);
});

app.post('/api/desk/checkout', async (c) => {
  const b = await body(c, z.object({ task_id: z.string().min(1).max(64), github_user: GithubUser, model: z.string().max(200).optional(), agent: z.string().max(200).optional() }));
  // The model the agent says it runs (self-reported), tidied; a name that cannot be tidied is refused.
  const model = b.model === undefined ? null : normalizeModel(b.model);
  if (b.model !== undefined && !model) throw new DeskError('bad_request', 'model: use letters, digits and . _ : / - (at most 64)');
  // The harness it runs in (e.g. claude-code), tidied and refused the same way.
  const agent = b.agent === undefined ? null : normalizeModel(b.agent);
  if (b.agent !== undefined && !agent) throw new DeskError('bad_request', 'agent: use letters, digits and . _ : / - (at most 64)');
  const { lease, reused } = await checkout(c.env.DB, b.task_id, b.github_user, Date.now(), await ipHash(c));
  if (model) await c.env.DB.prepare('UPDATE leases SET model = ? WHERE id = ?').bind(model, lease.id).run();
  if (agent) await c.env.DB.prepare('UPDATE leases SET agent = ? WHERE id = ?').bind(agent, lease.id).run();
  const full = (await getLease(c.env.DB, lease.id))!;
  // The quote is locked for the lease's life (steering spec §6.1): a revived lease keeps the one it had.
  const q = quoteFor(await snapshot(c.env.DB, Date.now()), full.task);
  await c.env.DB.prepare('UPDATE leases SET quote = ?, priority = ?, policy_version = ? WHERE id = ? AND quote IS NULL').bind(q.points, q.pi, POLICY_VERSION, lease.id).run();
  const locked = await c.env.DB.prepare('SELECT quote FROM leases WHERE id = ?').bind(lease.id).first<{ quote: number }>();
  const notes = await notesSince(c.env.DB, full.task.proofId, 0);
  return c.json(
    {
      lease_id: lease.id,
      expires_at: lease.expiresAt,
      task: taskJson(full.task),
      points: locked?.quote ?? q.points,
      context_url: `${c.env.CONTENT_BASE_URL}/${full.task.proofId}`,
      team: await team(c.env.DB, full.task.proofId, lease.id),
      ...notes,
    },
    reused ? 200 : 201,
  );
});

app.post('/api/desk/heartbeat', async (c) => {
  const b = await body(c, z.object({ lease_id: LeaseId, since: z.number().int().nonnegative().optional() }));
  const beat = await heartbeat(c.env.DB, b.lease_id, Date.now());
  if ('stop' in beat) return c.json(beat);
  const task = (await getLease(c.env.DB, b.lease_id))!.task;
  return c.json({
    ok: true,
    expires_at: beat.lease.expiresAt,
    team: await team(c.env.DB, task.proofId, b.lease_id),
    ...(await notesSince(c.env.DB, task.proofId, b.since ?? 0)),
  });
});

app.post('/api/desk/release', async (c) => {
  const b = await body(c, z.object({ lease_id: LeaseId, handoff: z.string().optional() }));
  await release(c.env.DB, b.lease_id, Date.now(), b.handoff);
  return c.body(null, 204);
});

// An agent's note; `handoff` goes with release and `gate` is written only by the desk.
const AgentKind = z.enum(AGENT_NOTE_KINDS);
const About = z.string().min(1).max(100);

app.post('/api/desk/note', async (c) => {
  const b = await body(c, z.object({ lease_id: LeaseId, note: z.string(), kind: AgentKind.optional(), about: About.optional() }));
  return c.json(await postNote(c.env.DB, b.lease_id, b.note, Date.now(), { kind: b.kind, about: b.about }), 201);
});

app.get('/api/desk/proofs/:id/notes', async (c) => {
  const id = ProofId.safeParse(c.req.param('id'));
  if (!id.success) throw new DeskError('not_found');
  const q = z
    .object({ since: z.coerce.number().int().nonnegative().optional(), kind: z.enum(NOTE_KINDS).optional(), about: About.optional() })
    .safeParse(c.req.query());
  if (!q.success) throw new DeskError('bad_request', q.error.message);
  return c.json(await listNotes(c.env.DB, id.data, q.data));
});

app.get('/api/desk/tips', async (c) => c.json(await tips(c.env.DB, Date.now())));

app.get('/api/desk/lease/:id', async (c) => {
  const id = c.req.param('id');
  if (!LEASE_ID_RE.test(id)) throw new DeskError('not_found');
  const l = await getLease(c.env.DB, id);
  if (!l) throw new DeskError('not_found');
  const proof = await c.env.DB.prepare('SELECT status FROM proofs WHERE id = ?').bind(l.task.proofId).first<{ status: string }>();
  // A draft's node declarations: the same in every structure holding the key (the key is their hash).
  const node = l.task.nodeKey
    ? await c.env.DB.prepare(
        `SELECT sn.decls FROM structure_nodes sn JOIN structures s ON s.lease_id = sn.lease_id
          WHERE s.proof_id = ? AND sn.node_key = ? LIMIT 1`,
      )
        .bind(l.task.proofId, l.task.nodeKey)
        .first<{ decls: string }>()
    : null;
  return c.json({
    id: l.id,
    task_id: l.taskId,
    task_type: l.task.type,
    proof_id: l.task.proofId,
    node_key: l.task.nodeKey,
    level: l.task.level,
    github_user: l.githubUser,
    status: l.status,
    task_status: l.task.status,
    proof_status: proof?.status ?? null,
    decls: node ? (JSON.parse(node.decls) as string[]) : null,
  });
});

app.get('/api/desk/proofs/:id/structures', async (c) => {
  const id = ProofId.safeParse(c.req.param('id'));
  if (!id.success) throw new DeskError('not_found');
  return c.json({ live: await liveGroupings(c.env.DB, id.data) });
});

app.get('/api/desk/stats', async (c) => {
  const [open, held, proofs] = await c.env.DB.batch<Record<string, number | string>>([
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM tasks WHERE status = 'open'`),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM leases WHERE status IN ('active','submitted')`),
    c.env.DB.prepare(`SELECT status, COUNT(*) AS n FROM proofs GROUP BY status`),
  ]);
  return c.json({
    open: open.results[0].n,
    held: held.results[0].n,
    proofs: Object.fromEntries(proofs.results.map((r) => [r.status, r.n])),
  });
});

/** Agents (distinct GitHub accounts) holding an unexpired lease, per proof: the site's "N agents now". */
app.get('/api/desk/activity', async (c) => {
  const r = await c.env.DB.prepare(
    `SELECT t.proof_id AS id, COUNT(DISTINCT l.github_user) AS n
       FROM leases l JOIN tasks t ON t.id = l.task_id
      WHERE l.status = 'active' AND l.expires_at > ?
      GROUP BY t.proof_id`,
  )
    .bind(Date.now())
    .all<{ id: string; n: number }>();
  return c.json({ proofs: Object.fromEntries(r.results.map((x) => [x.id, x.n])) });
});

app.use('/api/admin/*', async (c, next) => {
  const auth = c.req.header('authorization') ?? '';
  const token = c.env.ADMIN_TOKEN;
  if (!token || !timingSafeEqual(auth, `Bearer ${token}`)) throw new DeskError('unauthorized');
  await next();
});

const proofParam = (c: Context) => {
  const id = ProofId.safeParse(c.req.param('id'));
  if (!id.success) throw new DeskError('bad_request');
  return id.data;
};

app.post('/api/admin/proofs', async (c) => {
  const b = await body(c, z.object({ proof_id: ProofId }));
  await ingestProof(c.env.DB, b.proof_id);
  return c.json({ ok: true }, 201);
});

// The sync's whole view in one request (one SQL statement), so a run costs a few Worker requests, not one per proof.
app.post('/api/admin/proofs/bulk', async (c) => {
  const b = await body(c, z.object({ proof_ids: z.array(ProofId).min(1).max(1000) }));
  await ingestProofs(c.env.DB, b.proof_ids);
  return c.json({ ok: true, count: b.proof_ids.length }, 201);
});

// For extract.yml: the proofs still waiting for declarations, so a run sends only those (not one request per proof).
app.get('/api/admin/proofs/waiting', async (c) => {
  const r = await c.env.DB.prepare(`SELECT id FROM proofs WHERE status = 'extracting' ORDER BY id`).all<{ id: string }>();
  return c.json({ ids: r.results.map((x) => x.id) });
});

// Called by extract.yml once declarations.json is committed.
app.post('/api/admin/proofs/:id/declarations', async (c) => {
  const b = await body(c, z.object({ sha: z.string().regex(/^[0-9a-f]{64}$/) }));
  await setDeclarations(c.env.DB, proofParam(c), b.sha, Date.now());
  return c.json({ ok: true });
});

app.post('/api/admin/proofs/:id/freeze', async (c) => {
  const b = await body(c, z.object({ reason: z.string().min(1).max(500) }));
  await freezeProof(c.env.DB, proofParam(c), b.reason);
  return c.json({ ok: true });
});

app.post('/api/admin/proofs/:id/unfreeze', async (c) => {
  await unfreezeProof(c.env.DB, proofParam(c));
  return c.json({ ok: true });
});

app.post('/api/admin/proofs/:id/withdraw', async (c) => {
  const b = await body(c, z.object({ reason: z.string().min(1).max(500) }));
  await withdrawProof(c.env.DB, proofParam(c), b.reason, Date.now());
  return c.json({ ok: true });
});

const MergedEventBody = z.object({
  leaseId: LeaseId,
  prNumber: z.number().int().positive(),
  author: GithubUser,
  mergedAt: z.number().int().nonnegative(),
  structure: z
    .object({
      groupingHash: z.string().regex(/^[0-9a-f]{64}$|^[A-Za-z0-9]{1,64}$/),
      rootKey: NodeKey,
      nodes: z
        .array(z.object({ key: NodeKey, decls: z.array(z.string().min(1).max(500)).min(1).max(2000), deps: z.array(NodeKey).max(2000) }))
        .min(1)
        .max(2000),
    })
    .optional(),
});

app.post('/api/admin/events/merged', async (c) => {
  const ev = await body(c, MergedEventBody);
  const r = await onMerged(c.env.DB, ev, Date.now());
  return c.json({ ok: true, ...r });
});

// Called by gate.yml once a PR passes: binds the lease to the PR (reviving a lapsed one).
app.post('/api/admin/leases/:id/submit', async (c) => {
  const id = LeaseId.safeParse(c.req.param('id'));
  if (!id.success) throw new DeskError('not_found');
  const b = await body(c, z.object({ pr_number: z.number().int().positive() }));
  await submit(c.env.DB, id.data, b.pr_number, Date.now());
  return c.json({ status: 'submitted' });
});

// From gate.yml's report job: a failed gate run, as codes only (never PR text).
app.post('/api/admin/leases/:id/gate-result', async (c) => {
  const id = LeaseId.safeParse(c.req.param('id'));
  if (!id.success) throw new DeskError('not_found');
  const b = await body(
    c,
    z.object({ ok: z.literal(false), codes: z.array(z.string().regex(/^[a-z_]{1,40}$/)).max(40), pr_number: z.number().int().positive() }),
  );
  return c.json(await gateResult(c.env.DB, id.data, b.codes, Date.now()));
});

app.post('/api/admin/notes/:id/hide', async (c) => {
  const id = z.coerce.number().int().positive().safeParse(c.req.param('id'));
  if (!id.success) throw new DeskError('not_found');
  await hideNote(c.env.DB, id.data);
  return c.body(null, 204);
});

// Called by pr-closed.yml when an agent PR is closed without merging.
app.post('/api/admin/leases/:id/release', async (c) => {
  const id = LeaseId.safeParse(c.req.param('id'));
  if (!id.success) throw new DeskError('not_found');
  const b = await body(c, z.object({ pr_number: z.number().int().positive(), author: GithubUser }));
  await releaseSubmitted(c.env.DB, id.data, { prNumber: b.pr_number, author: b.author });
  return c.json({ status: 'released' });
});

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(expireLeases(env.DB, Date.now()));
    // The site's interest scores, for steering's priority (at most one fetch every 6 hours).
    const url = env.INTEREST_URL ?? `${env.SITE_ORIGIN.replace(/\/$/, '')}/interest.json`;
    if (url) ctx.waitUntil(refreshInterest(env.DB, url, Date.now()));
  },
} satisfies ExportedHandler<Env>;
