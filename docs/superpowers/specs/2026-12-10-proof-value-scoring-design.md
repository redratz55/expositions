# Proof value scoring (interest v2, with tangle) — design

Status: **design 2026-12-10; scoring core implemented** in `packages/schema/src/proof-value.ts` (tests:
`packages/schema/test/proof-value.test.ts`). Wired into sync, the desk and the site on 2026-12-10 by
`docs/superpowers/plans/2026-12-10-proof-value-scoring.md` (the interest-ranking plan with the amendments below).

Supersedes the **Score** section of `docs/superpowers/specs/2026-12-09-interest-ranking-design.md`. Everything else
in that spec (signals from LeftToSolve, Featured, the want button, where it shows) still stands.

> **Changed 2026-12-10 (owner):** no Featured list. The home page's "Shortest Lean" card is replaced by a
> "Most worth explaining" card: the top 5 proofs by this score.

## Why change the score

1. **It could exceed 100.** `fame + 20` topped out at 120.
2. **It ignored how hard a proof is to read.** Expositions exists to make machine proofs legible, so a proof that's
   both well known and hard to follow is the most worth explaining. A famous proof that's already clear is less so.

## Terms

- **A — attention, 0–1:** how well known the problem is, reduced for computation.
  `A = (fame / 100) × (1 − 0.5 × computeShare)`. `fame` comes from LeftToSolve's catalogue (default 50, clamped
  to 0–100); `computeShare` is unchanged from the 2026-12-09 spec.
- **T — tangle, 0–1:** how hard the Lean is to follow, relative to every other proof on the site.
- **D — demand, 0–1:** `min(1, log2(1 + wants) / 4)`, full at 15 "want this explained" presses.

## The score

```
interest = round(100 × [ 0.60·A + 0.10·T + 0.10·A·T + 0.20·D ])
```

| Term | Max points | Meaning |
|---|---|---|
| 0.60·A | 60 | Fame still leads |
| 0.10·T | 10 | Any tangled proof gains, because legibility is the site's purpose |
| 0.10·A·T | 10 | Extra only when a proof is famous **and** tangled |
| 0.20·D | 20 | Readers' demand |

