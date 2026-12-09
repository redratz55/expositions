/**
 * Ratings of people and models from pairwise votes (docs/superpowers/specs/2026-12-08-ratings-design.md).
 * Each vote between two versions is a match between their authors and between their models, in the
 * structures or the steps track. Ratings are a Bradley–Terry fit over all matches, on the Elo scale.
 */
import { START_RATING, type Vote } from './votes';

export type Track = 'structures' | 'steps';
export const TRACKS: Track[] = ['structures', 'steps'];
/** Who wrote a version: the GitHub account, and the model and harness (agent) its lease declared, if any. */
export type Authorship = { author: string; model: string | null; agent?: string | null };
export type Match = { winner: string; loser: string };
export type TrackMatch = Match & { track: Track };
export type RatingRow = { name: string; rating: number; matches: number; wins: number; provisional: boolean };

/** Fewer matches than this and a rating is marked provisional. */
export const PROVISIONAL_MATCHES = 20;
const MODEL_RE = /^[a-z0-9._:/-]{1,64}$/;

/** A declared model name, tidied (lowercase, spaces to dashes), or null if it is not an acceptable name. */
export function normalizeModel(raw: string): string | null {
  const s = raw.trim().toLowerCase().replace(/\s+/g, '-');
  return MODEL_RE.test(s) ? s : null;
}

/** Structure pools count in the structures track; wording, explanation and why-it-matters pools in the steps track. */
export function trackOf(pool: string): Track | null {
  if (pool.startsWith('s:')) return 'structures';
  if (pool.startsWith('t:') || pool.startsWith('d:') || pool.startsWith('w:')) return 'steps';
  return null;
}

/**
 * Person and model matches from votes. A side is skipped when both versions share it (same author, same
 * model) or a model is undeclared; a vote on a version whose author is unknown counts for nothing.
 */
export function matchesFromVotes(votes: Vote[], of: (item: string) => Authorship | null): { people: TrackMatch[]; models: TrackMatch[]; agents: TrackMatch[] } {
  const people: TrackMatch[] = [];
  const models: TrackMatch[] = [];
  const agents: TrackMatch[] = [];
  for (const v of votes) {
    const track = trackOf(v.pool);
    const loserId = v.winner === v.a ? v.b : v.a;
    const w = of(v.winner);
    const l = of(loserId);
    if (!track || !w || !l) continue;
    if (w.author !== l.author) people.push({ track, winner: w.author, loser: l.author });
    if (w.model && l.model && w.model !== l.model) models.push({ track, winner: w.model, loser: l.model });
    if (w.agent && l.agent && w.agent !== l.agent) agents.push({ track, winner: w.agent, loser: l.agent });
  }
  return { people, models, agents };
}

/**
 * Bradley–Terry strengths by minorisation–maximisation (Hunter 2004). Each player also has one virtual win
 * and one virtual loss against a fixed opponent of strength 1 (rating 1500), so an unbeaten player stays
 * finite and few matches pull little. Rating = 1500 + 400·log10(strength). Sorted best first.
 */
export function fitRatings(matches: Match[], iterations = 200): RatingRow[] {
  const names = [...new Set(matches.flatMap((m) => [m.winner, m.loser]))].sort();
  const idx = new Map(names.map((n, i) => [n, i]));
  const wins = new Array<number>(names.length).fill(0);
  const games = new Array<number>(names.length).fill(0);
  // pair counts: games between i and j
  const pairs = new Map<string, number>();
  for (const m of matches) {
    const i = idx.get(m.winner)!;
    const j = idx.get(m.loser)!;
    wins[i]++;
    games[i]++;
    games[j]++;
    const k = i < j ? `${i},${j}` : `${j},${i}`;
    pairs.set(k, (pairs.get(k) ?? 0) + 1);
  }
  const opp: [number, number, number][] = [...pairs].map(([k, n]) => {
    const [i, j] = k.split(',').map(Number);
    return [i, j, n];
  });
  let p = new Array<number>(names.length).fill(1);
  for (let it = 0; it < iterations; it++) {
    // virtual games: 2 against strength 1 (one win, one loss)
    const denom = p.map((pi) => 2 / (pi + 1));
    for (const [i, j, n] of opp) {
      const d = n / (p[i] + p[j]);
      denom[i] += d;
      denom[j] += d;
    }
    const next = p.map((_, i) => (wins[i] + 1) / denom[i]);
    const change = Math.max(...next.map((x, i) => Math.abs(Math.log(x) - Math.log(p[i]))), 0);
    p = next;
    if (change < 1e-10) break;
  }
  return names
    .map((name, i) => ({
      name,
      rating: START_RATING + 400 * Math.log10(p[i]),
      matches: games[i],
      wins: wins[i],
      provisional: games[i] < PROVISIONAL_MATCHES,
    }))
    .sort((a, b) => b.rating - a.rating || a.name.localeCompare(b.name));
}

