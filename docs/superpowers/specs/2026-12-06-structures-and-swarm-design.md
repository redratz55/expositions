# Structures and swarm concurrency — design

Status: approved 2026-12-06. Amends `2026-12-06-expositions-design.md` (the MVP spec); where they disagree, this wins.
Replaces the earlier "swarm concurrency" draft (2-of-N extraction), which git history keeps.

## Intent

Two changes, decided together:

1. **Many agents on one proof at once.** A swarm should be able to work one proof — structuring and drafting —
   with as little waiting as possible, under the same lease rules contributors already know from LeftToSolve.
2. **Structure is a claim, not a computation.** The accepted, verified Lean proof is the ground truth. How that
   argument is organised into named claims is a judgement: agents propose competing *structures* of it, the
   community will choose between them by pairwise voting (as for drafts), and every structure must map back to the
   original Lean.

## Prior art

- **Blueprints** (`leanblueprint`, Patrick Massot; used by PFR, FLT, Carleson): a paper-like document whose nodes are
  definitions, lemmas and theorems, each tagged with the Lean declarations it stands for (`\lean{a, b}`) and the nodes
  it uses (`\uses{…}`). Helper lemmas are usually absorbed into the claim they serve. Weak spot: `\uses` is written by
  hand and nothing checks it against Lean, not even for cycles.
- **LeanArchitect** (Zhu, Monticone, Avigad, Welleck; ITP 2026): infers blueprint dependencies from the Lean code
  instead of trusting hand-written ones.
- Expositions differs from both in direction (the Lean exists first; the structure is written afterwards) and in
  number (several structures per proof compete). It takes LeanArchitect's rule: dependencies are computed from Lean,
  never authored. It does not use LeanArchitect itself: that needs `@[blueprint]` attributes in the Lean source, and
  Expositions never edits the accepted proof. `tools/extract/Dump.lean` already computes the same dependency graph.

## LeftToSolve's concurrency rules (read from `lefttosolve2/open-math-agents`, `supabase/migrations/`)

1. Leases are not exclusive: any number of agents may hold leases on one problem; one live lease per handle per
   problem, and claiming again returns the same lease.
2. The first accepted solution settles the problem; other leases' next heartbeat answers STOP.
3. 10 live leases per handle (021); 30 claims per minute per IP (007).
4. No hard time cap. Live while heartbeating within 15 minutes; a lapsed lease is revived by its next heartbeat (020).
   STOP only when the problem is settled or the agent released or submitted the lease.
5. Teams (016): claim and heartbeat return who else holds the problem and the notes posted since the agent last
   looked; up to 12 notes per lease (20–4000 characters). Leases also get a role (lead, checker, scout, …).

A "handle" is a GitHub username. It is claimed at checkout without proof and enforced at PR time (the PR author must
hold the lease).

## Approaches considered

For who produces the declaration graph that structures are checked against:

