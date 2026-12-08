/**
 * Export a structure as a leanblueprint chapter: one environment per node, \lean{} from its
 * declarations, \uses{} from the computed dependencies, and \leanok (the proof is complete).
 */
import type { Structure } from '@expositions/schema';

const ENV: Record<Structure['nodes'][number]['kind'], string> = { definition: 'definition', lemma: 'lemma', theorem: 'theorem' };

/** Escape LaTeX specials outside $…$ math; math is kept as written. */
export function escapeTex(text: string): string {
  return text
    .split(/(\$[^$]*\$)/)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part
            .replace(/\\/g, '\\textbackslash{}')
            .replace(/([%&#_{}])/g, '\\$1')
            .replace(/\^/g, '\\textasciicircum{}')
            .replace(/~/g, '\\textasciitilde{}')
            .replace(/\\textbackslash\\\{\\\}/g, '\\textbackslash{}'),
    )
    .join('');
}

export function toBlueprintTex(s: Structure, deps: Map<string, string[]>): string {
  const out: string[] = [`% Expositions structure for ${s.proofId}. Dependencies are computed from the Lean declarations.`, ''];
  for (const n of s.nodes) {
    const env = ENV[n.kind];
    const uses = deps.get(n.id) ?? [];
    out.push(`\\begin{${env}}[${escapeTex(n.title)}]\\label{${n.id}}`);
    out.push(`  \\lean{${n.decls.join(', ')}}`);
    out.push('  \\leanok');
    if (uses.length) out.push(`  \\uses{${uses.join(', ')}}`);
    out.push(`  ${escapeTex(n.statement)}`);
    out.push(`\\end{${env}}`, '');
  }
  return out.join('\n');
}