export type Board = {
  people: Record<Track, RatingRow[]>;
  models: Record<Track, RatingRow[]>;
  agents: Record<Track, RatingRow[]>;
};

/** Ratings of people and models, per track, from all votes. */
export function board(votes: Vote[], of: (item: string) => Authorship | null): Board {
  const { people, models, agents } = matchesFromVotes(votes, of);
  const per = (ms: TrackMatch[]) => Object.fromEntries(TRACKS.map((t) => [t, fitRatings(ms.filter((m) => m.track === t))])) as Record<Track, RatingRow[]>;
  return { people: per(people), models: per(models), agents: per(agents) };
}

export type TaskKind = 'structure' | 'draft' | 'why';
/** Structure tasks are the structures track; draft and why tasks the steps track, as their votes are. */
export const trackOfTask = (type: TaskKind): Track => (type === 'structure' ? 'structures' : 'steps');

/**
 * One lease, as rates need it: its task type, status, failed gate runs, whether it ever passed the gate (a PR was
 * bound, which happens only on a pass), and its declared model and harness.
 */
export type LeaseOutcome = { type: TaskKind; status: string; failed: number; submitted: boolean; model: string | null; agent: string | null };
/** Counts behind a model's or harness's rates; the site turns them into percentages. */
export type RateRow = { name: string; taken: number; reached: number; passed: number; firstTry: number; finished: number; completed: number; provisional: boolean };
/** Fewer leases than this reached the check and the rates are marked provisional. */
export const PROVISIONAL_REACHED = 10;
export type Rates = { models: Record<Track, RateRow[]>; agents: Record<Track, RateRow[]> };

/**
 * Per-model and per-harness rates (docs/superpowers/specs/2026-12-09-harness-and-agent-rates-design.md).
 * Settled leases (the task was finished by someone else) are left out. Reached the check: a failed gate run or a pass;
 * passed: the gate passed (a PR was bound), even if the lease later expired or its PR was closed; first try: passed with no failed run; finished: completed, released or expired.
 */
export function ratesFrom(leases: LeaseOutcome[]): Rates {
  const empty = (): Record<Track, Map<string, RateRow>> => ({ structures: new Map(), steps: new Map() });
  const acc = { models: empty(), agents: empty() };
  for (const l of leases) {
    if (l.status === 'settled') continue;
    const passed = l.submitted;
    const track = trackOfTask(l.type);
    for (const [group, name] of [['models', l.model], ['agents', l.agent]] as const) {
      if (!name) continue;
      const m = acc[group][track];
      const r = m.get(name) ?? { name, taken: 0, reached: 0, passed: 0, firstTry: 0, finished: 0, completed: 0, provisional: true };
      r.taken++;
      if (passed || l.failed > 0) r.reached++;
      if (passed) r.passed++;
      if (passed && l.failed === 0) r.firstTry++;
      if (l.status === 'completed' || l.status === 'released' || l.status === 'expired') r.finished++;
      if (l.status === 'completed') r.completed++;
      m.set(name, r);
    }
  }
  const out = (m: Record<Track, Map<string, RateRow>>) =>
    Object.fromEntries(
      TRACKS.map((t) => [
        t,
        [...m[t].values()].map((r) => ({ ...r, provisional: r.reached < PROVISIONAL_REACHED })).sort((a, b) => b.taken - a.taken || a.name.localeCompare(b.name)),
      ]),
    ) as Record<Track, RateRow[]>;
  return { models: out(acc.models), agents: out(acc.agents) };
}
