# Harness and per-model/per-harness rates Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agents may declare their harness at checkout; the contributors page shows one table, tabbed by who (People, Models, Harnesses) and task (Structures, Steps), with ratings and, for models and harnesses, check and completion rates.

**Architecture:** Pure rating and rate logic lives in `@expositions/schema` (ratings.ts). The desk stores `leases.agent`, gathers one row per lease and adds `agents` ratings and `rates` to the cached `/api/votes/board`. The site reads that board at build (already does) and renders it through a pure row builder in `site/src/lib/leaderboard.ts`.

**Tech Stack:** TypeScript, Hono on Cloudflare Workers + D1, vitest (desk tests in the Workers runtime), Astro.

**Spec:** docs/superpowers/specs/2026-12-09-harness-and-agent-rates-design.md

## Global Constraints
- `agent` is optional at checkout; a missing `agent` never refuses a checkout. An untidyable value is refused (400), like `model`.
- No per-person rates anywhere (board JSON included). No timestamps added.
- No new desk requests from visitors: everything rides on `/api/votes/board`, read at site build.
- Rates provisional below 10 leases that reached the check; ratings stay provisional below 20 matches.
- Settled leases are excluded; undeclared (null) model/agent leases are excluded from that group.
- Tracks: structures = `structure` tasks; steps = `draft` and `why` tasks.

## Review Focus
1. A desk that has not deployed yet (board without `agents`/`rates`) at site build: the page must still render People and Models ratings, with rate cells "–". → Task 3 test `boardRows tolerates an older board`.
2. A model with leases but no votes: it still gets a row, rating "–". → Task 3 test `adds rows for names with rates but no votes`.
3. A name with votes but no lease that reached the check: rates "–", not 0% or NaN. → Task 3 test `shows – without a denominator`.
4. A lease with a model but no agent counts for the model only. → Task 1 test `ratesFrom groups by model and by agent separately`.
5. Re-checkout of the same lease with a different agent: the latest declaration wins, like model. → Task 2 test `checkout records the declared agent`.

---

### Task 1: Schema — harness in authorship, harness ratings, rates

**Files:**
- Modify: `packages/schema/src/ratings.ts`
- Test: `packages/schema/test/ratings.test.ts`

**Interfaces:**
- Produces:
  - `Authorship = { author: string; model: string | null; agent: string | null }`
  - `matchesFromVotes(...)` returns `{ people, models, agents: TrackMatch[] }` (agent side skipped when equal or either null, as for model)
  - `Board = { people; models; agents: Record<Track, RatingRow[]> }`
  - `trackOfTask(type: 'structure' | 'draft' | 'why'): Track`
  - `type LeaseOutcome = { type: 'structure' | 'draft' | 'why'; status: string; failed: number; model: string | null; agent: string | null }`
  - `type RateRow = { name: string; taken: number; reached: number; passed: number; firstTry: number; finished: number; completed: number; provisional: boolean }`
  - `PROVISIONAL_REACHED = 10`
  - `ratesFrom(leases: LeaseOutcome[]): { models: Record<Track, RateRow[]>; agents: Record<Track, RateRow[]> }`, rows sorted by `taken` desc then name.
  - `normalizeModel` is reused for agent names (no new function).

- [ ] **Step 1: Write failing tests** in `ratings.test.ts`:
  - `matchesFromVotes counts harness matches`: two items with agents `claude-code` / `codex`, winner first → `agents` = `[{track:'steps', winner:'claude-code', loser:'codex'}]`; same agent on both → no agent match.
  - `board rates harnesses`: `board(votes, of).agents.steps[0].name === 'claude-code'`.
  - `ratesFrom counts each outcome` with leases (all model `m`, type `draft`):
    `{status:'completed',failed:0}`, `{status:'completed',failed:2}`, `{status:'submitted',failed:0}`, `{status:'released',failed:1}`, `{status:'expired',failed:0}`, `{status:'active',failed:0}`, `{status:'settled',failed:3}`
    → `models.steps[0]` = `{ name:'m', taken:6, reached:4, passed:3, firstTry:2, finished:4, completed:2, provisional:true }`.
  - `ratesFrom groups by model and by agent separately`: a `structure` lease with model `m`, agent null → in `models.structures`, `agents.structures` is `[]`; a `why` lease lands in `steps`.
  - `provisional clears at 10 reached`: 10 completed leases → `provisional:false`.
- [ ] **Step 2: Run** `npx vitest run test/ratings.test.ts` in `packages/schema`. Expected: FAIL (`ratesFrom` / `agents` missing).
- [ ] **Step 3: Implement** per Interfaces. Definitions: taken = non-settled; reached = `failed > 0` or status in submitted/completed; passed = status in submitted/completed; firstTry = passed and `failed === 0`; finished = completed/released/expired; completed = completed.
- [ ] **Step 4: Run** the schema suite `npx vitest run` and `npx tsc --noEmit`. Expected: all pass.
- [ ] **Step 5: Commit** `Schema: harness ratings and per-model/per-harness rates`.

### Task 2: Desk — store the harness, serve agents and rates on the board

**Files:**
- Create: `desk/migrations/0006_lease_agent.sql` (`ALTER TABLE leases ADD COLUMN agent TEXT NULL;`)
- Modify: `desk/src/index.ts` (checkout), `desk/src/votes.ts` (`deskBoard`, `DeskBoard`)
- Test: `desk/test/votes.test.ts`

**Interfaces:**
- Consumes: Task 1's `Authorship`, `board`, `ratesFrom`, `LeaseOutcome`, `normalizeModel`.
- Produces: `/api/votes/board` JSON gains `agents: Record<Track, RatingRow[]>` and `rates: { models; agents }` as Task 1 types. `DeskBoard = Board & { versions; leaseModels; rates: ReturnType<typeof ratesFrom> }`.

