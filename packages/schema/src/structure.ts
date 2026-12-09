/**
 * Structures: a blueprint of one proof. Each node groups whole declarations from the proof's
 * declarations.json; node dependencies are computed from the declarations, never authored.
 * The gate, the desk and the site all use these functions, so they agree on every rule.
 */
import { z } from 'zod';
import { canonicalHash, ROOT_DECL, type Declarations } from './index';
import type { GateCode, GateIssue } from './gate-codes';

export const NODE_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const NODE_KEY_RE = /^[0-9a-f]{16}$/;
export const MAX_TITLE = 120;
export const MAX_STATEMENT = 4000;
/** A part is a section heading that groups the nodes of a big structure; it changes no key or grouping. */
export const MAX_PART = 80;

export const StructureNode = z.object({
  id: z.string(),
  kind: z.enum(['definition', 'lemma', 'theorem']),
  title: z.string(),
  statement: z.string(),
  decls: z.array(z.string()),
  part: z.string().optional(),
});
export type StructureNode = z.infer<typeof StructureNode>;

export const Structure = z.object({
  proofId: z.string(),
  declarationsSha: z.string(),
  nodes: z.array(StructureNode),
});
export type Structure = z.infer<typeof Structure>;

export type KeyedStructure = {
  groupingHash: string;
  rootKey: string;
  nodes: { key: string; decls: string[]; deps: string[] }[];
};

/** Declaration names are opaque strings: compare by code point, never by locale. */
export function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

const sorted = (xs: Iterable<string>) => [...xs].sort(byCodePoint);

export async function nodeKey(decls: string[]): Promise<string> {
  return (await canonicalHash(sorted(decls))).slice(0, 16);
}

export async function groupingHash(s: Structure): Promise<string> {
  const groups = s.nodes.map((n) => sorted(n.decls)).sort((a, b) => byCodePoint(JSON.stringify(a), JSON.stringify(b)));
  return canonicalHash(groups);
}

export function rootNodeId(s: Structure, rootDecl: string = ROOT_DECL): string {
  const n = s.nodes.find((x) => x.decls.includes(rootDecl));
  if (!n) throw new Error(`no node holds ${rootDecl}`);
  return n.id;
}

/** Node id → ids of the nodes it depends on (sorted, no self-edges). Assumes each declaration is in one node. */
export function structureDeps(d: Declarations, s: Structure): Map<string, string[]> {
  const owner = new Map<string, string>();
  for (const n of s.nodes) for (const decl of n.decls) owner.set(decl, n.id);
  const declDeps = new Map(d.nodes.map((n) => [n.id, n.deps]));
  const out = new Map<string, string[]>();
  for (const n of s.nodes) {
    const deps = new Set<string>();
    for (const decl of n.decls)
      for (const dep of declDeps.get(decl) ?? []) {
        const o = owner.get(dep);
        if (o !== undefined && o !== n.id) deps.add(o);
      }
    out.set(n.id, sorted(deps));
  }
  return out;
}

function hasCycle(deps: Map<string, string[]>): boolean {
  const indeg = new Map([...deps.keys()].map((k) => [k, 0]));
  for (const ds of deps.values()) for (const t of ds) indeg.set(t, (indeg.get(t) ?? 0) + 1);
  const ready = [...indeg].filter(([, v]) => v === 0).map(([k]) => k);
  let seen = 0;
  while (ready.length) {
    const k = ready.pop()!;
    seen++;
    for (const t of deps.get(k) ?? []) {
      indeg.set(t, indeg.get(t)! - 1);
      if (indeg.get(t) === 0) ready.push(t);
    }
  }
  return seen !== deps.size;
}

/** Every reason `raw` is not a valid structure of proof `proofId` over `d`; empty when valid. Duplicates are not checked here. */
export function validateStructure(d: Declarations, declarationsSha: string, raw: unknown, proofId: string): string[] {
  return validateStructureIssues(d, declarationsSha, raw, proofId).map((i) => i.message);
}

