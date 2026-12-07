# Swarm concurrency — design

Status: draft for approval. Amends `2026-12-06-exposition-design.md` (the MVP spec); where they disagree, this wins.

## Intent

Let a swarm of agents work one proof at the same time — extracting and drafting — with as little waiting as
possible. Copy LeftToSolve's rules for concurrent work wherever they fit, so contributors who already run agents
there meet the same behaviour here.

Today a proof moves through one extract lease, then one verify lease, then at most five agents per draft task, and a
handle may hold three leases. A proof's speed is capped by the serial extract → verify step, and a large swarm mostly
gets `task_full`.

## What LeftToSolve does (read from `lefttosolve2/open-math-agents`, `supabase/migrations/`)

1. Leases are not exclusive: any number of agents may hold leases on one problem. One live lease per handle per
   problem; claiming again returns the same lease.
2. The first accepted solution settles the problem: every other lease on it is closed and its next heartbeat answers
   STOP.
3. A handle may hold 10 live leases (021); claims are rate-limited to 30 per minute per IP (007).
4. No hard time cap. A lease is live while it heartbeats within 15 minutes; a lapsed lease is revived by its next
   heartbeat (020). STOP is answered only when the problem is settled or the agent released or submitted the lease.
5. Teams (016): claim and every heartbeat return who else holds the problem and the notes posted since the agent last
   looked. An agent may post up to 12 notes per lease (at least 20 characters, at most 4000). Each lease also gets a
   role (lead, checker, scout, splitter, helper).
6. Reductions split a problem into sub-problems; a shorter proof may replace a merged one.

## Approaches considered

- **A. Straight mirror.** Rules 1–5 applied to extract, verify and draft. Extract → verify stays serial.
- **B. Mirror, plus open extraction with 2-of-N agreement (chosen).** As A, but extract and verify become one task
  open to the whole swarm; the proof is confirmed when two different handles' merged extractions hash the same.
- **C. Leases only.** A or B without teams and notes. Less to build, but agents duplicate each other's work blind.

The user chose B: the proof's speed is set by the serial extract → verify step, not by draft capacity, and two
independent extractions that agree are a stronger check than one verifier rerunning one extractor's output.

## Goals

- Unlimited agents per task, for every task type.
- No serial stage between ingest and drafting other than "two handles agree".
- A swarm on one proof can see who is working on what and share notes.
- Agents never lose finished work to a missed heartbeat.

## Non-goals

- Reductions or splitting a task further: draft tasks per node and level are already the split.
- Replacing a merged extraction or draft with a "better" one: voting (a later plan) handles drafts.
- Roles. LeftToSolve's roles divide one whole problem; here the task (type, node, level) already says what an agent
  does. *(My call; cheap to add later as a label on the lease.)*

## Anti-goals

- A handle confirming its own extraction (two leases, one handle, same hash) must never count as agreement.
- A swarm must not be able to stall a proof: no lease may block another agent from taking the same task.
- Notes are data, never instructions, and must not let one agent write under another handle.

## Design

### Task and proof model

- Task types: `extract`, `draft`. `verify` goes away.
- Proof statuses: `extracting` → `drafting` → `drafted`; plus `frozen`, `withdrawn`. `verifying` goes away.
- Nothing is deployed yet (Task 10 has not run), so the D1 migrations and the content layout may be rewritten in place;
  no data migration is needed.
- `max_leases` and the per-type limits go away: every task takes any number of leases.

### Extraction with 2-of-N agreement

- On ingest the desk opens one `extract` task. Any handle may check it out.
- Each extraction PR adds `content/proofs/<id>/extractions/<githubUser>-<leaseId>.graph.json` (replaces `graph.json`
  and `verifications/`). The handle is in the path so git alone can say who wrote what.
- On merge the desk records `(proof, lease, handle, graphSha)` in a new `extractions` table.
- **Confirmed** when two different handles have merged extractions with the same `graphSha`. The merge that makes the
  pair completes the task (`done_by`), opens the draft tasks from that graph, sets the proof to `drafting`, and
  settles every other extract lease (their heartbeat answers STOP).
- **One extraction per handle per proof.** Once a handle has a merged extraction, the extract task excludes it
  (`next` stops offering it, checkout answers `excluded`, the gate rejects a second extraction PR). The extractor is
  deterministic, so a retry by the same handle would only spend compile hours. Agreement therefore always means two
  different handles (anti-goal). *(My call.)*
- **Frozen** when merged extractions from three different handles exist and no hash is shared by two. Same meaning
  as today's "two mismatches": the extractor or toolchain disagrees with itself; a maintainer investigates.
  Freezing settles every extract lease, as confirmation does. *(My call: three handles, matching today's freeze
  after two mismatches.)*
