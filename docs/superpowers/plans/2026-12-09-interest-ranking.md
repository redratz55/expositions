# Interest Ranking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rank proofs by how worth explaining they are, so the home page leads with a Featured list and a "Most worth explaining" order, and readers can ask for proofs to be explained.

**Architecture:** Sync copies LeftToSolve's attention data into each `source.json`, the same path `fields` already takes. The site computes how much of each proof is computation and combines everything with the desk's "want" counts in one pure `interestScore` function from the schema package. The owner curates `content/featured.json`. The desk gets one small table for wants.

**Tech Stack:** existing: TypeScript, zod (`@expositions/schema`), Vitest, Hono + D1 (`desk/`), Astro (`site/`).

**Spec:** `docs/superpowers/specs/2026-12-09-interest-ranking-design.md`

> **Amended 2026-12-10:** see `docs/superpowers/specs/2026-12-10-proof-value-scoring-design.md`, section
> "Implementation".
> - The score formula below is replaced; the new one adds tangle and stays within 0–100.
> - `computeShare`, `COMPUTE_TACTICS`, `MOSTLY_COMPUTATION` and `interestScore` are already implemented in
>   `packages/schema/src/proof-value.ts`, so parts of Tasks 1 and 3 are done.
> - Task 5 also computes tangle.

## Global Constraints

- Ranking changes order only. Never hide or drop a proof from any list.
- `fame` is 0–100. When `attention` is absent, `fame` = 50.
- Score: `round(fame × (1 − 0.5 × computeShare) + min(20, 5 × log2(1 + wants)))`.
- Computation tactics, exactly: `decide`, `native_decide`, `norm_num`, `omega`, `interval_cases`, `fin_cases`, `simp_arith`. "Mostly computation" when share ≥ 0.3.
- extra3 fame: `25 + min(35, floor(score / 4)) + 8`. The ported `fameOf` keeps LeftToSolve's base table and adjustments verbatim, with a comment crediting `scripts/build_data.mjs` (Apache-2.0).
- Featured: at most 20 entries. Unknown or withdrawn ids are skipped with `console.warn`.
- Catalogue files in an unexpected shape are skipped, never fatal (same rule as `fields.ts`).
- Wants: one per account per proof; same session and eligibility as votes; `GET` counts cached 5 minutes like `LEADERS_TTL_MS`.

## Review Focus

1. **A proof the catalogue doesn't list** (community or other ids): no `attention`, ranks as fame 50, page shows "Not in LeftToSolve's catalogue". Pinned in Task 1 (`defaults fame to 50 without attention`) and Task 5 (`ranks a proof without attention`).
2. **The desk is unreachable at build time:** wants count as 0 and the site still builds and ranks. Pinned in Task 5 (`builds without the desk`).
3. **`featured.json` names an unknown or withdrawn proof:** skipped with a warning; the rest still show. Pinned in Task 5 (`skips unknown and withdrawn featured ids`).
4. **Pressing "want" twice, or without signing in:** the second press is idempotent (still 1); signed out gives 401. Pinned in Task 4 (`want is idempotent`, `requires a session`).
5. **A catalogue row with odd types** (string score, missing views): read defensively, never NaN in `fame`. Pinned in Task 2 (`ignores malformed rows`).

---

### Task 1: Schema — attention, featured, score

**Files:**
- Modify: `packages/schema/src/index.ts` (add `attention` to `SourceRecord`, export the new items)
- Create: `packages/schema/src/interest.ts`
- Test: `packages/schema/test/interest.test.ts`

**Interfaces:**
- Produces:
  - `Attention` (zod): `{ fame: number /*int 0–100*/; source?: string; prize?: string; stars?: number; cites?: number; forumPosts?: number; erdosState?: string; mo?: { score: number; views: number; answers: number; asked?: string /*YYYY-MM-DD*/ } }`
  - `SourceRecord.attention?: Attention`
  - `Featured` (zod): `{ featured: { id: string; note?: string /*≤280*/ }[] /*max 20*/ }`
  - `COMPUTE_TACTICS: readonly string[]` (the seven tactics, in Global Constraints order), `MOSTLY_COMPUTATION = 0.3`
  - `interestScore(i: { fame?: number; computeShare: number; wants: number }): { score: number; parts: { fame: number; computeFactor: number; demand: number } }`

- [ ] **Step 1: Write the failing tests**

```ts
it('defaults fame to 50 without attention', () => expect(interestScore({ computeShare: 0, wants: 0 }).score).toBe(50));
it('halves fame for an all-computation proof', () => expect(interestScore({ fame: 80, computeShare: 1, wants: 0 }).score).toBe(40));
it('adds demand, capped at 20', () => {
  expect(interestScore({ fame: 50, computeShare: 0, wants: 1 }).parts.demand).toBe(5);
  expect(interestScore({ fame: 50, computeShare: 0, wants: 10_000 }).parts.demand).toBe(20);
});
it('rejects fame above 100', () => expect(Attention.safeParse({ fame: 101 }).success).toBe(false));
it('caps featured at 20', () => expect(Featured.safeParse({ featured: Array.from({ length: 21 }, (_, i) => ({ id: `p${i}` })) }).success).toBe(false));
it('accepts a source record with attention', () => { /* existing fixture + attention: { fame: 66, mo: { score: 40, views: 900, answers: 0 } } → success */ });
```

