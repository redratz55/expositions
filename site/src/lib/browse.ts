/** Labels for finding proofs: title, excerpt and source from statement.lean, and proof or disproof. */

export type StatementHeader = { title: string; sourceUrl: string | null; excerpt: string };
export type ProofKind = 'proof' | 'disproof';

const EXCERPT_MAX = 240;

/**
 * Read the `/-! ... -/` header LeftToSolve statement files start with: `# Title`, a `Source: <url> ...` and
 * `Credit: ...` paragraph, then a description. The excerpt is the first paragraph that is neither the title nor
 * the source/credit one, with Lean's backticks removed. Null when the file has no header comment.
 */
export function parseStatementHeader(text: string): StatementHeader | null {
  const m = /\/-!([\s\S]*?)-\//.exec(text);
  if (!m) return null;
  const paras = m[1].split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  let title = '';
  let sourceUrl: string | null = null;
  let excerpt = '';
  for (const p of paras) {
    const t = /^#\s+(.+)$/m.exec(p);
    if (!title && t && p.startsWith('#')) {
      title = t[1].trim();
      continue;
    }
    if (/^(Source|Credit):/m.test(p)) {
      sourceUrl ??= /Source:\s*(https?:\/\/\S+?)[),]?(?:\s|$)/.exec(p)?.[1] ?? null;
      continue;
    }
    if (!excerpt) excerpt = p.replace(/`/g, '').replace(/\s+/g, ' ');
  }
  if (!title) return null;
  return { title, sourceUrl, excerpt: clip(excerpt) };
}

function clip(s: string): string {
  if (s.length <= EXCERPT_MAX) return s;
  const cut = s.slice(0, EXCERPT_MAX);
  const space = cut.lastIndexOf(' ');
  return (space > 0 ? cut.slice(0, space) : cut).replace(/[\s,;:]+$/, '') + '…';
}

const BY_PREFIX: [string, string][] = [['arxiv-', 'arXiv paper'], ['mo-', 'MathOverflow'], ['erdos-', 'Erdős Problems']];
const BY_HOST: Record<string, string> = { 'arxiv.org': 'arXiv paper', 'mathoverflow.net': 'MathOverflow', 'www.erdosproblems.com': 'Erdős Problems', 'erdosproblems.com': 'Erdős Problems' };

/** Where the problem comes from: by the proof id's prefix, else the source link's host, else "Other". */
export function sourceLabel(id: string, sourceUrl: string | null): string {
  for (const [p, label] of BY_PREFIX) if (id.startsWith(p)) return label;
  if (sourceUrl) {
    try {
      const host = new URL(sourceUrl).hostname;
      return BY_HOST[host] ?? host;
    } catch {
      /* not a URL */
    }
  }
  return 'Other';
}

/** Disproof when the main theorem is OMA.disproof: from the declarations' root, else the proof file. */
export function proofKind(root: string | null, originalLean: string | null): ProofKind {
  if (root) return root === 'OMA.disproof' ? 'disproof' : 'proof';
  return originalLean && /\btheorem\s+OMA\.disproof\b/.test(originalLean) && !/\btheorem\s+OMA\.solution\b/.test(originalLean)
    ? 'disproof'
    : 'proof';
}

/** How long the Lean proof is: lines of code in original.lean, leaving out blank lines and comments. */
export function leanLines(text: string | null): number | null {
  if (text === null) return null;
  return text
    .replace(/\/-[\s\S]*?-\//g, '')
    .split('\n')
    .map((l) => l.replace(/--.*$/, '').trim())
    .filter(Boolean).length;
}
