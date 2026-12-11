/**
 * What each task is worth, and the home page's "Needed now" list (docs/superpowers/specs/2026-12-10-steering-design.md
 * §7). The desk sends every open unit's priority π with the board (one request per build); prices come from the same
 * schema function the desk pays with, so a label never disagrees with the desk. Values are as of the last build, so
 * they read "about".
 */
import { pointsFor, type Level, type UnitType } from '@expositions/schema';
import type { ProofView } from './content';

/** proof → unit ("structure", "why", "draft:<key>:<level>", "vote:<pool>") → π. */
export type Priorities = Record<string, Record<string, number>>;

function parseUnit(unit: string): { type: UnitType; key?: string; level?: Level; pool?: string } | null {
  if (unit === 'structure' || unit === 'why') return { type: unit };
  if (unit.startsWith('vote:')) return { type: 'vote', pool: unit.slice(5) };
  const m = /^draft:([0-9a-f]{16}):(full|summary)$/.exec(unit);
  return m ? { type: 'draft', key: m[1], level: m[2] as Level } : null;
}

/**
 * What doing this unit pays now; a unit the desk left out is worth nothing extra and pays the floor. Null without the
 * desk, or for a proof the desk lists nothing for (not open there, or nothing needed).
 */
export function unitPoints(pri: Priorities | undefined, proofId: string, unit: string): number | null {
  if (!pri?.[proofId]) return null;
  const u = parseUnit(unit);
  return u ? pointsFor(u.type, u.level ?? null, pri[proofId]?.[unit] ?? 0) : null;
}

/** "about 26 points", "about 1 point a vote". */
export const aboutPoints = (n: number, vote = false): string =>
  `about ${n.toLocaleString('en-US')} point${n === 1 ? '' : 's'}${vote ? ' a vote' : ''}`;

export type Needed = {
  proofId: string;
  title: string;
  what: string;
  points: number;
  pi: number;
  kind: 'vote' | 'agent';
  /** A vote: the compare page for that part (it asks the reader to sign in first, then comes back). */
  href?: string;
  /** An agent task: the instruction to paste into an agent. */
  prompt?: string;
};

const hasCompare = (p: ProofView) => p.structures.some((s) => s.leading) || (p.why?.all.length ?? 0) >= 2;

/** The n units worth most now, across every live proof: votes for people, tasks for their agents. */
export function neededNow(proofs: ProofView[], pri: Priorities | undefined, o: { joinUrl: string; deskUrl: string; n: number }): Needed[] {
  if (!pri) return [];
  const byId = new Map(proofs.filter((p) => !p.source.withdrawn).map((p) => [p.id, p]));
  const out: Needed[] = [];
  for (const [proofId, units] of Object.entries(pri)) {
    const p = byId.get(proofId);
    if (!p) continue;
    const name = (key: string) => `“${p.wordings[key]?.leading.title ?? 'a step'}”`;
    const next = `${o.deskUrl}/api/desk/next?user=<your-github-username>&proof=${proofId}`;
    const prompt = (what: string, query: string) => `Read ${o.joinUrl} and follow it. ${what} of proof ${proofId}: get the task with GET ${next}${query}`;
    for (const [unit, pi] of Object.entries(units)) {
      const u = parseUnit(unit);
      if (!u || pi <= 0) continue;
      const base = { proofId, title: p.label.title, pi, points: pointsFor(u.type, u.level ?? null, pi) };
      if (u.type === 'vote') {
        if (!hasCompare(p)) continue;
        const [kind, , key, level] = u.pool!.split(':');
        const what =
          kind === 's' ? 'Vote: which structure is clearer'
          : kind === 'w' ? 'Vote: why it matters'
          : kind === 't' ? `Vote: how ${name(key)} is stated`
          : `Vote: best ${level === 'summary' ? 'summary' : 'explanation'} of ${name(key)}`;
        const focus = kind === 's' || kind === 'w' ? kind : key;
        out.push({ ...base, kind: 'vote', what, href: `/proofs/${proofId}/compare/?focus=${focus}` });
      } else if (u.type === 'structure') {
        out.push({ ...base, kind: 'agent', what: 'Propose a structure', prompt: prompt('Propose a structure', '&type=structure') });
      } else if (u.type === 'why') {
        out.push({ ...base, kind: 'agent', what: 'Write why it matters', prompt: prompt('Write why it matters, in plain language,', '&type=why') });
      } else if (u.type === 'draft') {
        const what = u.level === 'summary' ? 'Write the summary' : `Explain ${name(u.key!)}`;
        out.push({ ...base, kind: 'agent', what, prompt: prompt(what, `&node=${u.key}&level=${u.level}`) });
      }
    }
  }
  return out.sort((a, b) => b.pi - a.pi || a.proofId.localeCompare(b.proofId) || a.what.localeCompare(b.what)).slice(0, o.n);
}

/** The most any one open task on this proof pays now (for "Most points" in the proof list); null when the desk lists nothing. */
export function bestPoints(pri: Priorities | undefined, proofId: string): number | null {
  const units = pri?.[proofId];
  if (!units) return null;
  const ns = Object.keys(units).map((u) => unitPoints(pri, proofId, u)).filter((n): n is number => n !== null);
  return ns.length ? Math.max(...ns) : null;
}
