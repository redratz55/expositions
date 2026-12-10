import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  byCodePoint, canonicalHash, Declarations, groupingHash, nodeKey, parseDraft, parseWhy, rootNodeId, SourceRecord, Structure,
  structureDeps, validateStructure, type Level, computeShare, interestScore, tangleRaw, tangleScores, type InterestScore, type TangleRaw,
} from '@expositions/schema';
import { rankWhy } from './interest';
import { leanLines, parseStatementHeader, proofKind, sourceLabel, type ProofKind } from './browse';
import { renderMarkdown } from './markdown';

export type DraftView = { author: string; leaseId: string; html: string; leanRefs: string[]; mergedAt: number };
/** A plain-language note on why the result matters (content/proofs/<id>/why/<user>-<lease>.md). */
export type WhyView = { author: string; leaseId: string; html: string; mergedAt: number };
export type StructureStatus = 'live' | 'superseded' | 'duplicate';
export type StructureView = {
  author: string;
  leaseId: string;
  mergedAt: number;
  status: StructureStatus;
  leading: boolean;
  structure: Structure;
  /** node id → ids of the nodes it depends on (computed from declarations). */
  deps: Record<string, string[]>;
  /** node id → node key (shared by every structure grouping the same declarations). */
  keys: Record<string, string>;
  /** node id → rendered statement. */
  statementHtml: Record<string, string>;
  /** node id → its declarations' Lean statements, in the node's order (from declarations.json). */
  lean: Record<string, LeanDecl[]>;
  /** Dependencies first, root node last. */
  order: string[];
  rootId: string;
};
/** One structure's version of a node's title and statement (the claim as worded). */
export type Wording = {
  leaseId: string; author: string; kind: Structure['nodes'][number]['kind']; title: string; statementHtml: string; lean: LeanDecl[];
};
/** A declaration's name and its Lean statement, shown beside the claim it belongs to. */
export type LeanDecl = { name: string; statement: string };
export type ProofView = {
  id: string;
  source: SourceRecord;
  declarations: Declarations | null;
  /** Valid structures in merge order. */
  structures: StructureView[];
  /** node key → level → leading draft, how many others, and every version in merge order. */
  drafts: Record<string, Partial<Record<Level, { leading: DraftView; others: number; all: DraftView[] }>>>;
  /** node key → the wording shown (rated leader, else the leading structure's) and every live version. */
  wordings: Record<string, { leading: Wording; all: Wording[] }>;
  /** Why it matters: the rated leader (else the earliest), how many others, every version in merge order; null if none. */
  why: { leading: WhyView; others: number; all: WhyView[] } | null;
  /** content/proofs/<id>/verified.json, written by the owner's verify workflow; null if absent or malformed. */
  verified: Verified | null;
  /** What the proof is about, for finding it: from statement.lean's header, the id and the main theorem. */
  label: ProofLabel;
  /** How worth explaining it is (docs/superpowers/specs/2026-12-10-proof-value-scoring-design.md). */
  interest: ProofInterest;
};
export type ProofInterest = {
  /** 0–100. */
  score: number;
  /** Points per term; they sum to the score before rounding. */
  parts: InterestScore['parts'];
  /** Share of code lines that are computation; null without original.lean. */
  computeShare: number | null;
  /** 0–1 against every proof on the site; null without original.lean. Never shown as a number. */
  tangle: number | null;
  /** Signals in the top fifth, e.g. "deeply nested". */
  tangleTags: string[];
  /** The raw tangle signals, kept in the build output so the weights can be checked later. */
  tangleRaw: TangleRaw | null;
  /** "Want this explained" presses, from the desk at build time. */
  wants: number;
  /** The parts in words: "Well known on MathOverflow (12 votes, 900 views) · deeply nested". */
  why: string;
};
export type ProofLabel = { title: string; excerpt: string; source: string; sourceUrl: string | null; kind: ProofKind; fields: string[]; leanLines: number | null };
/** Pool key → leading item id, from the desk's /api/votes/leaders (see @expositions/schema votes). */
export type Leaders = Record<string, string>;