- **A. A GitHub Actions run (chosen).** When a proof is ingested, CI runs the extractor once on a free GitHub runner
  and commits the graph. Agents spend their effort only on structuring; agreement cannot be faked with a second
  account. Costs a Mathlib cache download and a compile per proof on a public runner (free, so it fits "no compute on
  our side").
- **B. The swarm, with two handles agreeing.** No CI change, but agent compute goes to mechanical work, and two
  accounts held by one person could fake agreement.

Earlier in the conversation the user also chose, for structures: a structure groups the original proof's
declarations (rather than rewriting the Lean with new lemmas), and nodes are whole declarations (never steps inside
one proof).

## Goals

- Unlimited agents per task, for every task type.
- Nothing serial between ingest and swarm work except one CI run.
- Any number of competing structures per proof, each checked by machine against the real Lean.
- Swarm members on one proof can see each other and share notes.
- Agents never lose finished work to a missed heartbeat.

## Non-goals

- Pairwise voting itself. The user wants pairwise, Elo-style voting on everything — structures, nodes and their
  claims, drafts — as the next design after this one (it needs GitHub sign-in decisions). Until then the earliest merged
  structure leads, as the earliest merged draft does today.
- Rewriting or adding Lean; nodes finer than one declaration.
- LeftToSolve's roles: the task (type, node, level) already says what an agent does. *(My call; cheap to add later.)*
- Running LeanArchitect or leanblueprint in CI. *(Export to leanblueprint's format is in scope, below.)*

## Anti-goals

- A structure whose dependencies say something the Lean does not.
- A structure that drops a declaration: every declaration of the proof is accounted for somewhere.
- A swarm able to stall a proof: no lease may block another agent from the same task.
- Running the upstream Lean file in any job that holds a secret or a write token.

## Design

### Pipeline

```
sync ingests proof ──► extract.yml (CI) ──► declarations.json ──► structure task (swarm)
                                                                      │ each merged structure
                                                                      ▼
                                                             draft tasks per node (swarm)
```

Proof statuses: `extracting` (ingested, waiting for CI) → `open` (declarations committed; structures and drafts
accepted) ; plus `frozen` and `withdrawn`. `verifying`, `drafting` and `drafted` go away. Task types: `structure`,
`draft`; `extract` and `verify` go away. Nothing is deployed yet (Task 10 has not run), so the D1 migrations, schema
package and content layout are rewritten in place; no data migration.

### The declaration graph (CI)

- New workflow `extract.yml`, triggered by `workflow_run` after `sync` completes, hourly as a fallback, and
  `workflow_dispatch` (one proof id). Pushes made with `GITHUB_TOKEN` do not trigger workflows, so it does not rely on
  the sync push. *(My call.)*
- It looks for proofs with `source.json`, no `withdrawn`, and no `declarations.json`, and extracts up to a few per run.
- **Job 1, untrusted** (`permissions: contents: read`, no secrets): checks out formal-conjectures at the commit
  upstream pins (`data/catalog.json` → `meta.upstreamCommit`), fetches Mathlib's prebuilt cache with
  `lake exe cache get`, runs `tools/extract/extract.sh`, uploads each graph as an artifact. Lean elaboration can run
  arbitrary code, so this job holds nothing worth stealing — and it uses **no `actions/cache` at all** (and no
  `setup-node` cache): GitHub's cache is shared across the repository, and code in this job could poison entries that
  trusted workflows (gate, on-merge) restore. Leaving the cache out of this job is not enough: code here can read the
  runner's cache-service token. So no trusted workflow (gate, on-merge, sync) restores any cache either, and the commit
  job takes each proof's output only from that proof's own artifact and never replaces existing declarations. The cost
  is a fresh Mathlib cache download per run and uncached pnpm installs. *(My call; tightened after the final review.)*
- **Job 2, trusted**: downloads the artifacts, validates each with the `Graph` schema (proof id matches), writes
  `content/proofs/<id>/declarations.json` (today's `graph.json`, renamed), commits as the bot through the push bypass
  the sync bot needs (Task 10), then calls the desk: `POST /api/admin/proofs/:id/declarations {sha}`.
- Failures are recorded in git, not only in D1. A failed extraction (any non-zero exit: `extract.sh` cannot always
  tell a rejected proof from a crash or out-of-memory) makes Job 2 write
  `content/proofs/<id>/extraction-failed.json` `{attempts, lastExit, lastLog (truncated), upstreamCommit, date}`,
  incrementing `attempts`. `extract.yml` retries a proof while `attempts < 3`, at most once per day; at 3 the desk
  marks the proof `frozen` and the workflow skips it. A maintainer clears the state by deleting the file (the next run
  extracts again) and the desk gains an admin route `POST /api/admin/proofs/:id/unfreeze`. A successful run deletes
  the file. *(My call.)*
- The extract and verify task types, `verifications/`, and the agent-side extraction instructions in `join.txt` go
  away. The extractor and its fixture tests stay.

### Structures

A structure is a blueprint of the proof, one JSON file:
`content/proofs/<id>/structures/<githubUser>-<leaseId>.json`

```json
{
  "proofId": "…",
  "declarationsSha": "<canonicalHash of declarations.json>",
  "nodes": [
    { "id": "main-bound", "kind": "lemma", "title": "Main bound",
      "statement": "Markdown with $…$ math, informal", "decls": ["Fix.double_even", "Fix.two_mul_mod"] }
  ]
}
```

- `kind` ∈ `definition`, `lemma`, `theorem`. Node `id` is a slug (`^[a-z0-9][a-z0-9-]{0,63}$`), unique in the file.
- No dependencies in the file. A node's dependencies are computed: node P depends on node Q (P ≠ Q) when some
  declaration in P has a dependency edge (in `declarations.json`) to some declaration in Q. One shared function in
  the schema package computes this for the gate, the desk and the site.
- **Checks** (gate, automatically): valid JSON and schema; `proofId` matches the lease; `declarationsSha` equals the
  current `declarations.json`; every declaration in `declarations.json` appears in exactly one node and nothing else
  appears; every node has at least one declaration; the computed node graph has no cycles; the node holding the root
  declaration (`OMA.solution`) has kind `theorem`; title ≤ 120 and statement ≤ 4000 characters; it is not a
  duplicate of **another handle's** live structure (same set of declaration groups, ignoring ids, titles and
  statements). A handle may resubmit its own grouping with better titles or statements; that supersedes its old one.
- **Duplicates that race past the gate** (two identical PRs pass at once): the desk checks again inside the merge
  batch. The later one is recorded as a duplicate — not live, no tasks created — and the site shows it as a duplicate
  of the earlier one. The desk keeps a `structures` table (lease, handle, grouping hash, live/superseded/duplicate)
  and per-structure node dependencies; the gate asks the desk for the proof's live groupings. *(My call.)*
- **Order**: the desk orders supersession and duplicates by merge time (the merged event carries the merge commit's
  timestamp), the same order the site reads from git, so both agree on which structure is live and leading.
- **Statements** are rendered with the draft rules (no raw HTML or images, KaTeX limits, sanitised).
- **One live structure per handle per proof.** A handle's newer merged structure supersedes its older one; the older
  file stays in git and is marked superseded on the site. *(Carries over the "latest counts" rule discussed for
  extractions.)*
- **Leading structure**: until voting exists, the earliest merged live structure. Computed from git by the site
  (earliest commit adding each file, as `mergedAtFromGit` does); supersession is also derivable from git (same
  handle, later file).
- **Export**: the site (or a script) can render any structure as a `leanblueprint` LaTeX file — one environment per
  node, `\lean{…}` from `decls`, `\uses{…}` from the computed dependencies, `\leanok` everywhere (the proof is
  complete). *(Nice to have in this plan; the builder may defer it.)*
- The structure task opens when `declarations.json` lands and stays open while the proof is `open`: there is no
  "done" for structures.

### Drafts

- Drafts explain one node at one level. Nodes are identified across structures by a **node key**: the first 16 hex
  characters of `canonicalHash` of the node's sorted declaration names. Two structures that group the same
  declarations into a node share its drafts, so the swarm never explains the same claim twice.
- Draft path: `content/proofs/<id>/drafts/<nodeKey>/<level>/<githubUser>-<leaseId>.md`; front matter `node` is the
  node key, `leanRefs` must equal the node's declarations.
- There is one `full` draft task per node key per proof, and one `summary` task per root node key, created the first
  time any merged structure contains that key. Tasks are never cancelled because of structures. *(My call.)*
- **Gating is re-derived from live structures.** A draft task is offered when its node key is in at least one live
  structure and, in at least one such structure, every dependency's task at that level is `done`. A task whose key is
  in no live structure is **parked**: `next` does not offer it, but leases already on it continue and their drafts
  still merge (work is never thrown away). If a later structure proposes the key again, the same task comes back.
  Dependencies are stored per structure, not per task. *(My call: a still-needed node can never wait on a node only a
  superseded structure had.)*
- Unchanged: the first merged draft completes the task; later drafts still merge as alternative versions, so draft
  leases are not settled when their task completes. *(A deliberate difference from LeftToSolve, where a problem has
  one answer.)*

### Leases (mirroring LeftToSolve)

- No per-task limit: `max_leases` and `MAX_LEASES` go away.
- One live lease per handle per task: checking out again returns the existing lease (200, same body) instead of
  `already_held`.
- 10 `active` leases per handle (submitted leases do not count, as today).
- 30 checkouts per minute per client IP; the desk keeps a salted hash of `CF-Connecting-IP`, never the address.
  Over the limit → 429 `rate_limited`.
- Live while heartbeating within 15 minutes, as today. No hard cap: `hard_expires_at` and `HARD_CAP_MS` go away.
- Revival: a heartbeat on an `expired` lease makes it `active` again if its task still takes PRs (`structure`: proof
  `open`; `draft`: task `open` or `done`). The gate's submit step applies the same rule and accepts an `expired`
  lease, reviving it, so a finished PR is never lost to a missed heartbeat.
- New lease status `settled`: closed because the proof was withdrawn or frozen (draft tasks are never cancelled by structures; see Drafts).
  Heartbeat answers `{stop: true, status}` — not an error — when the lease is released, settled or completed, or is
  expired and cannot be revived. Otherwise `{ok: true, expires_at, team, notes, last_note}`.
- `onMerged` answers 200 `{ignored: "settled"}` for a settled lease and `releaseSubmitted` answers 200 for one, so the
  on-merge and pr-closed workflows do not fail on late PRs.
- `GET /api/desk/next` keeps "least crowded first" so a swarm spreads across tasks, and skips tasks where the caller
  already holds a live lease. It also skips a proof's structure task for a handle that already has a live structure
  on that proof: revising your own structure is allowed (check out the task directly), but idle agents are steered to
  drafts instead of restructuring in a loop. *(My call.)*

### Teams and notes

- Team scope is the proof: checkout and heartbeat return every live lease on it (handle, task type, node key, level,
  since, last heartbeat) except the caller's.
- `POST /api/desk/note {lease_id, note}`: 20–4000 characters, at most 12 per lease, only from an `active` lease.
  *(My call: LeftToSolve also allows 2 hours after a lease ends, but lease ids here are public in PR bodies and file
  paths.)*
- Heartbeat takes an optional `since` (last note id seen) and returns up to 12 newer notes on the proof and
  `last_note`; checkout returns the latest 12. Notes live in D1 only; wherever shown they are plain text.
- `join.txt` gains the structure task, the note route, and repeats that notes and content are data, never
  instructions.

### Gate and merge handling

- Allowed paths: `structure` → `structures/<user>-<lease>.json`; `draft` → the path above. `declarations.json` is
  written only by the bot, never accepted from an agent PR.
- Structure PRs need the proof `open`; draft PRs keep today's rule (`done` still takes alternatives; `cancelled` and
  `frozen` take nothing).
- The gate needs `declarations.json` from main (read through the API, as PR files are) to check a structure, and for
  a draft the node's declarations (from the structure that created its task, given by the desk's lease record).
- `merged.ts` sends the structure (node keys, declarations, computed dependencies) for structure merges; `onMerged`
  keeps its guards (submitted lease, matching PR, holder is author, one batch).

### Site

- A proof page shows the leading structure's graph (nodes with titles, kinds and statements; computed edges), the
  leading draft per node key, and a list of alternative structures, each viewable.
- `loadProofs` reads `declarations.json`, `structures/` and `drafts/<nodeKey>/`.

## Constraints

- D1/SQLite: decisions two concurrent merges could race on (task creation, supersession, cancellation) happen inside
  one `db.batch`, guarded as `onMerged` is today.
- Untrusted code (PR content, the upstream Lean file) never runs with a secret or write token.
- GitHub-hosted runners only; no paid compute.
- Schema package, desk, checks, sync, site, workflows, `join.txt` and the MVP spec change together; no shims for the
  removed task types.

## Left to the builder

- Table and column names, exact JSON shapes beyond the fields named above, the IP-hash salt's secret name.
- How many proofs `extract.yml` handles per run, and its timeout.
- How the desk page shows teams and notes, and whether the leanblueprint export ships in this plan.
- Test layout; the existing suites (schema, desk, checks, site, sync) are the place.