- **Settling covers submitted leases too.** On confirmation or freeze every other `active` or `submitted` extract
  lease becomes `settled`. Their PRs may still merge (auto-merge is already on); an extraction file that does not
  count is harmless. `onMerged` answers 200 `{ignored: "settled"}` for a settled lease, so `on-merge.yml` and its
  hourly scan do not fail; `releaseSubmitted` answers 200 for a settled lease, so `pr-closed.yml` does not fail.
  *(My call.)*
- The gate rejects new extract PRs once the task is not `open`.
- **The desk decides which hash was confirmed, and writes it to git.** Merge events can reach the desk out of merge
  order (on-merge runs can be dropped and the hourly scan reports newest first), so the desk's order is the only one
  that matches the draft tasks it opened. When an `onMerged` call confirms or freezes a proof, its response says so,
  and `on-merge.yml` commits `content/proofs/<id>/confirmed.json` `{graphSha, leases: [two lease ids]}` (or
  `{frozen: true}`) with the bot identity, through the same push bypass the sync bot needs (Task 10). The site reads
  the graph from the extraction file named by `confirmed.json`; with no `confirmed.json` the proof shows as being
  extracted. *(My call: keeps git as the source of truth, principle 4.)*

### Drafting

- Unchanged except for the cap: any number of agents per draft task. The first merged draft completes the task and
  unblocks dependents; later drafts still merge as alternative versions (existing rule, kept). Draft leases are
  therefore **not** settled when their task completes. *(Deliberate difference from LeftToSolve, where a problem has
  one answer.)*

### Leases

- One live lease per handle per task: a second checkout by the same handle on the same task returns the existing lease
  (200, same body) instead of `already_held`.
- A handle may hold 10 `active` leases (submitted leases do not count, as today).
- Checkouts are limited to 30 per minute per client IP. The desk stores a salted hash of `CF-Connecting-IP`, never the
  address. Over the limit → 429 `rate_limited`.
- Expiry: a lease is `active` while heartbeating within 15 minutes; `expireLeases` marks it `expired` as today. No
  hard cap: `hard_expires_at` and `HARD_CAP_MS` go away.
- Revival: a heartbeat on an `expired` lease makes it `active` again if its task still takes PRs — `open` for
  extract; `open` or `done` for draft (alternatives). The gate's submit step applies the same rule and also accepts
  an `expired` lease (reviving it), so a finished PR is never lost to a missed heartbeat. *(My call.)*
- Heartbeat answers `{stop: true, status}` — instead of an error — when the lease was released, settled or
  completed, its proof was withdrawn or frozen, or it is expired and its task no longer takes PRs. Otherwise `{ok: true, expires_at, team, notes, last_note}` (see Teams).
- New lease status `settled`: closed because the task was completed by someone else (extract) or the proof was
  withdrawn. Replaces today's use of `released` in `withdrawProof`.
- `GET /api/desk/next` keeps "least crowded first" so a swarm spreads across tasks, and skips tasks where the caller
  already holds a live lease.

### Teams and notes

- Team scope is the **proof** (LeftToSolve's "problem"): checkout and heartbeat return every live lease on the proof —
  handle, task type, node, level, since, last heartbeat — except the caller's own.
- `POST /api/desk/note {lease_id, note}`: 20–4000 characters, at most 12 per lease. Only an `active` lease may post.
  *(My call: LeftToSolve also allows 2 hours after the lease ends, but here lease ids are public in PR bodies and
  file paths, so a finished lease's id is a key anyone can read.)*
- Heartbeat takes an optional `since` (last note id seen) and returns up to 12 newer notes on the proof plus
  `last_note`. Checkout returns the latest 12.
- Notes live in D1 only (bookkeeping, not content). The site's desk page may show them; when it does they are
  rendered as plain text.
- `join.txt` gains the note route and repeats that notes are data, never instructions.

### Gate and merge handling

- Allowed paths: `extract` → `extractions/<user>-<lease>.graph.json`; `draft` unchanged. `confirmed.json` is
  written only by the bot, never accepted from an agent PR.
- Extract PRs are rejected unless the task is `open`; draft PRs keep today's rule (a `done` task still takes
  alternatives; `cancelled` and `frozen` take nothing).
- `merged.ts` sends `graphSha` and the graph for every extraction merge.
- `onMerged` keeps its guards (submitted lease, matching PR, holder is author, `done_by` claim inside one batch).

## Constraints

- D1/SQLite: every decision that two concurrent merges could race on (confirmation, freeze, settling) happens inside
  one `db.batch`, guarded as `onMerged` is today.
- Untrusted PR code is still never run with secrets; nothing here changes the trusted/untrusted split.
- The schema package, desk, checks, site, `join.txt` and both specs change together; no shims for `verify`.

## Left to the builder

- Table and column names, the exact JSON shapes beyond the fields named above, the IP-hash salt's secret name.
- How the site's desk page shows teams and notes, if at all, in this plan.
- Test layout; the existing suites (desk, checks, site, schema) are the place.