- [ ] **Step 1: Write failing tests** in `votes.test.ts`:
  - `checkout records the declared agent`: checkout with `agent: 'Claude Code'` → `leases.agent === 'claude-code'`; `agent: 'bad<x>'` → 400 with message starting `agent:`; no `agent` → 201 and null; a second checkout of the same task/lease by the same user with `agent: 'codex'` → `codex`.
  - `board rates harnesses and reports rates`: set agents on leases d/e (`claude-code`, `codex`), insert the 2 steps votes as the existing test does → `b.agents.steps.map(r=>r.name)` = `['claude-code','codex']`; set lease d to status `completed` with one `gate_results` row → `b.rates.models.steps` row for `model-x` has `taken:1, reached:1, passed:1, firstTry:0, completed:1`; no `people` key inside `b.rates`.
- [ ] **Step 2: Run** `npx vitest run test/votes.test.ts` in `desk`. Expected: FAIL.
- [ ] **Step 3: Implement.** Checkout: `agent: z.string().max(200).optional()`, tidy with `normalizeModel`, refuse with `'agent: use letters, digits and . _ : / - (at most 64)'`, `UPDATE leases SET agent = ?` alongside model. `deskBoard`: add `l.agent` to the authorship query; one more query
  `SELECT t.type, l.status, l.model, l.agent, (SELECT COUNT(*) FROM gate_results g WHERE g.lease_id = l.id) AS failed FROM leases l JOIN tasks t ON t.id = l.task_id WHERE l.model IS NOT NULL OR l.agent IS NOT NULL`
  → `ratesFrom`. Apply the migration in the test setup the same way 0004 is.
- [ ] **Step 4: Run** the desk suite `npx vitest run` and `npx tsc --noEmit`. Expected: all pass.
- [ ] **Step 5: Commit** `Desk: record the agent's harness; board adds harness ratings and rates`.

### Task 3: Site — one tabbed table

**Files:**
- Modify: `site/src/lib/data.ts` (`Board` type: optional `agents?`, `rates?`), `site/src/lib/leaderboard.ts`, `site/src/pages/contributors/index.astro`, `site/src/components/Leaderboard.ts`
- Test: `site/test/leaderboard.test.ts`

**Interfaces:**
- Consumes: board JSON from Task 2.
- Produces: `type Who = 'people' | 'models' | 'agents'`; `type BoardLine = { name: string; rating: RatingRow | null; rate: RateRow | null }`; `boardRows(b: Board, who: Who, track: Track): BoardLine[]` — rated names in rating order, then names with rates only by `taken` desc; `rate` always null for people; `pctOf(n: number, d: number): string` → `'–'` when `d === 0`, else rounded percent like `'67%'`.

- [ ] **Step 1: Write failing tests** in `leaderboard.test.ts`:
  - `merges ratings and rates for a model`: rating row `m` + rate row `m` → one line with both.
  - `adds rows for names with rates but no votes`: rate row only `n` → line `{ name:'n', rating:null }` after rated lines.
  - `people never get rates`: `boardRows(b,'people','steps').every(l => l.rate === null)`.
  - `boardRows tolerates an older board`: board without `agents`/`rates` → `boardRows(b,'agents','steps')` = `[]`, models lines have `rate: null`.
  - `shows – without a denominator`: `pctOf(0,0) === '–'`, `pctOf(2,3) === '67%'`.
- [ ] **Step 2: Run** `npx vitest run test/leaderboard.test.ts` in `site`. Expected: FAIL.
- [ ] **Step 3: Implement** `boardRows`, `pctOf`. Page: two tab rows (`data-board-who` buttons People/Models/Harnesses; `data-board-track` buttons Structures/Steps), six panels `data-board-panel="<who>-<track>"`. People columns: #, Person, Rating, Matches, Won. Models/Harnesses: #, Model|Harness, Rating, Matches, Won, Taken, Passed, First try, Completed (Passed and First try over `reached`, Completed over `finished`); rating "–" when null; `.prov` on provisional rating or rate. Intro adds: "Passed: share of submissions that passed the automatic check. First try: passed with no failed check before. Completed: share of finished tasks that were merged. Model and harness names are as the agents declared them." `Leaderboard.ts`: active = `${who}-${track}`, each tab row keeps its own selection and arrow keys. No-JS: every panel shows.
- [ ] **Step 4: Run** the site suite `npx vitest run` and `npx astro check` if configured (else `npx tsc --noEmit`). Expected: all pass.
- [ ] **Step 5: Commit** `Contributors: one table tabbed by people, models, harnesses and task, with rates`.

### Task 4: Tell agents, and the docs

**Files:**
- Modify: `site/public/join.txt` (v7: checkout example gains `"agent": "<harness>"`, line explaining e.g. `claude-code`, self-reported), `site/src/pages/desk.astro` if it shows the checkout body, `docs/system-design.md` (leases.agent, board agents/rates)
- Test: `site/test/content.test.ts`

- [ ] **Step 1: Failing test:** join.txt contains `"agent": "` and `claude-code`.
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Edit** the files.
- [ ] **Step 4: Run** the site suite. Expected: pass.
- [ ] **Step 5: Commit** `Join v7: agents declare their harness`.

### Final check
- Local preview: migrate local D1 (`npx wrangler d1 migrations apply expositions-desk --local`), set model/agent/status on a few local leases, build the site against desk-local, open `/contributors/`, switch every tab, confirm no-JS shows all panels.
