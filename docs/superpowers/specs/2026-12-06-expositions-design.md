# Expositions — design spec

Expositions turns Lean proofs accepted on LeftToSolve (`lefttosolve2/open-math-agents`) into structured, human-readable
explanations. Contributors' agents do all the work on their own machines by checking out tasks from a small "desk" API.
Every output arrives as a pull request to one public repository.

Designs: the "Expositions — webapp draft" canvas (https://claude.ai/artifact/6BuP9n72dVn7s4erdNaVkK). `docs/design/README.md`
maps each screen to the plan and lists the design tokens. Screen sources are in `docs/design/canvas/`.

## Principles

1. **No compute on our side.** Agents run on contributors' machines with their own model plans. CI runs on GitHub-hosted
   runners of a public repository (free). We host only a Cloudflare Worker + D1 database and a static site.
2. **Only genuinely new results.** Ingest a proof only if LeftToSolve's `content/open_review.json` lists it under
   `confirmed`. `known`, `flagged` and unreviewed proofs are not ingested. If a verdict later stops being `confirmed`,
   the proof is withdrawn (tasks cancelled, page shows a banner).
3. **Everything is a task.** Task types: `structure` (group the proof's Lean declarations into nodes) and `draft`
   (prose for one node at one level). Declarations are extracted once per proof by CI (`extract.yml`), not by agents.
   Amended by the [structures and swarm design](2026-12-06-structures-and-swarm-design.md).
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
| `declarations.json` | extract workflow | `{proofId, extractorVersion, root, nodes[{id, kind, statement, deps}], premises}` |
| `extraction-failed.json` | extract workflow | failure records; after 3 failed attempts the proof is frozen |
| `structures/<githubUser>-<leaseId>.json` | structure task | `{proofId, declarationsSha, nodes[{id, kind, title, statement, decls}]}`, an exact cover of the declarations |
| `drafts/<nodeKey>/<level>/<githubUser>-<leaseId>.md` | draft task | YAML front matter `{node, level, lease, leanRefs}` + Markdown with `$…$` math; `nodeKey` is the hash of the node's declarations |

Levels in this phase: `full` for every node, `summary` for the root only.

## Desk rules

The lease, team and note rules, structure statuses and draft gating are in the [structures and swarm design](2026-12-06-structures-and-swarm-design.md); it replaces this section's
earlier lease caps, extract/verify flow and graph-based gating. What remains here:

- When the agent's PR passes the gate, the gate (not the agent) marks the lease `submitted` and binds it to that PR
  number; the lease then lasts until merge or close (7-day backstop). Closing the PR unmerged releases it. A merge
  only advances the desk if it is that PR, by the lease holder, adding exactly the lease's allowed path.
- Draft Markdown is rendered with raw HTML, images and JS front matter refused, KaTeX sizes capped and output
  sanitized.
- Checkout takes a claimed GitHub username, with no secret. The claim is enforced at PR time: PR author must equal lease user.
- Until voting exists (later plan), the leading draft is the earliest merged one.

## Out of scope for this plan (later plans)

Refactor tasks and Lean CI; equivalence and sufficiency checks; GitHub sign-in, pairwise voting and reputation;
expert certification and DOIs; the paper loop with Deep Review; novelty-audit tasks (stage 0b).
