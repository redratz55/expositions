// Every proof's interest score with its parts and raw tangle signals, most worth explaining first. Built once, served
// as a static file: tools/dev/rank.mjs reads it to help pick Featured proofs, and the raw signals let the tangle
// weights be checked later (docs/superpowers/specs/2026-12-10-proof-value-scoring-design.md, Known gaps 4).
import type { APIRoute } from 'astro';
import { proofs } from '../lib/data';

const r3 = (n: number | null) => (n === null ? null : Math.round(n * 1000) / 1000);

export const GET: APIRoute = async () => {
  const rows = (await proofs())
    .filter((p) => !p.source.withdrawn)
    .map((p) => ({
      id: p.id,
      title: p.label.title,
      score: p.interest.score,
      why: p.interest.why,
      fame: p.source.attention?.fame ?? null,
      computeShare: r3(p.interest.computeShare),
      tangle: r3(p.interest.tangle),
      tangleRaw: p.interest.tangleRaw,
      wants: p.interest.wants,
    }))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return new Response(JSON.stringify({ proofs: rows }), { headers: { 'Content-Type': 'application/json' } });
};
