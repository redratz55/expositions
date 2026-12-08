# SDD ledger — plan: docs/superpowers/plans/2026-12-06-expositions-mvp.md
Note: spec present at docs/superpowers/specs/2026-12-06-expositions-design.md.
Pre-flight: T2 consumes T1 TaskType/Level/newLeaseId — match. T3 consumes MergedEvent — match. T4 lease route snake_case ↔ T7 fetchLeaseFromDesk maps it — match. T5 uses canonicalHash (unused by planSync; harmless). T8 consumes parseLeaseId from T7 — match.
Ruling: env has Node 26, not 20; no elan/jq/wrangler global — use local devDeps; Task 6 Lean steps cannot run until elan is installed — cost: extractor untested locally.
Ruling: @expositions/schema ships TS source (exports ./src/index.ts), no build — consumers bundle it (vitest/wrangler/astro/esbuild) — cost: Node CLIs need a bundler.
Task 1: complete (tests: pnpm --filter @expositions/schema test → 10 passed)
Task 2: Ruling: @cloudflare/vitest-pool-workers is deprecated and renamed @cloudflare/vitest-plugin (needs vitest 4, vite 7) — used the plugin's cloudflareTest(); bumped vitest to ^4.1 repo-wide — cost: none known.
Task 2: Ruling: tests call resetDb() in beforeEach (plugin storage isolation not relied on) — cost: none.
Task 2: Ruling: heartbeat/submit check lease status only; time-based expiry is expireLeases' job (run before every request) — the plan's hard-cap test heartbeats at 110 min on a lease whose expires_at was 15 min — cost: a direct library caller that skips expireLeases can revive a stale lease.
Task 2: Ruling: release accepts active or submitted leases (agent may abandon after closing its PR) — cost: none.
Task 2: complete (tests: pnpm --filter desk test leases → 8 passed)
Task 3: Ruling: a mismatched verify task is marked done (its lease merged); the replacement verify is a new task — cost: none.
Task 3: Ruling: onMerged on a withdrawn/frozen proof records the merge (lease completed) but does not advance — cost: none.
Task 3: Ruling: withdrawProof upserts the proof row (sync may withdraw a proof the desk never saw); submitted leases are left alone — cost: a PR on a withdrawn proof can still pass the gate and merge as content.
Task 3: complete (tests: pnpm --filter desk test → 14 passed)
Task 4: Ruling: POST /api/admin/events/merged takes the MergedEvent shape in camelCase (what Task 8 builds), not snake_case — cost: inconsistent with other bodies.
Task 4: Ruling: task JSON also carries `deps` (agents can see blockers) — cost: none.
Task 4: Ruling: CONTENT_BASE_URL placeholder points at github.com/OWNER/expositions tree until the repo exists — cost: must be set in Task 10.
Task 4: complete (tests: pnpm --filter desk test → 23 passed)
Task 5: Ruling: a proof is "available" only when both proofs/<id>.lean and statements/<id>.lean exist upstream — cost: none.
Task 5: Ruling: `only` scopes withdrawals too, not just ingests — cost: a targeted run skips pending withdrawals until the next hourly run.
Task 5: Ruling: evidence is de-duplicated (upstream repeats URLs and mixes prose with links) — cost: none.
Task 5: Ruling: clone is --depth 1 --filter=blob:none --no-checkout and files are read with `git show` (no sparse checkout); added --no-push and --repo flags for local runs — cost: none.
Task 5: complete (tests: pnpm --filter sync test → 5 passed; dry-run → 1 ingest, pr 30488)
Task 6: Ruling: fixture lean-toolchain = leanprover/lean4:v4.33.1 (formal-conjectures 9097e2f per upstream data/catalog.json).
Task 6: Ruling: besides Name.isInternal, generated helpers (matchers, aux recursors, noConfusion, eq_N/eq_def/proof_N/… suffixes) are followed through, not made nodes — `unfold double` generates Fix.double.eq_1, which would otherwise break expected-nodes.json — cost: a user lemma literally named e.g. `foo.inj` is hidden.
Task 6: Ruling: check.sh runs with type "proof", whose OPTS array is empty, so extract.sh passes no -D options — cost: none.
Task 6: Ruling: fixture adds `import Lean` (Dump.lean needs Lean.Elab; real proofs get it via Mathlib) — cost: none.
Task 6: complete for the fixture (tests: bash tools/extract/test.sh → extractor fixture: ok; two runs byte-identical). Step 5 (real proof via check.sh + Mathlib) NOT run: needs formal-conjectures checkout, Mathlib cache, python3, a Linux shell.
Task 7: Ruling: auto-merge uses secret MERGE_TOKEN (GitHub App / fine-grained token), not GITHUB_TOKEN — merges performed with GITHUB_TOKEN do not trigger other workflows, so on-merge.yml (Task 8) would never run; also enabling auto-merge needs contents: write, which the job's token lacks by design — cost: one more secret in Task 10.
Task 7: Ruling: gate fetches content only for a single added file and only parses the allowed path; files >1 MB count as unreadable — cost: none.
Task 7: Ruling: added tests `rejects a graph for another proof` and two parseLeaseId cases (13 total vs plan's 10) — cost: none.
Task 7: complete (tests: pnpm --filter checks test gate → 13 passed; audit grep → no output)
Task 8: Ruling: task type is inferred from the merged file's path (graph.json / verifications/*.graph.json / drafts) — cost: none, the gate already pinned the path.
Task 8: Ruling: bot commits are skipped both by `if: github.actor != 'expositions-bot'` and by commit-author check in the CLI — cost: none.
Task 8: complete (tests: pnpm --filter checks test → 17 passed; build → gate-cli.js, merged-cli.js)
Task 9: Ruling: CommonMark HTML blocks disabled (htmlFlow) so a leading <script> line can't swallow the math after it; inline raw HTML is dropped by remark-rehype, then sanitize — cost: none.
Task 9: Ruling: uncommitted drafts get mergedAt = Infinity (sort last); no Summary/Full toggle — summary shown above the full steps — cost: layout differs from canvas.
Task 9: complete (tests: pnpm --filter site test → 4 passed; fixture build → dist/proofs/demo/index.html). Visual check not done.
Post-plan: Ruling (user-approved): HARD_CAP_MS per type — extract/verify 240 min, draft 120 min; join.txt adds set-up-before-checkout — cost: a heartbeating-but-stuck extract agent blocks that proof up to 4 h.
Final review: fresh reviewer subagent (opus). 4 Critical, 9 Important, 12 Minor. Re-graded: all Critical and Important kept.
Final: fixed C1 JS front matter eval — schema `refuses JavaScript front matter` RED→GREEN; gate test added; merge job split from parsing job.
Final: fixed C2 permanent lease squatting — desk `public release only frees active leases`, `submitted leases end after a 7-day backstop`, api walk (public submit 404, admin submit) RED→GREEN; pr-closed.yml added.
Final: fixed C3 merge events not tied to the lease — desk `rejects a merge event from someone other than the lease holder`, `…for another PR or an unsubmitted lease`; checks `returns null when the merged file is not the lease's path`, `…more than one added file` RED→GREEN.
Final: fixed C4 double advancement — desk `a verify merge on a proof that is no longer verifying…`, `an extract merge on a proof past extraction…` RED→GREEN (done_by guard, stage guards, mismatches+1 in SQL).
Final: fixed I1 KaTeX/style defacement — site `caps KaTeX sizes…` (RED without maxSize confirmed), `drops images` RED→GREEN.
Final: fixed I2 gate SHA pinning — compare base...head, --match-head-commit, branches: [main]. Ruling: no unit test (GitHub API wiring); audit grep still clean — cost: regression only caught in Task 10 dry run.
Final: fixed I3 lost events — sync `re-sends every proof state…` RED→GREEN; merged-cli --scan hourly (no unit test; wiring).
Final: fixed I4 unpinned FC — tools/extract/test-pin.sh RED (exit 2) → GREEN (exit 3).
Final: fixed I5 private decls — fixture private lemma RED (missing node) → GREEN.
Final: fixed I6 actor filter — removed `if:` from on-merge.yml (workflow config, no test).
Final: fixed I7 mergedAt — site `uses the commit that added the file…` RED→GREEN; shallow-clone, sync push bypass and site rebuild recorded as Task 10 requirements in the plan.
Final: fixed I8 cancelled tasks — checks `rejects a lease whose task was cancelled`, desk `withdrawProof also releases submitted leases` RED→GREEN.
Final: fixed I9 bad upstream record — sync `skips malformed upstream records…` RED→GREEN.
Final: Ruling: admin release also requires the PR author to hold the lease (stricter than the review asked) — cost: none.
Final: Ruling: Graph does not record the formal-conjectures commit; the pin check in extract.sh enforces it instead — cost: a graph made outside extract.sh is not self-describing.
Final: minor (deferred): checkout's atomic INSERT does not re-check "user already holds this task" (same-user race takes two draft slots).
Final: minor (deferred): nodeSegment is not injective and passes "." / ".." through.
Final: minor (deferred): Graph allows dependency cycles (draft tasks stay blocked forever).
Final: minor (deferred): Graph not .strict(); hash is over raw JSON; gate does not check root === OMA.solution / extractorVersion.
Final: minor (deferred): merged graphSha regex accepts non-hex 1–64 chars.
Final: minor (deferred): admin ProofId accepts "." and "..".
Final: minor (deferred): gate comment escapes only backticks and <>; @mentions and links possible.
Final: minor (deferred): branch protection should pin expositions/gate to the Actions app (noted for Task 10).
Final: minor (deferred): Graph.ts edge ids can collide when node ids contain "->".
Final: minor (deferred): checkout response does not return the exact allowed path (join.txt now explains the escaping).
Final: minor (deferred): .claude/launch.json committed.
Final: minor (deferred): release UPDATE already gained a status guard during C2; no further action.