- [ ] **Step 2: Run the tests to confirm they fail.** `pnpm --filter @expositions/schema test interest`. Expect FAIL (module missing).
- [ ] **Step 3: Implement `interest.ts` and add `attention` to `SourceRecord`** (optional field, so existing `source.json` files stay valid).
- [ ] **Step 4: Run the tests to confirm they pass.** `pnpm --filter @expositions/schema test`. Expect all PASS, including the existing schema tests.
- [ ] **Step 5: Commit.** `git commit -am "feat(schema): attention, featured list and interest score"`

---

### Task 2: Sync — attention index from LeftToSolve's catalogue

**Files:**
- Create: `sync/src/attention.ts`
- Modify: `sync/src/plan.ts` (an `attention` input, like `fields`), `sync/src/run.ts` (`readCatalog` builds both indexes from one read)
- Test: `sync/test/attention.test.ts`, `sync/test/plan.test.ts`

**Interfaces:**
- Consumes: `Attention` (Task 1); `CatalogFiles` from `sync/src/fields.ts`
- Produces:
  - `attentionIndex(files: CatalogFiles): Map<string, Attention>`. The first file listing an id wins (catalog, extra, extra2, extra3), as in `fieldIndex`. Fame comes from the extra2 column when present, then `fameOf`, then the extra3 formula.
  - `fameOf(p: { source?: string; prize?: string|null; stars?: number|null; cites?: number|null; forumPosts?: number|null; decl?: string; kind?: string }): number`. A port of upstream's function, clamped to 0–100 and rounded.
  - `sameAttention(a?: Attention, b?: Attention): boolean`
  - `planSync({ …, attention?: Map<string, Attention> })`. New proofs get `attention`. Ingested proofs whose attention changed are added to `refresh`, exactly like changed `fields`.

- [ ] **Step 1: Write the failing tests:**
  - `reads MathOverflow long-tail signals`: extra3 row `[348551, 't', ['Spectral Theory'], [], 12, 900, 0, '2019-12-24', 'a', 'body']` gives `mo-348551` with `{ fame: 36, mo: { score: 12, views: 900, answers: 0, asked: '2019-12-24' } }`.
  - `uses extra2 fame when present`: row `['oeis-a1', 't', 0, [], 's', 'r', [], 42, 60, [], '', 0]` gives fame 42.
  - `scores Open Problem Garden stars`: an extra problem with `{ source: 'Open Problem Garden', stars: 4 }` gives fame `min(100, 45 + 32) = 77`.
  - `ignores malformed rows`: extra3 rows with a string score or a missing views field give either no entry or numeric fields only; never `NaN`.
  - In `plan.test.ts`: `refreshes when attention changes`, and `keeps attention when the catalogue drops the proof` (mirrors the existing fields tests).
- [ ] **Step 2: Run the tests to confirm they fail.** `pnpm --filter sync test`. Expect FAIL.
- [ ] **Step 3: Implement `attention.ts` and wire it in.** `run.ts` logs `sync: attention known for N problems`.
- [ ] **Step 4: Run the tests to confirm they pass.** `pnpm --filter sync test`. Expect PASS.
- [ ] **Step 5: Dry run.** `node sync/dist/run.js --only mo-348551 --dry-run`. Expect `refresh` to contain `mo-348551` with an `attention.mo.score`.
- [ ] **Step 6: Commit.** `git commit -am "feat(sync): copy LeftToSolve attention signals into source.json"`

---

### Task 3: Site — computation share

**Files:**
- Modify: `site/src/lib/browse.ts`
- Test: `site/test/browse.test.ts`

**Interfaces:**
- Consumes: `COMPUTE_TACTICS`, `MOSTLY_COMPUTATION` (Task 1)
- Produces: `computeShare(text: string | null): number | null`. Uses the same comment and blank-line stripping as `leanLines`, then divides lines matching `\b(<tactic>)\b` for any listed tactic by `leanLines`. Returns null when `text` is null and 0 when the proof has no code lines.

- [ ] **Step 1: Write the failing tests:**
  - `counts computation lines`: 4 code lines, 2 with `decide`, gives 0.5.
  - `ignores tactics inside comments`: `-- decide` and `/- norm_num -/` don't count.
  - `matches whole words only`: `decide_eq_true` in a lemma name doesn't count.
  - `is null without a file`.
- [ ] **Step 2: Run the tests to confirm they fail.** `pnpm --filter site test browse`. Expect FAIL.
- [ ] **Step 3: Implement `computeShare`.**
- [ ] **Step 4: Run the tests to confirm they pass.** `pnpm --filter site test browse`. Expect PASS.
- [ ] **Step 5: Commit.** `git commit -am "feat(site): computation share of a proof"`

---

### Task 4: Desk — "want this explained"

