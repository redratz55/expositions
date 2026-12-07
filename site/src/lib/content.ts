import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { Graph, nodeSegment, parseDraft, SourceRecord, type Level } from '@exposition/schema';
import { renderMarkdown } from './markdown';

export type DraftView = { author: string; leaseId: string; html: string; leanRefs: string[]; mergedAt: number };
export type ProofView = {
  id: string;
  source: SourceRecord;
  graph: Graph | null;
  order: string[];
  drafts: Record<string, Partial<Record<Level, { leading: DraftView; others: number }>>>;
};

/** Topological order: dependencies before dependents, ties by id, root last. */
export function orderNodes(g: Graph): string[] {
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  const indeg = new Map(g.nodes.map((n) => [n.id, 0]));
  const users = new Map<string, string[]>(g.nodes.map((n) => [n.id, []]));
  for (const n of g.nodes)
    for (const d of new Set(n.deps)) {
      indeg.set(n.id, indeg.get(n.id)! + 1);
      users.get(d)!.push(n.id);
    }
  const ready = g.nodes.filter((n) => indeg.get(n.id) === 0 && n.id !== g.root).map((n) => n.id);
  const out: string[] = [];
  while (ready.length) {
    ready.sort();
    const id = ready.shift()!;
    out.push(id);
    for (const u of users.get(id)!) {
      indeg.set(u, indeg.get(u)! - 1);
      if (indeg.get(u) === 0 && u !== g.root) ready.push(u);
    }
  }
  // Anything left is in a cycle (the schema does not forbid one); keep it visible, sorted.
  const placed = new Set(out);
  const rest = [...byId.keys()].filter((id) => !placed.has(id) && id !== g.root).sort();
  return byId.has(g.root) ? [...out, ...rest, g.root] : [...out, ...rest];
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

async function readJson(file: string): Promise<unknown> {
  return JSON.parse(await readFile(file, 'utf8'));
}

async function subdirs(dir: string): Promise<string[]> {
  if (!existsSync(dir)) return [];
  return (await readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort();
}

/**
 * Load every proof under `<dir>/proofs`. `mergedAt` receives paths relative to `dir`'s parent
 * (i.e. `content/proofs/...` when `dir` is the repo's content directory).
 */
export async function loadProofs(dir: string, mergedAt: (relPath: string) => Promise<number>): Promise<ProofView[]> {
  const proofsDir = path.join(dir, 'proofs');
  const rel = (abs: string) => path.relative(path.dirname(dir), abs).split(path.sep).join('/');
  const out: ProofView[] = [];
  for (const id of await subdirs(proofsDir)) {
    const pdir = path.join(proofsDir, id);
    const sourceFile = path.join(pdir, 'source.json');
    if (!existsSync(sourceFile)) continue;
    const source = SourceRecord.parse(await readJson(sourceFile));
    const graphFile = path.join(pdir, 'graph.json');
    const parsed = existsSync(graphFile) ? Graph.safeParse(await readJson(graphFile)) : null;
    const graph = parsed?.success ? parsed.data : null;

    const drafts: ProofView['drafts'] = {};
    const candidates: Record<string, Partial<Record<Level, DraftView[]>>> = {};
    for (const seg of await subdirs(path.join(pdir, 'drafts'))) {
      for (const level of await subdirs(path.join(pdir, 'drafts', seg))) {
        if (level !== 'full' && level !== 'summary') continue;
        const ldir = path.join(pdir, 'drafts', seg, level);
        for (const f of (await readdir(ldir)).sort()) {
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
          if (nodeSegment(fm.node) !== seg || fm.level !== level || fm.lease !== m[2]) continue;
          if (graph && !graph.nodes.some((n) => n.id === fm.node)) continue;
          const view: DraftView = {
            author: m[1],
            leaseId: m[2],
            html: await renderMarkdown(d.body),
            leanRefs: fm.leanRefs,
            mergedAt: await mergedAt(rel(path.join(ldir, f))),
          };
          ((candidates[fm.node] ??= {})[level] ??= []).push(view);
        }
      }
    }
    for (const [node, levels] of Object.entries(candidates))
      for (const [level, list] of Object.entries(levels) as [Level, DraftView[]][]) {
        list.sort((a, b) => a.mergedAt - b.mergedAt || a.leaseId.localeCompare(b.leaseId));
        (drafts[node] ??= {})[level] = { leading: list[0], others: list.length - 1 };
      }

    out.push({ id, source, graph, order: graph ? orderNodes(graph) : [], drafts });
  }
  return out;
}
