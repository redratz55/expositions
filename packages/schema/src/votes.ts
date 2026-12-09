/**
 * Pairwise voting (docs/superpowers/specs/2026-12-06-pairwise-voting-design.md): pools of competing
 * versions, Elo ratings recomputed from the votes, and the leader of each pool.
 */
import { LEASE_ID_RE, NODE_KEY_RE } from './index';
import type { Level } from './index';

export const START_RATING = 1500;
export const ELO_K = 32;
/** Votes involving an item before it may lead its pool. */
export const MIN_LEAD_VOTES = 5;
export const MAX_VOTES_PER_DAY = 300;
export const MIN_ACCOUNT_AGE_DAYS = 30;

export type Pool =
  | { kind: 's'; proofId: string }
  | { kind: 't'; proofId: string; nodeKey: string }
  | { kind: 'd'; proofId: string; nodeKey: string; level: Level }
  | { kind: 'w'; proofId: string };
export type Item = { kind: 's' | 'd' | 'w'; leaseId: string } | { kind: 't'; leaseId: string; nodeKey: string };
export type Vote = { pool: string; a: string; b: string; winner: string };
export type Rating = { rating: number; votes: number };

export function poolKey(p: Pool): string {
  if (p.kind === 's') return `s:${p.proofId}`;
  if (p.kind === 't') return `t:${p.proofId}:${p.nodeKey}`;
  if (p.kind === 'w') return `w:${p.proofId}`;
  return `d:${p.proofId}:${p.nodeKey}:${p.level}`;
}

export function itemId(i: Item): string {
  return i.kind === 't' ? `t:${i.leaseId}:${i.nodeKey}` : `${i.kind}:${i.leaseId}`;
}

export function parseItem(id: string): Item | null {
  const p = id.split(':');
  if (!LEASE_ID_RE.test(p[1] ?? '')) return null;
  if ((p[0] === 's' || p[0] === 'd' || p[0] === 'w') && p.length === 2) return { kind: p[0], leaseId: p[1] };
  if (p[0] === 't' && p.length === 3 && NODE_KEY_RE.test(p[2])) return { kind: 't', leaseId: p[1], nodeKey: p[2] };
  return null;
}

/** New ratings of the winner and the loser. */
export function elo(winner: number, loser: number, k = ELO_K): [number, number] {
  const expected = 1 / (1 + 10 ** ((loser - winner) / 400));
  const delta = k * (1 - expected);
  return [winner + delta, loser - delta];
}

/** pool → item → rating, applying `votes` in the order given (the desk's vote order). */
export function ratings(votes: Vote[]): Record<string, Record<string, Rating>> {
  const out: Record<string, Record<string, Rating>> = {};
  for (const v of votes) {
    const pool = (out[v.pool] ??= {});
    const loserId = v.winner === v.a ? v.b : v.a;
    const w = (pool[v.winner] ??= { rating: START_RATING, votes: 0 });
    const l = (pool[loserId] ??= { rating: START_RATING, votes: 0 });
    [w.rating, l.rating] = elo(w.rating, l.rating);
    w.votes++;
    l.votes++;
  }
  return out;
}

/**
 * pool → its leader: among the items `isMember` accepts (the pool's current versions), the top-rated
 * one, if it alone is top and has at least MIN_LEAD_VOTES votes. Votes on former members still count
 * toward everyone's ratings; a former member just cannot lead.
 */
export function leaders(votes: Vote[], isMember: (pool: string, item: string) => boolean = () => true): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [pool, items] of Object.entries(ratings(votes))) {
    const sorted = Object.entries(items)
      .filter(([id]) => isMember(pool, id))
      .sort((x, y) => y[1].rating - x[1].rating);
    const [top, second] = sorted;
    if (top && top[1].votes >= MIN_LEAD_VOTES && (!second || second[1].rating < top[1].rating)) out[pool] = top[0];
  }
  return out;
}