/** validateStructure's reasons, each with its gate code. */
export function validateStructureIssues(d: Declarations, declarationsSha: string, raw: unknown, proofId: string): GateIssue[] {
  const parsed = Structure.safeParse(raw);
  if (!parsed.success)
    return parsed.error.issues.map((i) => ({ code: 'schema' as const, message: `${i.path.join('.') || 'structure'}: ${i.message}` }));
  const s = parsed.data;
  const errors: GateIssue[] = [];
  const add = (code: GateCode, message: string) => void errors.push({ code, message });
  if (s.proofId !== proofId) add('proof_mismatch', `proofId ${s.proofId} does not match ${proofId}`);
  if (s.declarationsSha !== declarationsSha) add('stale_declarations', 'declarationsSha does not match the current declarations.json');

  const ids = new Set<string>();
  for (const n of s.nodes) {
    if (!NODE_ID_RE.test(n.id)) add('bad_node_id', `node id ${JSON.stringify(n.id)} must match ${NODE_ID_RE}`);
    if (ids.has(n.id)) add('duplicate_node_id', `duplicate node id ${n.id}`);
    ids.add(n.id);
    if (n.title.length > MAX_TITLE) add('title_too_long', `node ${n.id}: title is longer than ${MAX_TITLE} characters`);
    if (n.statement.length > MAX_STATEMENT) add('statement_too_long', `node ${n.id}: statement is longer than ${MAX_STATEMENT} characters`);
    if (n.decls.length === 0) add('empty_node', `node ${n.id} has no declarations`);
  }

  // Parts: none, or one on every node except the root (which may have one or not).
  for (const n of s.nodes)
    if (n.part !== undefined && (n.part.trim() === '' || n.part.length > MAX_PART))
      add('part_too_long', `node ${n.id}: part must be 1 to ${MAX_PART} characters`);
  const rootN = s.nodes.find((n) => n.decls.includes(d.root));
  const steps = s.nodes.filter((n) => n !== rootN);
  if (steps.some((n) => n.part !== undefined))
    for (const n of steps) if (n.part === undefined) add('part_missing', `node ${n.id} has no part, but other nodes do`);

  const known = new Set(d.nodes.map((n) => n.id));
  const placed = new Map<string, string>();
  let coverOk = true;
  for (const n of s.nodes)
    for (const decl of n.decls) {
      if (!known.has(decl)) {
        add('unknown_declaration', `node ${n.id}: unknown declaration ${decl}`);
        coverOk = false;
      } else if (placed.has(decl)) {
        add('declaration_twice', `declaration ${decl} is in both ${placed.get(decl)} and ${n.id}`);
        coverOk = false;
      } else placed.set(decl, n.id);
    }
  for (const decl of sorted(known))
    if (!placed.has(decl)) {
      add('declaration_missing', `declaration ${decl} is in no node`);
      coverOk = false;
    }

  if (coverOk && ids.size === s.nodes.length) {
    if (hasCycle(structureDeps(d, s))) add('cycle', 'the node dependencies have a cycle');
    const root = s.nodes.find((n) => n.decls.includes(d.root));
    if (root && root.kind !== 'theorem') add('root_not_theorem', `node ${root.id} holds ${d.root} and must have kind theorem`);
  }
  return errors;
}

/** The structure as the desk stores it: nodes by key, dependencies as keys. */
export async function keyStructure(d: Declarations, s: Structure): Promise<KeyedStructure> {
  const deps = structureDeps(d, s);
  const keyOf = new Map<string, string>();
  for (const n of s.nodes) keyOf.set(n.id, await nodeKey(n.decls));
  return {
    groupingHash: await groupingHash(s),
    rootKey: keyOf.get(rootNodeId(s, d.root))!,
    nodes: s.nodes.map((n) => ({
      key: keyOf.get(n.id)!,
      decls: sorted(n.decls),
      deps: sorted((deps.get(n.id) ?? []).map((id) => keyOf.get(id)!)),
    })),
  };
}
