# Which proofs are worth explaining — design

Status: draft 2026-12-09. The site lists every confirmed proof (3,000+), and most are minor: OEIS conjectures,
small counterexamples, computations. Visitors should meet the proofs most worth reading first, and contributors'
agents should spend effort there. This adds an **interest score** per proof, an owner-curated **Featured** list,
and a **"Want this explained"** button. Nothing is hidden: ranking changes order, not what is listed.

## Signals

1. **Attention: how well known the problem is.** Copied by sync from LeftToSolve's catalogue into
   `source.json → attention`, the same way `fields` are:
   - `catalog.json` and `extra.json` problems: `source`, `prize`, `stars` (Open Problem Garden importance), `cites`,
     `forumPosts`, `erdosState`.
   - `extra2.json` rows (curated MathOverflow, Math.SE, OEIS, arXiv, Wikipedia…): the `fame` column (index 7) that
     LeftToSolve already computes.
   - `extra3.json.gz` rows (MathOverflow long tail): `score` (index 4), `views` (5), `answers` (6), `asked` (7).
   - `fame` (0–100): extra2's column when present. Otherwise LeftToSolve's own `fameOf` formula (Apache-2.0,
     `scripts/build_data.mjs`, credited in the code) for catalog/extra problems, and `25 + min(35, ⌊score/4⌋) + 8`
     for extra3. A proof the catalogue doesn't list has no `attention`.
2. **Computation share: how much of the proof is computation.** The site works it out from `original.lean` at
   build. It's the share of code lines that use `decide`, `native_decide`, `norm_num`, `omega`, `interval_cases`,
   `fin_cases` or `simp_arith`. Shown as "Mostly computation" when the share is ≥ 0.3.
3. **Demand.** Signed-in readers press "Want this explained" on a proof page: one per account per proof, with the
   same eligibility as voting (`sessionUser`). Counts are public.

## Score

> **Superseded 2026-12-10** by `docs/superpowers/specs/2026-12-10-proof-value-scoring-design.md`. The new score
> stays within 0–100 and adds a tangle factor: `interest = round(100 × [0.60·A + 0.10·T + 0.10·A·T + 0.20·D])`.
> The original formula is kept below for reference.

`interest = round(fame × (1 − 0.5 × computeShare) + min(20, 5 × log2(1 + wants)))`, with `fame` = 50 when
`attention` is absent. The proof page shows the parts ("Well known on MathOverflow · mostly computation · 4 want
this explained"), so the ranking can be checked. *(Owner's call to tune the weights later; they live in one
function.)*

## Featured

`content/featured.json` = `{ "featured": [{ "id": string, "note"?: string }] }`, at most 20 entries, in display
order. It's edited by the owner through normal PRs (CODEOWNERS), never by agents (the gate only accepts lease
paths). A helper prints the top-ranked proofs to choose from. Unknown or withdrawn ids are skipped with a build
warning.

## Where it shows

- **Home:** a "Featured" section above "Where to start" (title, excerpt, why-it-matters line, status). The
  browse list gains the sort "Most worth explaining" and makes it the default.
- **Proof page:** a "Why it ranks here" line, and the "Want this explained" button with its count.
- **Agents:** `GET /api/desk/next` is unchanged in this plan. Steering agents by interest is a follow-up, once the
  score has been checked by people.

## Out of scope

OEIS editorial keywords and paper citation counts (new external fetches); grouping proofs into technique families;
LLM-assisted triage; notifying problem posers. All later, each its own note.