**Files:**
- Create: `desk/migrations/0005_interest.sql`, `desk/src/interest.ts`
- Modify: `desk/src/index.ts` (routes; `siteCors` on `/api/interest/*`)
- Test: `desk/test/interest.test.ts`

**Interfaces:**
- Consumes: `sessionUser`, `requireSiteOrigin`, `ProofId`, `DeskError` (existing)
- Produces:
  - Table `interest(proof_id TEXT NOT NULL, voter_id TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (proof_id, voter_id))`
  - `setWant(db, voterId: string, proofId: string, want: boolean, now: number): Promise<void>`. An unknown proof (not in `proofs`) gives `not_found`.
  - `wantCounts(db, now: number): Promise<Record<string, number>>`, cached in memory for 5 minutes.
  - Routes:
    - `POST /api/interest {proof_id, want}` → 204. Needs a session (401 otherwise) and the site origin.
    - `GET /api/interest/counts` → `{ counts }`.
    - `GET /api/interest/mine` → `{ proof_ids }` (session).

- [ ] **Step 1: Write the failing tests:**
  - `want is idempotent`: two `want: true` calls give a count of 1.
  - `unwant removes it`.
  - `requires a session`: 401 without a cookie.
  - `rejects an unknown proof`: 404.
  - `counts are public`: no cookie, 200.
- [ ] **Step 2: Run the tests to confirm they fail.** `pnpm --filter desk test interest`. Expect FAIL.
- [ ] **Step 3: Implement the migration, `interest.ts` and the routes.**
- [ ] **Step 4: Run the tests to confirm they pass.** `pnpm --filter desk test`. Expect all PASS.
- [ ] **Step 5: Commit.** `git commit -am "feat(desk): want-this-explained counts"`

---

### Task 5: Site — score, Featured and sort

**Files:**
- Create: `content/featured.json` (initially `{ "featured": [] }`), `tools/dev/rank.mjs`
- Modify: `site/src/lib/data.ts` (`interestCounts()` like `board()`), `site/src/lib/content.ts` (`ProofView.interest`), `site/src/components/Browse.astro` and `Browse.ts` (sort `worth`, the default; a `data-interest` attribute), `site/src/pages/index.astro` (Featured section), `site/src/pages/proofs/[id].astro` (the "Why it ranks here" line, the want button), `.github/CODEOWNERS` (`content/featured.json`)
- Test: `site/test/interest.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 3 and 4
- Produces:
  - `interestCounts(): Promise<Record<string, number>>`. Returns `{}` when the desk is unset or unreachable, with a warning.
  - `ProofView.interest: { score: number; parts: { fame: number; computeFactor: number; demand: number }; computeShare: number | null; wants: number; why: string }`
  - `rankWhy(source: SourceRecord, computeShare: number | null, wants: number): string`, e.g. `"Well known on MathOverflow (12 votes, 900 views) · mostly computation · 4 want this explained"`. Without attention: `"Not in LeftToSolve's catalogue"`.
  - `loadFeatured(dir: string, proofs: ProofView[]): { proof: ProofView; note?: string }[]`. Follows file order, skips unknown and withdrawn ids with `console.warn`.
  - `tools/dev/rank.mjs [--top 40]` prints id, score, why and title, sorted by score, from a local build of the content.

- [ ] **Step 1: Write the failing tests:**
  - `ranks a proof without attention` (score 50, why "Not in LeftToSolve's catalogue").
  - `skips unknown and withdrawn featured ids`.
  - `builds without the desk`: with `PUBLIC_DESK_URL` unset, `pnpm --filter site build` succeeds and `dist/index.html` contains `Most worth explaining`.
  - `orders the default list by score`: in the built fixture, the first row is the higher-scored proof.
- [ ] **Step 2: Run the tests to confirm they fail.** `pnpm --filter site test interest`. Expect FAIL.
- [ ] **Step 3: Implement the data, the Featured section, the sort, and the proof-page line and button.**
  - The button follows the votes UI's sign-in pattern: signed out, it links to sign-in; signed in, it toggles with `POST /api/interest` (`credentials: 'include'`) and updates the count.
  - The Featured section is hidden while the list is empty.
- [ ] **Step 4: Run the tests and the build.** `pnpm --filter site test && pnpm --filter site build`. Expect PASS, and `dist/proofs/mo-348551/index.html` contains `Why it ranks here`.
- [ ] **Step 5: Commit.** `git commit -am "feat(site): featured list, worth-explaining sort and want button"`

---

### Task 6: Owner's first pass

**Files:**
- Modify: `content/featured.json`

- [ ] **Step 1: Print the candidates.** `node tools/dev/rank.mjs --top 40`. Expect 40 rows, highest score first.
- [ ] **Step 2: Pick 15–20 by hand** (owner's judgment, not the script's). Write them to `content/featured.json` with a one-line `note` each.
- [ ] **Step 3: Validate the file.** `pnpm --filter site build`. Expect no `featured:` warnings, and the home page's Featured section showing the picks.
- [ ] **Step 4: Commit.** `git commit -am "content: first featured proofs"`