/** Topological order: dependencies before dependents, ties by id, root last. */
export function orderNodes(s: Structure, deps: Map<string, string[]>, rootId: string): string[] {
  const ids = s.nodes.map((n) => n.id);
  const indeg = new Map(ids.map((id) => [id, 0]));
  const users = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const id of ids)
    for (const d of new Set(deps.get(id) ?? [])) {
      indeg.set(id, indeg.get(id)! + 1);
      users.get(d)?.push(id);
    }
  const ready = ids.filter((id) => indeg.get(id) === 0 && id !== rootId);
  const out: string[] = [];
  while (ready.length) {
    ready.sort(byCodePoint);
    const id = ready.shift()!;
    out.push(id);
    for (const u of users.get(id)!) {
      indeg.set(u, indeg.get(u)! - 1);
      if (indeg.get(u) === 0 && u !== rootId) ready.push(u);
    }
  }
  const placed = new Set(out);
  const rest = ids.filter((id) => !placed.has(id) && id !== rootId).sort(byCodePoint);
  return ids.includes(rootId) ? [...out, ...rest, rootId] : [...out, ...rest];
}

/**
 * Statuses from the whole set, as the desk computes them (desk/src/advance.ts): superseded when the
 * same handle has a later structure; otherwise duplicate when another handle's latest structure has the
 * same grouping and an earlier claim to it (a claim starts at the first of a handle's unbroken run of
 * submissions with that grouping); live otherwise. `list` is in merge order.
 */
export function structureStatuses(list: { author: string; grouping: string }[]): StructureStatus[] {
  const latest = list.map((s, i) => !list.some((o, j) => j > i && o.author === s.author));
  const claim = list.map((s, i) => {
    let c = i;
    for (let j = i - 1; j >= 0; j--) {
      if (list[j].author !== s.author) continue;
      if (list[j].grouping !== s.grouping) break;
      c = j;
    }
    return c;
  });
  return list.map((s, i) => {
    if (!latest[i]) return 'superseded';
    const dup = list.some((o, j) => latest[j] && o.author !== s.author && o.grouping === s.grouping && claim[j] < claim[i]);
    return dup ? 'duplicate' : 'live';
  });
}

/**
 * Unix time (seconds) of the commit that added `relPath`; Infinity if it is not committed.
 * Needs full history (fetch-depth: 0): in a shallow clone every file looks added by the tip.
 */
export function mergedAtFromGit(repoRoot: string): (relPath: string) => Promise<number> {
  const run = promisify(execFile);
  return async (relPath) => {
    try {
      const { stdout } = await run('git', ['log', '--diff-filter=A', '--format=%ct', '--', relPath], { cwd: repoRoot });
      const lines = stdout.trim().split('\n').filter(Boolean);
      const t = Number(lines.at(-1));
      return lines.length && Number.isFinite(t) ? t : Number.POSITIVE_INFINITY;
    } catch {
      return Number.POSITIVE_INFINITY;
    }
  };
}

const DRAFT_FILE = /^([a-z0-9-]{1,39})-(L[a-z2-7]{12})\.md$/;
const STRUCTURE_FILE = /^([a-z0-9-]{1,39})-(L[a-z2-7]{12})\.json$/;
const KEY_DIR = /^[0-9a-f]{16}$/;

async function readJson(file: string): Promise<unknown> {
  return JSON.parse(await readFile(file, 'utf8'));
}

