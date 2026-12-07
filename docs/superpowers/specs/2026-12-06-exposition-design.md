# Exposition — design spec

Exposition turns Lean proofs accepted on LeftToSolve (`lefttosolve2/open-math-agents`) into structured, human-readable
explanations. Contributors' agents do all the work on their own machines by checking out tasks from a small "desk" API.
Every output arrives as a pull request to one public repository.

Designs: the "Exposition — webapp draft" canvas (https://claude.ai/artifact/6BuP9n72dVn7s4erdNaVkK). `docs/design/README.md`
maps each screen to the plan and lists the design tokens. Screen sources are in `docs/design/canvas/`.

## Principles

1. **No compute on our side.** Agents run on contributors' machines with their own model plans. CI runs on GitHub-hosted
   runners of a public repository (free). We host only a Cloudflare Worker + D1 database and a static site.
2. **Only genuinely new results.** Ingest a proof only if LeftToSolve's `content/open_review.json` lists it under
   `confirmed`. `known`, `flagged` and unreviewed proofs are not ingested. If a verdict later stops being `confirmed`,
   the proof is withdrawn (tasks cancelled, page shows a banner).
3. **Everything is a task.** Task types in this phase: `extract` (proof → `graph.json`), `verify` (an independent rerun of
   extract; outputs must hash identically), `draft` (prose for one node at one level).
4. **Git is the source of truth.** Content lives in `content/`; the desk holds only task, lease and proof-status
   bookkeeping. If the desk disappears, the content survives.
5. **Untrusted PRs never run with secrets.** All acceptance decisions (lease validity, allowed paths, schema) run in a
   trusted `pull_request_target` workflow that reads PR files through the GitHub API and never checks out or executes
   PR code. (LeftToSolve uses the same split: an untrusted compile stage and a trusted verdict stage.)

## Content layout (`content/proofs/<id>/`)

| File | Written by | Contents |
|---|---|---|
| `source.json` | sync bot | upstream repo + commit, proof/statement paths, LeftToSolve verdict (PR, date, evidence), license, optional `withdrawn` |
| `original.lean`, `statement.lean` | sync bot | copies of upstream `proofs/<id>.lean`, `statements/<id>.lean` |
| `graph.json` | extract task | `{proofId, extractorVersion, root, nodes[{id, kind, statement, deps}], premises}` |
| `verifications/<leaseId>.graph.json` | verify task | the verifier's own extraction output |
| `drafts/<nodeId>/<level>/<githubUser>-<leaseId>.md` | draft task | YAML front matter `{node, level, lease, leanRefs}` + Markdown with `$…$` math |

Levels in this phase: `full` for every node, `summary` for the root only.

## Desk rules

- `GET /api/desk/next` returns the least crowded open task the caller may take (fewest active leases, then oldest).
- Lease: initial and per-heartbeat expiry = now + 15 min (agents heartbeat every 10 min); hard cap after checkout of 4 h for `extract` and `verify` (they compile the proof
  twice) and 2 h for `draft`. Agents set up their toolchain before checking out, not under a lease.
  When the agent's PR passes the gate, the gate (not the agent) marks the lease `submitted` and binds it to that PR
  number; the lease then lasts until merge or close (7-day backstop). Closing the PR unmerged releases it. A merge
  only advances the desk if it is that PR, by the lease holder, adding exactly the lease's allowed path.
- Draft Markdown is rendered with raw HTML, images and JS front matter refused, KaTeX sizes capped and output
  sanitized.
- Parallel leases per task: `extract` 1, `verify` 1, `draft` 5. At most 3 active leases per GitHub user.
- An account never verifies a proof it extracted (`exclude_user`).
- Checkout takes a claimed GitHub username, with no secret. The claim is enforced at PR time: PR author must equal lease user.
- Verify flow: verify hash = extract hash → open drafts. Mismatch → a second verify. Two mismatches → proof `frozen`
  (extractor bug; maintainer investigates).
- Draft gating: a node's draft task at a level opens when every dependency's task at that level is `done`. The root's
  `summary` task opens when the root's `full` task is `done`. The first merged draft completes the task; drafts from other
  active leases may still merge as alternative versions.
- Until voting exists (later plan), the leading draft is the earliest merged one.

## Out of scope for this plan (later plans)

Refactor tasks and Lean CI; equivalence and sufficiency checks; GitHub sign-in, pairwise voting and reputation;
expert certification and DOIs; the paper loop with Deep Review; novelty-audit tasks (stage 0b).
