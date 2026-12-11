import { z } from 'zod';
import matter from 'gray-matter';
import type { KeyedStructure } from './structure';
import { Attention } from './proof-value';

/** structure: group a proof's declarations; draft: explain one claim; why: say in plain language why the result matters. */
export const TaskType = z.enum(['structure', 'draft', 'why']);
export type TaskType = z.infer<typeof TaskType>;
export const Level = z.enum(['summary', 'full']);
export type Level = z.infer<typeof Level>;

export const UPSTREAM_REPO = 'lefttosolve2/open-math-agents' as const;
export const LICENSE = 'Apache-2.0' as const;
export const EXTRACTOR_VERSION = '0.1.0' as const;
export const ROOT_DECL = 'OMA.solution' as const;

export const LEASE_ID_RE = /^L[a-z2-7]{12}$/;
export const GITHUB_USER_RE = /^[A-Za-z0-9-]{1,39}$/;
export const PARTIAL_PROOF_RE = /\.R\d+\.H\d+$/;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const SourceRecord = z.object({
  id: z.string().min(1),
  upstream: z.object({
    repo: z.literal(UPSTREAM_REPO),
    commit: z.string().regex(/^[0-9a-f]{7,40}$/),
  }),
  proofPath: z.string().min(1),
  statementPath: z.string().min(1),
  verdict: z.object({
    status: z.literal('confirmed'),
    pr: z.number().int().positive(),
    reviewed: isoDate,
    evidence: z.array(z.string()),
    /** The LeftToSolve reviewer's note: why the result is new (plain text). */
    note: z.string().max(20000).optional(),
  }),
  license: z.literal(LICENSE),
  /** The problem's fields (areas of mathematics) from LeftToSolve's catalogue, e.g. "Number Theory". */
  fields: z.array(z.string().min(1).max(80)).max(10).optional(),
  /** How well known the problem is, from LeftToSolve's catalogue (docs/superpowers/specs/2026-12-10-proof-value-scoring-design.md). */
  attention: Attention.optional(),
  withdrawn: z.object({ reason: z.string().min(1), date: isoDate }).optional(),
});
export type SourceRecord = z.infer<typeof SourceRecord>;

const DeclarationNode = z.object({
  id: z.string().min(1),
  kind: z.enum(['theorem', 'def', 'other']),
  statement: z.string(),
  deps: z.array(z.string()),
});

export const Declarations = z
  .object({
    proofId: z.string().min(1),
    extractorVersion: z.string().min(1),
    root: z.string().min(1),
    nodes: z.array(DeclarationNode),
    premises: z.array(z.string()),
  })
  .superRefine((g, ctx) => {
    const ids = new Set<string>();
    for (const n of g.nodes) {
      if (ids.has(n.id)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `duplicate node ${n.id}` });
      ids.add(n.id);
    }
    if (!ids.has(g.root)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `root ${g.root} is not a node` });
    for (const n of g.nodes)
      for (const d of n.deps)
        if (!ids.has(d)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `node ${n.id} depends on unknown ${d}` });
  });
export type Declarations = z.infer<typeof Declarations>;
export type ProofStatus = 'extracting' | 'open' | 'frozen' | 'withdrawn';

export const DraftFrontmatter = z.object({
  node: z.string().regex(/^[0-9a-f]{16}$/),
  level: Level,
  lease: z.string().regex(LEASE_ID_RE),
  leanRefs: z.array(z.string().min(1)).min(1),
});
export type DraftFrontmatter = z.infer<typeof DraftFrontmatter>;

export type MergedEvent = {
  leaseId: string;
  prNumber: number;
  author: string;
  /** Unix seconds of the merge. */
  mergedAt: number;
  structure?: KeyedStructure;
};

function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(canonicalJson).join(',') + ']';
  if (v !== null && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort();
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(o[k])).join(',') + '}';
  }
  return JSON.stringify(v);
}

export async function canonicalHash(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson(value));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function parseDraft(md: string): { frontmatter: DraftFrontmatter; body: string } {
  const parsed = yamlFrontMatter(md, 'draft');
  const fm = DraftFrontmatter.safeParse(parsed.data);
  if (!fm.success) throw new Error(`invalid draft: ${fm.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return { frontmatter: fm.data, body: parsed.content };
}

/** A "why it matters" note: plain language, for a reader with no specialist background. */
export const WhyFrontmatter = z.object({
  proof: z.string().min(1).max(200),
  lease: z.string().regex(LEASE_ID_RE),
});
export type WhyFrontmatter = z.infer<typeof WhyFrontmatter>;
/** Characters of body text (trimmed) a why note may have. */
export const WHY_MIN = 80;
export const WHY_MAX = 1200;

export function parseWhy(md: string): { frontmatter: WhyFrontmatter; body: string } {
  const parsed = yamlFrontMatter(md, 'why note');
  const fm = WhyFrontmatter.safeParse(parsed.data);
  if (!fm.success) throw new Error(`invalid why note: ${fm.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  const n = parsed.content.trim().length;
  if (n < WHY_MIN || n > WHY_MAX) throw new Error(`invalid why note: the text must be ${WHY_MIN} to ${WHY_MAX} characters (it is ${n})`);
  return { frontmatter: fm.data, body: parsed.content };
}

function yamlFrontMatter(md: string, what: string): matter.GrayMatterFile<string> {
  // Agent files are untrusted. gray-matter would eval `---js` front matter, so only a plain YAML fence is
  // accepted, and the JS engines are replaced with ones that refuse.
  if (!/^---\r?\n/.test(md)) throw new Error(`invalid ${what}: must start with a "---" YAML front matter fence`);
  const refuse = () => {
    throw new Error('only YAML front matter is allowed');
  };
  try {
    // A fresh options object also keeps gray-matter from serving a cached result.
    return matter(md, { language: 'yaml', engines: { js: refuse, javascript: refuse, coffee: refuse, coffeescript: refuse, cson: refuse } } as Parameters<typeof matter>[1]);
  } catch (e) {
    throw new Error(`invalid ${what}: ${(e as Error).message}`);
  }
}

export function allowedPath(
  t: { type: TaskType; proofId: string; nodeKey: string | null; level: Level | null },
  lease: { id: string; githubUser: string },
): string {
  const base = `content/proofs/${t.proofId}`;
  const user = lease.githubUser.toLowerCase();
  switch (t.type) {
    case 'structure':
      return `${base}/structures/${user}-${lease.id}.json`;
    case 'draft':
      if (!t.nodeKey || !/^[0-9a-f]{16}$/.test(t.nodeKey) || !t.level) throw new Error('draft task needs a node key and level');
      return `${base}/drafts/${t.nodeKey}/${t.level}/${user}-${lease.id}.md`;
    case 'why':
      return `${base}/why/${user}-${lease.id}.md`;
  }
}

const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
export function newLeaseId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return 'L' + Array.from(bytes, (b) => B32[b & 31]).join('');
}

export * from './structure';
export * from './votes';
export * from './ratings';
export * from './gate-codes';
export * from './proof-value';
export * from './steering';
