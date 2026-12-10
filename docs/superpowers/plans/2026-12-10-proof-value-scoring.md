# Proof Value Scoring — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Wire the finished scoring core (`packages/schema/src/proof-value.ts`) into sync, the desk and the site, so
proofs are ranked by `interest = round(100 × [0.60·A + 0.10·T + 0.10·A·T + 0.20·D])`, the home page leads with a
Featured list and a "Most worth explaining" sort, and readers can press "Want this explained".

**Spec:** `docs/superpowers/specs/2026-12-10-proof-value-scoring-design.md`, which amends
`docs/superpowers/plans/2026-12-09-interest-ranking.md`. This plan is that plan's Tasks 1–5 with the amendments
applied; Task 6 (the owner's first Featured picks) stays the owner's.

> **Changed 2026-12-10 (owner):** the Featured list was dropped (no `content/featured.json`, `Featured` schema,
> `loadFeatured` or `tools/dev/rank.mjs`). Instead the home page's "Shortest Lean" card became "Most worth
> explaining", the top 5 by score (`mostWorthExplaining` in `site/src/lib/interest.ts`).

## Global constraints

- Ranking changes order only. Never hide or drop a proof.
- Score parts: `{ attention, tangle, synergy, demand }` (points, sum = score, 0–100). Missing fame → 50, missing
  computeShare → 0, missing tangle → 0.5.
- Tangle is computed once over the whole corpus at site build (percentiles), never shown as a number; its tags are.
- **Desk request volume stays low** (free plan, 100k/day): the site reads want counts **once per build**; the proof
  page makes **no** desk request on load. The want button calls the desk only when pressed, and remembers the
  reader's own presses in `localStorage` (so the page doesn't need `GET /api/interest/mine` on every view).
- Desk migration is `0007_interest.sql` (0005 and 0006 are taken since the 2026-12-09 plan).
- Want counts are cached in the desk's `cached` table for 5 minutes, like the leaders and board.

## Task 1: Schema — `Attention`, `Featured`, `SourceRecord.attention`

Files: `packages/schema/src/proof-value.ts` (zod types next to the score), `packages/schema/src/index.ts`
(`attention` on `SourceRecord`), test `packages/schema/test/proof-value.test.ts`.

- [x] Failing tests: `Attention` rejects fame 101 and non-integer fame; `Featured` caps at 20 and note at 280;
  `SourceRecord` accepts a record with `attention: { fame: 66, mo: { score: 40, views: 900, answers: 0 } }`.
- [x] Implement; `pnpm --filter @expositions/schema test` passes.

## Task 2: Sync — attention from LeftToSolve's catalogue

Files: `sync/src/attention.ts` (new), `sync/src/plan.ts`, `sync/src/run.ts`, tests `sync/test/attention.test.ts`,
`sync/test/plan.test.ts`.

- `fameOf(p)`: port of LeftToSolve's `scripts/build_data.mjs` `fameOf` (Apache-2.0, credited), base table and
  adjustments verbatim, clamped 1–100.
- `attentionIndex(files)`: first file listing an id wins (catalog, extra, extra2, extra3); fame from extra2's column,
  else `fameOf`, else `25 + min(35, ⌊score/4⌋) + 8` for extra3. Malformed fields dropped, never NaN.
- `sameAttention(a, b)`; `planSync({ attention })` adds attention to new proofs and refreshes ingested ones whose
  attention changed; a proof the catalogue drops keeps what it has.
- [x] Failing tests (from the 2026-12-09 plan, Task 2), then implement; `pnpm --filter sync test` passes.
- [x] `run.ts` builds both indexes from one catalogue read and logs `sync: attention known for N problems`.

## Task 3: Site — computation share

Done in the schema package (`computeShare`). The site imports it; nothing to write.

## Task 4: Desk — "Want this explained"

Files: `desk/migrations/0007_interest.sql`, `desk/src/interest.ts`, `desk/src/index.ts`, `desk/test/interest.test.ts`,
`desk/test/reset.ts` (clear the new table).

- Table `interest(proof_id, voter_id, created_at, PRIMARY KEY (proof_id, voter_id))`.
- `POST /api/interest {proof_id, want}` → 204 (session + site origin; unknown proof → 404).
- `GET /api/interest/counts` → `{ counts }` (public, cached 5 min). `GET /api/interest/mine` → `{ proof_ids }`.
- [x] Failing tests: idempotent want; unwant; 401 without a session; 404 unknown proof; counts public; mine.
- [x] Implement; `pnpm --filter desk test` passes.

## Task 5: Site — score, tangle, Featured, sort, proof page

Files: `site/src/lib/interest.ts` (new: `rankWhy`, `scoreProofs`, `loadFeatured`), `site/src/lib/content.ts`
(`ProofView.interest`), `site/src/lib/data.ts` (`interestCounts()`), `site/src/components/Browse.astro` / `Browse.ts`
(sort `worth`, default; `data-interest`), `site/src/pages/index.astro` (Featured), `site/src/pages/proofs/[id].astro`
("Why it ranks here", want button), `content/featured.json`, `.github/CODEOWNERS`, `tools/dev/rank.mjs`,
test `site/test/interest.test.ts`.

- `loadProofs(dir, mergedAt, leaders, wants = {})` computes `tangleRaw` per proof, `tangleScores` once, then
  `interestScore`; `ProofView.interest = { score, parts, computeShare, tangle, tangleTags, wants, why }`.
- `rankWhy` e.g. "Well known on MathOverflow (12 votes, 900 views) · mostly computation · deeply nested · 4 want this
  explained"; without attention "Not in LeftToSolve's catalogue".
- [x] Failing tests: ranks a proof without attention (fame 50, why line); tangle tags appear in why; skips unknown
  and withdrawn featured ids with a warning; caps featured at 20.
- [x] Implement; `pnpm --filter site test` passes; `pnpm --filter site build` succeeds without the desk, and the
  home page contains "Most worth explaining", proof pages contain "Why it ranks here".
- [x] Show the result in the local preview.

## Review focus

Same five cases as the 2026-12-09 plan (no attention, desk unreachable at build, bad featured ids, double/unsigned
want, malformed catalogue rows), plus: a proof with no `original.lean` gets the neutral tangle, and tangle never
appears as a number.