async function subdirs(dir: string): Promise<string[]> {
  if (!existsSync(dir)) return [];
  return (await readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort();
}

async function files(dir: string): Promise<string[]> {
  if (!existsSync(dir)) return [];
  return (await readdir(dir, { withFileTypes: true })).filter((d) => d.isFile()).map((d) => d.name).sort();
}

async function loadStructures(
  pdir: string,
  d: Declarations,
  rel: (abs: string) => string,
  mergedAt: (relPath: string) => Promise<number>,
  leaders: Leaders,
): Promise<StructureView[]> {
  const sha = await canonicalHash(d);
  const leanOf = new Map(d.nodes.map((n) => [n.id, n.statement]));
  const raw: (Omit<StructureView, 'status' | 'leading'> & { grouping: string })[] = [];
  for (const f of await files(path.join(pdir, 'structures'))) {
    const m = STRUCTURE_FILE.exec(f);
    if (!m) continue;
    let json: unknown;
    try {
      json = await readJson(path.join(pdir, 'structures', f));
    } catch {
      continue;
    }
    // The gate enforces this; be strict anyway, and never show a structure that fails it.
    if (validateStructure(d, sha, json, d.proofId).length) continue;
    const s = Structure.parse(json);
    const deps = structureDeps(d, s);
    const rootId = rootNodeId(s, d.root);
    const keys: Record<string, string> = {};
    const statementHtml: Record<string, string> = {};
    const lean: Record<string, LeanDecl[]> = {};
    for (const n of s.nodes) {
      keys[n.id] = await nodeKey(n.decls);
      statementHtml[n.id] = await renderMarkdown(n.statement);
      lean[n.id] = n.decls.map((name) => ({ name, statement: leanOf.get(name)! }));
    }
    raw.push({
      author: m[1], leaseId: m[2], mergedAt: await mergedAt(rel(path.join(pdir, 'structures', f))), structure: s,
      deps: Object.fromEntries(deps), keys, statementHtml, lean, order: orderNodes(s, deps, rootId), rootId,
      grouping: await groupingHash(s),
    });
  }
  raw.sort((a, b) => a.mergedAt - b.mergedAt || byCodePoint(a.leaseId, b.leaseId));
  const statuses = structureStatuses(raw);
  // The rated leader leads if it is live; otherwise the earliest live structure (the rule before voting).
  const rated = raw.findIndex((r, i) => statuses[i] === 'live' && `s:${r.leaseId}` === leaders[`s:${d.proofId}`]);
  const leadIdx = rated >= 0 ? rated : statuses.indexOf('live');
  return raw.map(({ grouping: _g, ...v }, i) => ({ ...v, status: statuses[i], leading: i === leadIdx }));
}

/**
 * Load every proof under `<dir>/proofs`. `mergedAt` receives paths relative to `dir`'s parent
 * (i.e. `content/proofs/...` when `dir` is the repo's content directory).
 */
export async function loadProofs(
  dir: string,
  mergedAt: (relPath: string) => Promise<number>,
  leaders: Leaders = {},
  wants: Record<string, number> = {},
): Promise<ProofView[]> {
  const proofsDir = path.join(dir, 'proofs');
  const rel = (abs: string) => path.relative(path.dirname(dir), abs).split(path.sep).join('/');
  const out: Omit<ProofView, 'interest'>[] = [];
  const raws: Record<string, TangleRaw | null> = {};
  const shares: Record<string, number | null> = {};
  for (const id of await subdirs(proofsDir)) {
    const pdir = path.join(proofsDir, id);
    const sourceFile = path.join(pdir, 'source.json');
    if (!existsSync(sourceFile)) continue;
    const source = SourceRecord.parse(await readJson(sourceFile));
    const declFile = path.join(pdir, 'declarations.json');
    const parsed = existsSync(declFile) ? Declarations.safeParse(await readJson(declFile)) : null;
    const declarations = parsed?.success && parsed.data.proofId === id ? parsed.data : null;
    const structures = declarations ? await loadStructures(pdir, declarations, rel, mergedAt, leaders) : [];

    const drafts: ProofView['drafts'] = {};
    const candidates: Record<string, Partial<Record<Level, DraftView[]>>> = {};
    for (const key of await subdirs(path.join(pdir, 'drafts'))) {
      if (!KEY_DIR.test(key)) continue;
      for (const level of await subdirs(path.join(pdir, 'drafts', key))) {
        if (level !== 'full' && level !== 'summary') continue;
        const ldir = path.join(pdir, 'drafts', key, level);
        for (const f of await files(ldir)) {
          const m = DRAFT_FILE.exec(f);
          if (!m) continue;
          let d;
          try {
            d = parseDraft(await readFile(path.join(ldir, f), 'utf8'));
          } catch {
            continue;
          }
          // The path must agree with the front matter (the gate enforces this; be strict anyway).
          const fm = d.frontmatter;
          if (fm.node !== key || fm.level !== level || fm.lease !== m[2]) continue;
          const view: DraftView = {
            author: m[1],
            leaseId: m[2],
            html: await renderMarkdown(d.body),
            leanRefs: fm.leanRefs,
            mergedAt: await mergedAt(rel(path.join(ldir, f))),
          };
          ((candidates[key] ??= {})[level] ??= []).push(view);
        }
      }
    }
    for (const [key, levels] of Object.entries(candidates))
      for (const [level, list] of Object.entries(levels) as [Level, DraftView[]][]) {
        list.sort((a, b) => a.mergedAt - b.mergedAt || byCodePoint(a.leaseId, b.leaseId));
        const rated = list.find((v) => `d:${v.leaseId}` === leaders[`d:${id}:${key}:${level}`]);
        (drafts[key] ??= {})[level] = { leading: rated ?? list[0], others: list.length - 1, all: list };
      }

    const whys: WhyView[] = [];
    const wdir = path.join(pdir, 'why');
    for (const f of await files(wdir)) {
      const m = DRAFT_FILE.exec(f);
      if (!m) continue;
      let w;
      try {
        w = parseWhy(await readFile(path.join(wdir, f), 'utf8'));
      } catch {
        continue;
      }
      // The path must agree with the front matter (the gate enforces this; be strict anyway).
      if (w.frontmatter.proof !== id || w.frontmatter.lease !== m[2]) continue;
      whys.push({ author: m[1], leaseId: m[2], html: await renderMarkdown(w.body), mergedAt: await mergedAt(rel(path.join(wdir, f))) });
    }
    whys.sort((a, b) => a.mergedAt - b.mergedAt || byCodePoint(a.leaseId, b.leaseId));
    const whyLead = whys.find((v) => `w:${v.leaseId}` === leaders[`w:${id}`]) ?? whys[0];
    const why = whyLead ? { leading: whyLead, others: whys.length - 1, all: whys } : null;

    const wordings: ProofView['wordings'] = {};
    const lead = structures.find((s) => s.leading);
    for (const sv of structures.filter((x) => x.status === 'live'))
      for (const n of sv.structure.nodes) {
        const key = sv.keys[n.id];
        const w: Wording = { leaseId: sv.leaseId, author: sv.author, kind: n.kind, title: n.title, statementHtml: sv.statementHtml[n.id], lean: sv.lean[n.id] };
        (wordings[key] ??= { leading: w, all: [] }).all.push(w);
      }
    for (const [key, w] of Object.entries(wordings)) {
      const fromLead = w.all.find((x) => x.leaseId === lead?.leaseId);
      w.leading = w.all.find((x) => `t:${x.leaseId}:${key}` === leaders[`t:${id}:${key}`]) ?? fromLead ?? w.all[0];
    }

    const verifiedFile = path.join(pdir, 'verified.json');
    const verified = existsSync(verifiedFile) ? parseVerified(await readJson(verifiedFile).catch(() => null)) : null;
    const readText = async (name: string) => (existsSync(path.join(pdir, name)) ? readFile(path.join(pdir, name), 'utf8') : null);
    const header = parseStatementHeader((await readText('statement.lean')) ?? '');
    const original = await readText('original.lean');
    const label: ProofLabel = {
      title: header?.title ?? id,
      excerpt: header?.excerpt ?? '',
      source: sourceLabel(id, header?.sourceUrl ?? null),
      sourceUrl: header?.sourceUrl ?? null,
      kind: proofKind(declarations?.root ?? null, declarations ? null : original),
      fields: source.fields ?? [],
      leanLines: leanLines(original),
    };
    raws[id] = tangleRaw(original, declarations);
    shares[id] = computeShare(original);
    out.push({ id, source, declarations, structures, drafts, wordings, why, verified, label });
  }
  // Tangle is relative to every proof on the site, so it is scored once the whole corpus is read.
  const tangles = tangleScores(raws);
  return out.map((p) => {
    const t = tangles[p.id] ?? null;
    const n = Math.max(0, Math.floor(Number(wants[p.id]) || 0));
    const s = interestScore({ fame: p.source.attention?.fame, computeShare: shares[p.id], tangle: t?.score ?? null, wants: n });
    const tags = t?.tags ?? [];
    return {
      ...p,
      interest: {
        score: s.score, parts: s.parts, computeShare: shares[p.id], tangle: t?.score ?? null, tangleTags: tags, tangleRaw: raws[p.id],
        wants: n, why: rankWhy(p.source.attention, shares[p.id], tags, n),
      },
    };
  });
}

/**
 * The versions a fully explained proof shows: the leading structure, and for each of its nodes the
 * wording (`<key>/title`) and the leading full explanation (`<key>/full`), plus the summary
 * (`<rootKey>/summary`). Null while any step or the summary is unexplained.
 */
export type Snapshot = { proofId: string; structure: string; versions: Record<string, string> };

/** A human expert's check of a snapshot: who, when, and exactly which versions they read. */
export type Verified = { by: string; date: string; note?: string; structure: string; versions: Record<string, string> };

export function explainedSnapshot(p: ProofView): Snapshot | null {
  const lead = p.structures.find((s) => s.leading);
  if (!lead) return null;
  const versions: Record<string, string> = {};
  for (const id of lead.order) {
    const key = lead.keys[id];
    const full = p.drafts[key]?.full;
    const words = p.wordings[key]?.leading;
    if (!full || !words) return null;
    versions[`${key}/title`] = words.leaseId;
    versions[`${key}/full`] = full.leading.leaseId;
  }
  const rootKey = lead.keys[lead.rootId];
  const summary = p.drafts[rootKey]?.summary;
  if (!summary) return null;
  versions[`${rootKey}/summary`] = summary.leading.leaseId;
  return { proofId: p.id, structure: lead.leaseId, versions };
}

/** The verification, only while the page still shows exactly the versions that were verified. */
export function currentVerification(p: ProofView): Verified | null {
  const v = p.verified;
  const snap = explainedSnapshot(p);
  if (!v || !snap || v.structure !== snap.structure) return null;
  const shown = Object.entries(snap.versions);
  if (shown.length !== Object.keys(v.versions).length) return null;
  return shown.every(([k, lease]) => v.versions[k] === lease) ? v : null;
}

function parseVerified(raw: unknown): Verified | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const str = (x: unknown, max: number) => typeof x === 'string' && x.length > 0 && x.length <= max;
  if (!str(r.by, 200) || !(typeof r.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date)) || !str(r.structure, 64)) return null;
  if (r.note !== undefined && !(typeof r.note === 'string' && r.note.length <= 1000)) return null;
  if (!r.versions || typeof r.versions !== 'object') return null;
  const versions = Object.entries(r.versions as Record<string, unknown>);
  if (!versions.every(([, x]) => str(x, 64))) return null;
  return {
    by: r.by as string, date: r.date as string, structure: r.structure as string,
    versions: Object.fromEntries(versions) as Record<string, string>,
    ...(typeof r.note === 'string' && r.note ? { note: r.note } : {}),
  };
}

/** Where a proof is in the pipeline, for the browse tabs. Withdrawn proofs are listed apart. */
export type BrowseStatus = 'waiting' | 'needs-structure' | 'being-explained' | 'explained' | 'verified';

export function browseStatus(p: ProofView): BrowseStatus {
  if (!p.declarations) return 'waiting';
  if (!p.structures.some((s) => s.leading)) return 'needs-structure';
  if (currentVerification(p)) return 'verified';
  return explainedSnapshot(p) ? 'explained' : 'being-explained';
}

/** Steps of the leading structure with a merged full explanation, out of all its steps; null without a structure. */
export function stepsProgress(p: ProofView): { done: number; total: number } | null {
  const lead = p.structures.find((s) => s.leading);
  if (!lead) return null;
  return { done: lead.order.filter((id) => p.drafts[lead.keys[id]]?.full).length, total: lead.order.length };
}
