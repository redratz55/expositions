import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { z } from 'zod';
import { GITHUB_USER_RE, LEASE_ID_RE, TaskType } from '@exposition/schema';
import { ingestProof, onMerged, withdrawProof } from './advance';
import { checkout, expireLeases, getLease, heartbeat, nextTask, release, releaseSubmitted, submit } from './leases';
import { DeskError, type DeskErrorCode, type Task } from './types';

export interface Env {
  DB: D1Database;
  ADMIN_TOKEN: string;
  CONTENT_BASE_URL: string;
}

const STATUS: Record<DeskErrorCode, number> = {
  bad_request: 400,
  unauthorized: 401,
  excluded: 403,
  not_found: 404,
  task_full: 409,
  task_not_open: 409,
  already_held: 409,
  lease_not_active: 410,
  too_many_leases: 429,
};

const GithubUser = z.string().regex(GITHUB_USER_RE);
const LeaseId = z.string().regex(LEASE_ID_RE);
const ProofId = z.string().min(1).max(200).regex(/^[A-Za-z0-9._-]+$/);

const taskJson = (t: Task) => ({
  id: t.id,
  proof_id: t.proofId,
  type: t.type,
  node_id: t.nodeId,
  level: t.level,
  status: t.status,
  deps: t.deps,
});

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

app.get('/api/desk/next', async (c) => {
  const q = z.object({ user: GithubUser, type: TaskType.optional() }).safeParse(c.req.query());
  if (!q.success) throw new DeskError('bad_request');
  const t = await nextTask(c.env.DB, { githubUser: q.data.user, type: q.data.type, now: Date.now() });
  return t ? c.json({ task: taskJson(t) }) : c.body(null, 204);
});

app.post('/api/desk/checkout', async (c) => {
  const b = await body(c, z.object({ task_id: z.string().min(1).max(64), github_user: GithubUser }));
  const lease = await checkout(c.env.DB, b.task_id, b.github_user, Date.now());
  const full = await getLease(c.env.DB, lease.id);
  return c.json(
    {
      lease_id: lease.id,
      expires_at: lease.expiresAt,
      hard_expires_at: lease.hardExpiresAt,
      task: taskJson(full!.task),
      context_url: `${c.env.CONTENT_BASE_URL}/${full!.task.proofId}`,
    },
    201,
  );
});

app.post('/api/desk/heartbeat', async (c) => {
  const b = await body(c, z.object({ lease_id: LeaseId }));
  const l = await heartbeat(c.env.DB, b.lease_id, Date.now());
  return c.json({ expires_at: l.expiresAt });
});

app.post('/api/desk/release', async (c) => {
  const b = await body(c, z.object({ lease_id: LeaseId }));
  await release(c.env.DB, b.lease_id, Date.now());
  return c.body(null, 204);
});

app.get('/api/desk/lease/:id', async (c) => {
  const id = c.req.param('id');
  if (!LEASE_ID_RE.test(id)) throw new DeskError('not_found');
  const l = await getLease(c.env.DB, id);
  if (!l) throw new DeskError('not_found');
  return c.json({
    id: l.id,
    task_id: l.taskId,
    task_type: l.task.type,
    proof_id: l.task.proofId,
    node_id: l.task.nodeId,
    level: l.task.level,
    github_user: l.githubUser,
    status: l.status,
    task_status: l.task.status,
  });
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

app.use('/api/admin/*', async (c, next) => {
  const auth = c.req.header('authorization') ?? '';
  const token = c.env.ADMIN_TOKEN;
  if (!token || !timingSafeEqual(auth, `Bearer ${token}`)) throw new DeskError('unauthorized');
  await next();
});

app.post('/api/admin/proofs', async (c) => {
  const b = await body(c, z.object({ proof_id: ProofId }));
  await ingestProof(c.env.DB, b.proof_id, Date.now());
  return c.json({ ok: true }, 201);
});

const MergedEventBody = z.object({
  leaseId: LeaseId,
  prNumber: z.number().int().positive(),
  author: GithubUser,
  graphSha: z.string().regex(/^[0-9a-f]{64}$|^[A-Za-z0-9]{1,64}$/).optional(),
  graph: z
    .object({ root: z.string(), nodes: z.array(z.object({ id: z.string(), deps: z.array(z.string()) })) })
    .optional(),
});

app.post('/api/admin/events/merged', async (c) => {
  const ev = await body(c, MergedEventBody);
  await onMerged(c.env.DB, ev, Date.now());
  return c.json({ ok: true });
});

// Called by gate.yml once a PR passes: binds the lease to the PR and stops its hard cap.
app.post('/api/admin/leases/:id/submit', async (c) => {
  const id = LeaseId.safeParse(c.req.param('id'));
  if (!id.success) throw new DeskError('not_found');
  const b = await body(c, z.object({ pr_number: z.number().int().positive() }));
  await submit(c.env.DB, id.data, b.pr_number, Date.now());
  return c.json({ status: 'submitted' });
});

// Called by pr-closed.yml when an agent PR is closed without merging.
app.post('/api/admin/leases/:id/release', async (c) => {
  const id = LeaseId.safeParse(c.req.param('id'));
  if (!id.success) throw new DeskError('not_found');
  const b = await body(c, z.object({ pr_number: z.number().int().positive(), author: GithubUser }));
  await releaseSubmitted(c.env.DB, id.data, { prNumber: b.pr_number, author: b.author });
  return c.json({ status: 'released' });
});

app.post('/api/admin/proofs/:id/withdraw', async (c) => {
  const id = ProofId.safeParse(c.req.param('id'));
  if (!id.success) throw new DeskError('bad_request');
  const b = await body(c, z.object({ reason: z.string().min(1).max(500) }));
  await withdrawProof(c.env.DB, id.data, b.reason, Date.now());
  return c.json({ ok: true });
});

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(expireLeases(env.DB, Date.now()));
  },
} satisfies ExportedHandler<Env>;