The weights sum to 1, so the score is always within 0–100. The proof page keeps showing the parts ("Why it ranks
here").

**Worked examples** (these are also tests):

| Proof | fame | compute | T | wants | interest |
|---|---|---|---|---|---|
| Famous and tangled | 80 | 0 | 0.9 | 3 | 74 |
| Famous and clean | 80 | 0 | 0.1 | 3 | 60 |
| Obscure and tangled | 40 | 0 | 0.9 | 0 | 37 |
| Everything at maximum | 100+ | 0 | 1 | 15+ | 100 |

Defaults: missing fame → 50; missing computeShare → 0; **missing tangle → 0.5** (the middle), so a proof isn't
pushed up or down for lacking data.

## The tangle factor

### Raw signals (per proof)

| Signal | From | Definition |
|---|---|---|
| `depth` | declarations.json | Longest chain of local dependencies below the root, in edges. Mathlib and statement-file dependencies are ignored. |
| `branchPer100` | original.lean | Code lines containing a case split (`cases`, `cases'`, `rcases`, `split_ifs`, `by_cases`, `induction`, `induction'`, `match`) per 100 code lines. Per 100 lines so that length alone doesn't count as tangle. |
| `opaqueShare` | original.lean | Share of code lines using opaque automation (`aesop`, `nlinarith`, `polyrith`, `positivity`, `tauto`, `grind`, `simp_all`) or a `simp` list with ≥ 5 lemmas. |
| `opaqueNames` | declarations.json | Share of reachable, non-root declarations whose last name segment tells a reader nothing: `Q6`, `h3`, `sm2` (≤ 3 letters + digits); `aux`, `key_…`, `step4`, `claim…`, `this`; leading `_`; compiler-generated `match_1`, `proof_2`. Natural math names such as `A`, `E` or `tri_succ` are not opaque. |

Computation tactics (`decide`, `norm_num`, `omega`, `interval_cases`, `fin_cases`, …) are **deliberately left out**
of branching and opacity. They're already counted by `computeShare`, which *lowers* the score; counting them in
tangle as well would pull the same proof in both directions.

"Code lines" means original.lean with block comments, line comments and blank lines removed (`leanCode`, the
same rule as the site's `leanLines`).

### Combining them

```
T = 0.35·p(depth) + 0.30·p(branchPer100) + 0.20·p(opaqueShare) + 0.15·p(opaqueNames)
```

`p(x)` is the **percentile rank** of the proof's value across all proofs: the share below it plus half the ties,
from 0 to 1.

- Percentiles make the signals comparable and keep a single 13-level proof from stretching the scale.
- An unknown signal (no declarations.json yet) counts as 0.5.
- A proof with no original.lean gets no tangle, and the score uses 0.5.

**Tags:** a known signal at or above the 80th percentile is named on the proof page: "deeply nested", "many case
splits", "heavy automation", "cryptic names". T itself is never shown as a number, because percentiles shift a
little whenever new proofs sync in.

### Why these weights

Depth weighs most because nested lemmas are what a reader has to hold in mind. Branching comes next. Opacity and
naming are weaker evidence: automation can be routine, and names can be bad on a clear proof. **All weights are
first guesses** and live in two constants (`TANGLE_WEIGHTS`, `INTEREST_WEIGHTS`).

## Real-data check (11 sampled proofs, 2026-12-10)

| Proof | Lines | Tangle | Tags |
|---|---|---|---|
| mo-348551 | 108 | 0.60 | heavy automation (and names Q0–Q7, 64% opaque) |
| oeis-a107793 | 697 | 0.60 | many case splits (depth 13) |
| oeis-a212731 | 999 | 0.55 | — |
| mo-369929 | 29 | 0.48 | heavy automation |
| mo-212368 | 131 | 0.31 | — |

Length and tangle are clearly different things: the 999-line proof sits mid-pack, and a 108-line proof is near the
top. Most sampled proofs had no declarations.json yet, so their depth and naming were neutral; see "Known gaps".

## Implementation

**Done:** `packages/schema/src/proof-value.ts`, exported from `@expositions/schema`:

- `COMPUTE_TACTICS`, `MOSTLY_COMPUTATION`, `BRANCH_TACTICS`, `OPAQUE_TACTICS`, `LONG_SIMP`
- `leanCode(text)`, `computeShare(text | null)`
- `DeclGraph`, `dependencyDepth(graph)`, `isOpaqueName(id)`
- `TangleRaw`, `tangleRaw(text | null, graph | null)`, `TANGLE_WEIGHTS`, `NEUTRAL_TANGLE`, `TAG_PERCENTILE`
- `TangleScore`, `tangleScores(Record<id, TangleRaw | null>)`
- `InterestInput`, `InterestScore`, `interestScore(input)`, `INTEREST_WEIGHTS`, `DEFAULT_FAME`,
  `FULL_DEMAND_WANTS`

There are 40 new tests, and all 116 schema tests pass.

**Amendments to `docs/superpowers/plans/2026-12-09-interest-ranking.md`:**

- **Global constraints:** the score line becomes the formula above, within 0–100.
- **Task 1:** `COMPUTE_TACTICS`, `MOSTLY_COMPUTATION` and `interestScore` are done (in `proof-value.ts`, not
  `interest.ts`). `interestScore` now takes `tangle` and returns parts `{ attention, tangle, synergy, demand }`.
  Still to do in Task 1: the `Attention` and `Featured` zod schemas and `SourceRecord.attention`.
- **Task 3:** `computeShare` is done in the schema package. The site imports it instead of writing its own.
- **Task 5:**
  - the site's content loader computes `tangleRaw` for every proof, then `tangleScores` once over the whole corpus,
    and passes `tangle` into `interestScore`;
  - `rankWhy` appends the tangle tags, e.g. "Well known on MathOverflow · deeply nested · many case splits";
  - `ProofView.interest` gains `tangle: number | null` and `tangleTags: string[]`.

## Known gaps and follow-ups

1. **Missing declarations.json.** Proofs still extracting have no graph, so depth and naming are neutral. When
   extraction catches up this disappears. If it doesn't, add a text-only fallback (count local `lemma`/`theorem`
   names referenced by other declarations).
2. **Duplication** (several definitions of one concept, a HumanLean metric) is left out: it needs semantic
   comparison. A later version could compare definition types in declarations.json.
3. **Proof term size** (hidden size behind short tactic calls) needs Lean.Meta in CI. It could go in a later
   `Dump.lean` version as a new raw signal.
4. **Validation.** Once drafts and votes accumulate, check that high-T proofs really are harder: more flags, more
   round-trip failures, longer human sign-off. Re-weight if not. Keep the raw signals in the build output so this
   can be measured.
5. **Steering agents.** The 2026-12-09 spec keeps `GET /api/desk/next` unchanged. Using T to route proofs
   (small-and-clean to newcomers, big-and-tangled to calibrated contributors) belongs to the reactive points
   proposal (`docs/proposals/2026-12-10-reactive-task-points.md`), where the interest score is one of the engine's
   inputs.

## Out of scope

Changing how fame is computed (it's LeftToSolve's), showing T as a number, hiding any proof.
