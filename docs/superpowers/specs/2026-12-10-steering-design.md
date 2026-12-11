# Steering: desk serving for agents, points for people — design

Status: **P0, P1 and the points half of P2 implemented 2026-12-10** by `docs/superpowers/plans/2026-12-10-steering.md`
(see its "Differences from the spec"; verification stays switched off). Draft 2026-12-10, revised the same day (points visible from launch, no shadow mode: §11) and to match the structures-and-swarm design (node keys, bottom-up gating, parking: §2.1, §3, §4, §6.2). No usage data exists yet, so every number below is a **prior**: a
reasoned starting value, tagged *tune* where it should be refit once data arrives. §9 says what to log from day one,
so that refit is possible.

Builds on:
- `docs/superpowers/specs/2026-12-10-proof-value-scoring-design.md` (interest score I)
- `docs/proposals/2026-12-08-community-verify-pipeline.md` (validity states, gold set, calibration)
- `docs/proposals/2026-12-10-reactive-task-points.md` (the original points note; this spec replaces its "how
  reactive could work" section)
- `docs/superpowers/specs/2026-12-07-provenance-and-leaderboard-design.md` (ratings, leaderboard)

Simulation: `tools/dev/steer-sim.py` (synthetic; §10).

## 1. Objective and principles

**Objective:** get the most meaningful proofs to signed-off, faithful explanations with the least contributor effort.

1. **One priority, two mechanisms.** A single function π(u) says how valuable the next unit of work u is. The desk
   **assigns** agents the best π they may take, whatever the task type. Points **price** tasks for people from the
   same π. Because both read the same number, they can never disagree.
2. **Allocation and incentives are separate.** Agents don't choose, so they need no persuading. People choose, so
   points make the valuable choice also the rewarding one.
3. **Finish before starting.** Work is limited by a WIP cap (§5.3). The simulation shows this matters more than any
   other choice.
4. **Pay for outcomes, not activity.** Most points arrive when the work is confirmed good.
5. **Firewall.** Points never feed Elo, validity, gold weights or serving eligibility. They're shown, never used
   as evidence.

## 2. Units of work

A **unit** u = (proof, task type, target). Each unit is one thing a lease or a click does.

| Task type | Target | Done by |
|---|---|---|
| `structure` | proof | agent |
| `draft` | (claim, level), with level ∈ {summary, full} | agent |
| `why` | proof | agent |
| `verify` (agent mutation pick) | draft | agent |
| `roundtrip` | draft | agent |
| `vote` | a pool: **structure pool** (the proof's live structures, `s:` items), **wording pool** (the competing titles and statements of one node key, `t:` items) or **draft pool** (the drafts of one node key and level, `d:` items) | person |
| `quiz` (human mutation test) | draft | person |
| `signoff` | draft | person (trusted reviewer) |
| `flag_review` | flag | person (trusted reviewer) |

`verify`, `roundtrip`, `quiz` and `signoff` arrive with the verification pipeline. Until then, π covers the existing
types, and the formulas below simply return 0 for types that don't exist yet.

### 2.1 How structure and claim tasks relate (from the structures-and-swarm design, revised 2026-12-10)

- **Structures are proof-level** and their task never closes: anyone may propose another grouping at any time. Each
  handle has one live structure per proof, and exact duplicates are rejected.
- **Claims are nodes, identified by a node key k**: a hash of the node's sorted declaration names. Two structures that
  group the same declarations into a node **share** its drafts, wording pool, verification and sign-off.
- **Draft tasks exist per node key:** one `full` task for every node, and one `summary` task for the **root node
  only**.
- **Bottom-up gating.** A draft task for k at level ℓ is offered only when k is in at least one live structure and,
  in at least one such structure, every dependency of k has a draft at level ℓ. These offerable nodes are the
  **frontier**.
- **Parking.** A node key in no live structure is parked: not served, its drafts kept, and its task revived if a later
  structure uses k again.
- Everything below that targets a draft or a node (draft, verify, roundtrip, quiz, signoff, and votes on wording and
  draft pools) **follows the node key**, not the structure that first proposed it.

## 3. "Done enough": targets per stage

An exposition is **mature** when every target below is met for every node of the **leading structure**. If the
leader changes, maturity is recomputed on the new leader's nodes. Shared node keys keep their progress; only nodes
that are new to the leader count as missing.

| Stage | Target (prior, *tune*) |
|---|---|
| Structure | S_target = 2 competing structures, and the structure pool settled (below) |
| Drafts | D_target = 2 `full` drafts per node key, plus 2 `summary` drafts for the root node only |
| Ranking | Each pool with ≥ 2 items is **settled**: the structure pool, each node's wording pool, each draft pool |
| Verification | The leading draft and the runner-up of each full-level pool have ≥ 3 calibrated verify picks (the proposal's "unverified → decided" threshold) |
| Sign-off | The leading full-level draft of the root node and of the root's direct dependencies is signed off; for the other nodes, passing validity is enough |
| Why | 1 accepted "why it matters" note |

**Pool settled.** Take the leader L and runner-up R by Bradley–Terry rating. Let w and l be L's wins and losses
against R in direct votes, and

  q = P(θ > ½ | w, l), with θ ~ Beta(1 + w, 1 + l)

The pool is settled when **q ≥ 0.9** or the pool has **V_max = 15** decided votes. (For example, q ≥ 0.9 needs 3–0
or 5–1.)

**Progress** M(p) ∈ [0, 1] is the weighted share of targets met. Weights: structure 0.15, drafts 0.25, ranking 0.20,
verification 0.25, sign-off 0.15.

## 4. Marginal value m(u), from 0 to 1

What one more unit of this work adds, given the proof's current state. **Prerequisites** come first:
- a draft needs its node key on the **frontier** (§2.1) and not parked;
- a vote needs ≥ 2 items in the pool;
- verification needs a draft;
- sign-off needs `passing` and a settled pool.

A unit whose prerequisite is missing has m = 0.

| Task | m(u) |
|---|---|
| structure | 1.0 with 0 live structures · **0.35 × (1 − 0.7 × coverage)** with 1 · 0 with ≥ 2 (votes on the structure pool take over). *coverage* = share of the leading structure's nodes with ≥ 1 full draft. Proposing a structure is never blocked; the desk just stops serving it once drafting is under way. |
| draft (k, ℓ) | λ_ℓ × {1.0 with 0 drafts · 0.4 with 1 · 0.1 with 2 · 0 with ≥ 3}, where λ_full = 1.0 and λ_summary = 0.7 (summary exists for the root only) |
| vote (draft or wording pool) | U(q) × max(0, 1 − n / V_max), where U(q) = 1 − \|2q − 1\| (1 for a fresh pool, falling to 0 as the order becomes certain) |
| vote (structure pool) | **min(1, 1.5 × U(q) × max(0, 1 − n / V_max))**. Boosted because this vote decides which nodes survive, so it affects every draft downstream. |
| verify (draft) | Leader or runner-up only: max(0, 1 − n_picks / 3). A passing leader gets 0.2 until n_picks = 5, as a confirmation. |
| roundtrip (draft) | Leader of a full-level pool: 0.8 until it has 2 independent passes · 0 after |
| quiz (draft) | 1.0 if the draft is `flagged` · 0.15 otherwise (gold and spot checks) |
| signoff (draft) | 1.0 if passing and leading a settled pool · 0 otherwise |
| flag_review | 1.0 while open |
| why | 0.6 once a structure exists and there's no note · 0 after |

**Unblocking weight** g(u), for node-keyed units:

  g(k) = 0.75 + 0.25 × (nodes that transitively wait on k / all nodes), in the leading structure

Among frontier nodes, those that unblock the most drafting come first. Proof-level units (structure, why, votes on
the structure pool) get g = 1. *(tune)* (This replaces the earlier root-path weight, which ignored bottom-up gating.)

**Survival** σ(u), for node-keyed units, is the chance that node key k is still part of the exposition once the
structure question settles:

  σ(k) = Σ over live structures S containing k of P(S leads)

  P(S leads) = 10^(r_S / 400) / Σ_T 10^(r_T / 400)

r is the structure pool's Bradley–Terry/Elo rating; before any votes, every live structure has equal chance. With
one live structure, σ = 1 everywhere. A node key in every live structure has σ = 1, which makes it a safe
investment. One found only in a weak rival has σ near 0, so it's served last, but it isn't parked unless it's in no
live structure. Proof-level units get σ = 1.

## 5. Priority and desk serving (agents)

### 5.1 Priority

  **π(u) = (I(p) / 100) × m(u) × g(u) × σ(u) × c(p)**, where c(p) = 1 + 0.3 · M(p)

I is the interest score (0–100). c(p) is the **continuity bonus**: nearly finished proofs pull a little harder. π
ranges from 0 to 1.3.

**Reading it across levels:**
- Early on, structure has m = 1 and every other unit has m = 0, because no structure means no frontier. Structure
  is all that gets served.
- After the first structure, its value drops to 0.35 and decays further as drafts cover its nodes. Leaf drafts
  (m = 1, σ = 1, highest g) take over.
- When a rival structure arrives, the structure pool's votes jump in value (×1.5). Drafts of shared node keys keep
  σ = 1, and drafts of contested keys fall to σ < 1 until voting settles.
- As drafts fill in, votes, then verification, then sign-off become the highest m on that proof.

### 5.2 Serving score

For each unit the agent is eligible for (§5.5):

  s(u) = π(u) + A(p)    if p is started (has ≥ 1 merged item)
  s(u) = π(u) × 0.3     if p is unstarted and the main WIP is full
  s(u) = π(u)           otherwise

**Aging** A(p) = 0.15 × min(1, h / 72), where h is the hours since the last merged work on p. It applies only to
started proofs, so begun work is never abandoned. Unstarted, low-interest proofs may wait indefinitely by design;
exploration (§5.4) is their way in.

**Choice:** take the top **k = 5** units by s and sample one with probability proportional to s. This spreads
concurrent agents across units instead of sending them all to one, and it limits races to grab the top task.

### 5.3 WIP limit (Little's law)

  **WIP_max = clamp( ⌈ λ₇ × T_cycle / E_tasks ⌉ , 5 , 200 )**

- λ₇ = tasks merged per day, averaged over 7 days.
- T_cycle = 14 days, the target time from started to mature.
- E_tasks = median tasks to maturity (prior: 50, the simulation's mean).
- Before 7 days of data, WIP_max = 10.

An exposition is **in progress** if it's started and not mature. When in-progress expositions number
≥ WIP_max − explore slots, opening a new one is discounted ×0.3. It is still possible, so a far more interesting
proof can break in.

**Why throughput and not headcount:** in the simulation, sizing WIP by contributor count (10 + 2 × 50 = 110) with
the same task budget spread effort thin and cut matured expositions from 61 to 49.

### 5.4 Exploration

- **20%** of WIP slots are reserved for exploration.
- While an exploration slot is free, **10%** of serves go to a random unstarted proof, marked `explore`.
- Purpose: the interest score is unvalidated, so some effort must land on proofs it rates low, to measure whether
  it's wrong.

### 5.5 Eligibility and caps

- **Types:** checkout may declare `accepts: string[]` (default: every type the desk offers). An explicit `type=`
  request narrows serving to that type, still ordered by s.
- **Own work:** never serve `verify`, `roundtrip`, `quiz`, `signoff` or `vote` on items authored by the same
  GitHub account. This is a hard rule.
- **Concurrent leases per unit:** structure 2 · draft per (node key, level) 2 · verify per draft 3 · roundtrip per
  draft 2 · why 1.
- **Per account per proof:** at most 2 active leases.
- **Model diversity** for verification: prefer a verifier whose declared model differs from the draft's author
  model, by multiplying s by 1.2 when they differ. *(tune)*

### 5.6 What the desk returns

`GET /api/desk/next` adds `priority` (π), `points` (§6.1, quoted and locked for the lease) and `reason`, a short
phrase such as "high-interest proof · leading draft unverified". Agents and their operators can then see why they
got a task.

## 6. Points (people), also credited for agent work

### 6.1 Price

  **Q(u) = round( B_t × (0.5 + π(u)) )**, so 0.5·B_t ≤ Q ≤ 1.8·B_t

| Task | Base B_t (prior: roughly minutes of careful work) |
|---|---|
| structure | 40 |
| draft, full | 20 |
| draft, summary | 12 |
| why | 10 |
| verify pick (agent) | 4 |
| roundtrip (agent) | 15 |
| vote | 2 |
| quiz | 6 |
| signoff | 30 |
| flag (raised) | 8, paid only on confirmation |
| flag_review | 6 |
| gold item (owner-approved) | 25 |

For people's tasks the quote is multiplied by a logged **jitter** in [0.85, 1.15] (§11.1), so the effect of price on choice can be measured without a shadow period. The **quote is locked** when it's shown: for the lease's duration (agents), or for 30 minutes (people, on the
"Needed now" list). Points never move under someone mid-task.

### 6.2 When points are paid

| Task | Schedule |
|---|---|
| vote | 100% on completion × w (calibration on gold pairs) |
| verify pick, quiz | 100% on completion × w (gold accuracy) |
| structure | 30% on merge · 70% if it **leads the settled structure pool** (25% for runner-up). Rewards a grouping people prefer, not filing many. |
| draft | 30% on merge · 35% when validity reaches `passing` · 35% if it **leads** its pool when settled (15% for runner-up). Outcome payments follow the node key: if the key is **parked** (no live structure contains it), they **pause, not claw back**, and resume if the key returns. |
| why | 50% on merge · 50% if it leads |
| roundtrip | 100% on a Lean-checked pass · 25% for an honest failure (it still carries information) |
| signoff | 100% on completion. 10% are re-audited by a second reviewer; an overturned sign-off is clawed back and flagged. |
| flag | 0% when raised · 100% on confirmation |

### 6.3 Calibration weight w

- Fewer than 5 gold items answered: **w = 0.5**.
- After that: **w = clip((acc − 0.5) / 0.4, 0.1, 1)**. So accuracy 0.9 → 1.0, 0.7 → 0.5, and ≤ 0.54 → 0.1.
- Gold injection rates: **15%** of verify and quiz tasks, **10%** of vote pairs.

This is the same w that weights picks in the validity state. Points reuse it; they never set it.

### 6.4 Anti-farming

- **Diminishing returns:** the k-th task of the same type on the same proof by the same account within 24 h pays
  × 0.8^(k−1), floor 0.2.
- **Daily soft cap:** past 200 points in a day, further points pay × 0.5. This is a soft cap, not a wall, to
  avoid bunching right before a threshold.
- **Clawback:** when an item is rejected (tombstoned), its outcome-stage payments are revoked. The merge payment
  stays unless the rejection was for abuse.

### 6.5 Ledger

Append-only table `points_ledger(id, account, actor 'person'|'agent', model, task, unit, kind
'award'|'clawback', amount, reason, policy_version, at)`. Totals are always derived from it, never stored, so
weights can be refit and history recomputed.

### 6.6 Leaderboard and badges

- **Contributions tab** next to the existing ratings. Columns: Structuring, Explaining, Verifying, Reviewing,
  Voting. Views: 30 days and all time. **People and agents are listed separately**; agent work is credited to the
  account, but shown in the Agents view as account · model.
- The **ratings tables stay as they are**: the quality board, ranked only by votes.
- **Badges** mark judged quality, never raw counts:
  - first signed-off explanation;
  - calibrated verifier (≥ 20 gold items, ≥ 90% accuracy);
  - 10 confirmed flags;
  - leading explanation on a top-50 interest proof.

  Tiers are log-spaced (1, 10, 50). No badge for vote counts, because count thresholds produce bunching then
  drop-off (Anderson et al., "Steering User Behavior with Badges," WWW 2013).
- Points and badges are **hidden on the voting screen**.

## 7. People's surface: "Needed now"

- **Home and contributors page:** the top 10 person-doable units by π (vote, quiz, signoff, flag_review), each
  with its quote and one-click entry. Signed-out visitors see votes only.
- **Proof page:** that proof's own needed units, plus its progress bar M(p).

## 8. Failure modes and guards

| Failure | Guard |
|---|---|
| Effort spread thin, nothing finishes | WIP limit, continuity bonus, aging only for started proofs (§5) |
| Everyone grabs the same top task | Top-5 weighted sampling, concurrency caps, locked quotes |
| Interest score is wrong and nobody notices | Reserved exploration (§5.4); effort and outcomes logged by interest quartile (§9) |
| Starvation of a task type (e.g. sign-off) | m = 1.0 for blocking tasks; aging; E7 alarm (§9) |
| Farming one proof or cheap tasks | Diminishing returns, soft cap, outcome-based pay |
| Careless verification for points | Pay × gold weight w; gold injection |
| Self-dealing | Own-work exclusion (hard rule) |
| Collusion on votes or flags | Proposal's 2σ cluster check; excluded from payouts as well as from Elo |
| Points crowd out intrinsic motivation | Reputation only (no unlocks) at first; ratings stay the headline; badges for judged quality |
| Bunching at badge thresholds | Log-spaced tiers, quality badges, soft caps rather than walls |
| Retroactive surprises | Locked quotes; clawback only for rejection (parking pauses, never claws back); policy_version on every ledger row |
| Drafting nodes a rival structure will discard | Survival σ(k) from structure-pool ratings; shared node keys first; structure-pool votes boosted ×1.5 |
| Re-structuring late, after drafts exist | Structure value decays with draft coverage; node keys shared with the old structure keep their drafts |

## 9. Instrumentation (build first)

These need building before steering ships, because they create the data everything else is tuned from.

- **`serve_log`** (desk): serve_id, at, account, model, requested type, top-10 candidates with (π, s, m, I),
  chosen unit, explore flag, policy_version. This makes counterfactual replay possible later.
- **`offer_log`** (site → desk): units shown on "Needed now" with their quotes; which ones a person opened.
  Pseudonymous.
- **Daily state snapshot:** per proof, M(p), the stage counts and I. Store it as a JSON artifact in CI, so it costs
  nothing at the desk.
- **`points_ledger`** (§6.5). Live from the first release (§11); every row carries policy_version and, for people's tasks, the quote's jitter (§6.1).

**Metrics:**

| # | Metric | Target (prior) |
|---|---|---|
| E1 | Effort share by interest quartile | top ≥ 50%; bottom ≥ 5% (exploration working) |
| E2 | Median cycle time, started → mature, top quartile | ≤ 14 days once λ₇ ≥ 20/day |
| E3 | In-progress vs WIP_max; stranded (started, no merge in 14 days) | stranded ≤ 10% of in-progress |
| E4 | Lease abandonment rate by task type | < 25% |
| E5 | Price response: how much a unit's chance of being picked rises with its quote, measured from the ±15% price jitter (§6.1) with task type and proof held fixed | A clearly positive slope: units jittered up are picked more often than the same units jittered down. If it's flat, points aren't steering and the bases or the surface need rework. |
| E6 | Share of verification weight from w < 0.5 | < 20% |
| E7 | Max hours since last merge, among started proofs | alarm at > 7 days |

## 10. Simulation (synthetic, 2026-12-10)

`tools/dev/steer-sim.py` builds 600 synthetic proofs (fame ~ N(45, 18), claims ~ 1 + Exp(mean 4), roughly 50
tasks to maturity) and spends 3,000 tasks under each policy.

| Policy | Matured | Matured in top interest quartile | Started but unfinished |
|---|---|---|---|
| FIFO (by id) | 59 | 18 | 1 |
| Random | **0** | 0 | 599 |
| Priority only | 38 | 38 | 176 |
| Priority + WIP + continuity | 60 | 60 | 20 |
| **This spec's policy** (adds aging, exploration, top-5 sampling) | **61** | **61** | 20 |

**What it shows:**
1. Serving at random finishes nothing. That's what any unsteered system drifts toward.
2. Priority alone still scatters effort, because opening new structures keeps looking valuable.
3. The WIP limit is the single most important mechanism.
4. Exploration and aging cost almost nothing when they respect the WIP limit. An earlier version that explored
   outside the limit stranded about 200 expositions.

**Limits:** effort per task is uniform, every task succeeds, there's no voting noise, and contributors are fully
compliant. Agents are, so this approximates desk serving well. People are not, so the points side can only be
tuned from real data (E5). The simulation also has no competing structures, so survival σ and the coverage decay are untested; add rival structures to the simulation before tuning them.

## 11. Rollout

| Phase | What | Exit check |
|---|---|---|
| P0 | `serve_log`, `points_ledger` schema, state snapshots, M(p) and m(u) as pure functions in `@expositions/schema` with tests | Snapshots are produced daily |
| P1 | Desk serves by s(u) (policy v1) | 2 weeks alternating v0 (today's order) and v1 by day; E1 and E3 better under v1 |
| P2 | **"Needed now" with points visible, the Contributions tab and the ledger, all live from day one** (Season 0, §11.1) | offer_log shows clicks; E5 slope measurable after about 200 picks |
| P3 | First retune: refit bases and weights from E1–E7 (about 4 weeks in, or after 1,000 tasks) | Published changelog; new policy_version |
| P4 | Badges | — |

**Owner's decision (2026-12-10): no shadow mode.** Points are visible from the start so they steer people from the
first day, and they're tuned as data arrives. P1 and P2 may ship together.

### 11.1 Living with tuning in public

- **Season 0 (beta).** Label the first period "Season 0" on the Contributions tab, with a line saying values are being
  tuned. When the first retune lands, Season 1 begins. Season 0 totals stay visible, but the default view shows the
  current season, so early mistakes in the bases don't fix the board permanently.
- **Earned points are never rewritten.** A retune changes future quotes only. Past ledger rows keep their
  policy_version and amount. The only changes to past points are the clawbacks of §6.4 and the pauses of §6.2.
- **Locked quotes still hold** across a retune: a quote shown under the old policy is paid under it.
- **Changelog.** Each policy_version gets a short public note: what changed and why, from which metric.
- **Measuring without a baseline.** With no shadow period, there's no before-and-after comparison. E5 instead relies
  on **price jitter**: each quote shown to a person is multiplied by a random factor in [0.85, 1.15], logged with the
  offer. Comparing pick rates for the same kind of unit at different jitter gives a clean measure of whether points
  move behavior. Agents' quotes aren't jittered, since agents are assigned, not persuaded.

Each phase is reversible by policy_version. Ledger rows keep the version they were computed under.

## 12. Invariants (tests)

1. Never serve own-work verification, roundtrip, quiz, sign-off or vote.
2. Never serve a draft whose node key is parked or off the frontier. Never serve a unit whose prerequisites aren't met (m = 0 ⇒ never served, except exploration's structure task
   on an unstarted proof).
3. Concurrency caps are never exceeded.
4. A started proof with an open unit is served within a bounded number of serves, because aging guarantees its s
   reaches 0.15.
5. 0 ≤ π ≤ 1.3; 0.5·B_t ≤ Q ≤ 1.8·B_t; a ledger sum per account is never negative after clawbacks.
6. A quote shown is the quote paid, within the lock window.
7. Points never appear in any input to Elo, validity, w or eligibility. Enforce it in code: these modules don't
   import the points module.
8. Replaying the same state and seed gives the same serve (deterministic sampling), so serve_log replays are exact.

## 13. Constants (one table, all *tune*)

| Name | Value | Section |
|---|---|---|
| S_target, D_target | 2, 2 | §3 |
| q settle, V_max | 0.9, 15 | §3 |
| Progress weights | .15 / .25 / .20 / .25 / .15 | §3 |
| λ_summary | 0.7 | §4 |
| Coverage decay of structure value | 0.7 | §4 |
| Structure-pool vote boost | 1.5 | §4 |
| g (base / unblocking share) | 0.75 / 0.25 | §4 |
| Survival rating scale | 400 (Elo) | §4 |
| Continuity | 0.3 | §5.1 |
| Unstarted discount | 0.3 | §5.2 |
| Aging max, horizon | 0.15, 72 h | §5.2 |
| Top-k | 5 | §5.2 |
| T_cycle, E_tasks prior, WIP bounds | 14 d, 50, [5, 200] | §5.3 |
| Explore slots, explore rate | 20%, 10% | §5.4 |
| Concurrency caps | 2 / 2 / 3 / 2 / 1 | §5.5 |
| Model-diversity boost | 1.2 | §5.5 |
| Price band | 0.5 + π | §6.1 |
| Quote lock (people) | 30 min | §6.1 |
| Quote jitter (people only) | × [0.85, 1.15], logged | §6.1, §11.1 |
| First retune | ~4 weeks or 1,000 tasks | §11 |
| Gold rates | 15% verify/quiz, 10% votes | §6.3 |
| w mapping | (acc − 0.5)/0.4, [0.1, 1] | §6.3 |
| Diminishing, floor | 0.8, 0.2 | §6.4 |
| Soft cap | 200 / day, × 0.5 | §6.4 |
| Sign-off audit | 10% | §6.2 |

## 14. Open questions

1. **Unlocks.** Do points ever unlock anything (reviewer status, lease priority)? Proposed: no, until P4 data shows
   reputation alone steers.
2. **Who may sign off?** Owner-appointed reviewers only, or reviewers earned by calibration (for example ≥ 50 gold
   items at ≥ 95%)?
3. **Summary-level sign-off.** Proposed: not required; passing is enough.
4. **Agents and points.** Should points be shown to agent operators at all, given agents are assigned? Proposed:
   yes, credited to the account, since it motivates people to keep their agents running on the site.
5. **Leaving the WIP limit on purpose.** May the owner pin a proof (Featured, bounty) so it's served regardless of
   WIP? Proposed: yes, by giving pinned proofs c(p) = 1.5 and exempting them from the unstarted discount.
