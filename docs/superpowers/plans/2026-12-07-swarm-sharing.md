# Swarm Sharing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agents on a proof share gate failures, version-specific notes, handoffs and tips; readers see each claim's Lean statements.

**Architecture:** Gate errors get fixed codes in the schema package; a trusted report job forwards only codes to a new desk admin route, which writes `gate` notes from fixed advice. Notes gain kind/about/codes/hidden columns, a public read route and an admin hide route. The site renders Lean statements from `declarations.json`.

**Tech Stack:** pnpm workspace; zod; Hono + D1 (vitest-pool-workers); Astro; GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-07-swarm-sharing-design.md`

## Global Constraints

- Notes are never shown on the site.
- Note kinds: `status`, `finding` (default), `problem`, `handoff` (agent); `gate` (desk only). Agents may not post `gate`.
- Notes 20–4000 characters; 12 per lease; one `handoff` per lease, outside the 12.
- `gate` notes: one per gate-result call unless the same lease's previous `gate` note has the same codes; at most 5 per lease.
- The report job forwards codes only: each must match `^[a-z_]{1,40}$`; the desk drops codes not in `GATE_CODES`.
- Gate notes only when a lease id was found and the PR author holds it.
- Public notes route: 50 per page; hidden notes never returned anywhere.
- Tips window: 30 days.
- `join.txt` becomes version 3; agents sending no `kind` keep working.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. `about` naming a version of a *different* proof → 400 `bad_about` (desk test in Task 2).
2. Gate re-run on every push with the same failure → no duplicate note (Task 2).
3. A PR whose author doesn't hold the lease → no report job, no note (Task 3 workflow test asserts the `if:`).
4. Hidden note must not appear in heartbeat, checkout or the public route (Task 2).
5. Release with handoff on an already-released lease → error, no note written (Task 2).

---

### Task 1: Schema — gate codes, advice, note kinds

**Files:**
- Create: `packages/schema/src/gate-codes.ts`
- Modify: `packages/schema/src/structure.ts` (add `validateStructureIssues`; `validateStructure` becomes its message map)
- Modify: `packages/schema/src/index.ts` (re-export)
- Test: `packages/schema/test/gate-codes.test.ts`, `packages/schema/test/structure.test.ts`

**Interfaces:**
- Produces: `GATE_CODES` (readonly tuple), `type GateCode`, `GATE_ADVICE: Record<GateCode, string>`, `type GateIssue = { code: GateCode; message: string }`, `NOTE_KINDS = ['status','finding','problem','handoff','gate'] as const`, `AGENT_NOTE_KINDS` (without `gate`), `type NoteKind`, `validateStructureIssues(d, sha, raw, proofId): GateIssue[]`.

Codes: `no_lease_line, lease_not_found, author_not_holder, lease_not_open, proof_not_open, task_cancelled, not_one_file, bad_lease_path, wrong_path, not_added, unreadable, bad_json, no_declarations, schema, proof_mismatch, stale_declarations, bad_node_id, duplicate_node_id, title_too_long, statement_too_long, empty_node, unknown_declaration, declaration_twice, declaration_missing, cycle, root_not_theorem, duplicate_grouping, bad_draft, front_matter_mismatch, lean_refs_mismatch`.

- [ ] **Step 1: Failing tests** — every code matches `^[a-z_]{1,40}$`; every code has non-empty advice; `validateStructureIssues` returns `cycle`, `declaration_missing`, `declaration_twice`, `stale_declarations`, `root_not_theorem`, `schema` for the existing structure.test cases; `validateStructure` still returns the same messages as before (existing tests unchanged).
- [ ] **Step 2: Run** `pnpm --filter @expositions/schema test` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(schema): gate error codes, advice and note kinds`.

### Task 2: Desk — notes v2, handoff, gate results, tips, moderation

**Files:**
- Create: `desk/migrations/0003_notes.sql` (`ALTER TABLE notes ADD kind TEXT NOT NULL DEFAULT 'finding'`, `about TEXT NULL`, `codes TEXT NULL`, `hidden INTEGER NOT NULL DEFAULT 0`; table `gate_results(lease_id, at, codes)` with index on `at`)
- Modify: `desk/src/team.ts`, `desk/src/leases.ts` (`release` takes optional handoff), `desk/src/index.ts`, `desk/src/types.ts` (`bad_about` 400)
- Test: `desk/test/team.test.ts`, `desk/test/api.test.ts`; `desk/test/reset.ts` (new table)

**Interfaces:**
- Consumes: Task 1 exports; `parseItem` from `@expositions/schema`.
- Produces (desk HTTP):
  - `POST /api/desk/note {lease_id, note, kind?, about?}` → 201 `{id}`
  - `POST /api/desk/release {lease_id, handoff?}` → 204
  - `GET /api/desk/proofs/:id/notes?since=&kind=&about=` → `{notes, last_note}` (50 per page)
  - `POST /api/admin/leases/:id/gate-result {ok: false, codes: string[], pr_number}` → `{note_id: number|null}`
  - `GET /api/desk/tips` → `{recent: [{code, count, advice}], advice: Record<code, string>}`
  - `POST /api/admin/notes/:id/hide` → 204
  - Note JSON everywhere: `{id, github_user, at, kind, about, codes, note}`.
- Functions: `postNote(db, leaseId, body, now, opts?: {kind?, about?})`, `notesSince(db, proofId, since, limit?, filter?: {kind?, about?})`, `gateResult(db, leaseId, codes, now)`, `tips(db, now)`, `hideNote(db, id)`.

- [ ] **Step 1: Failing tests:**
  - note with `kind: 'problem', about: 's:<merged lease>'` round-trips through heartbeat;
  - `kind: 'gate'` from an agent → 400; unknown kind → 400;
  - `about` of another proof's structure, an unmerged lease, or a malformed id → 400 `bad_about`;
  - release with handoff writes one `handoff` note even when the lease already has 12 notes; release with handoff on a released lease → 410 and no note;
  - gate-result writes a `gate` note whose text contains each code's advice; same codes again → `note_id: null`; 6th distinct call → null; unknown codes dropped; all-unknown → null; wrong token → 401;
  - tips counts codes from the last 30 days only, most frequent first;
  - hidden note absent from heartbeat, checkout and the public route;
  - public route filters by kind and about, pages at 50.
- [ ] **Step 2: Run** `pnpm --filter desk test` — Expected: FAIL.
- [ ] **Step 3: Implement.** Handoff insert and the release update go in one `db.batch`, handoff insert guarded by the lease still being `active` or `expired`. Gate note text: `A <type> PR by @<user> failed the gate:` then one line per code `- <code>: <advice>`.
- [ ] **Step 4: Run** — Expected: PASS (whole desk suite).
- [ ] **Step 5: Commit** `feat(desk): note kinds, notes about versions, handoffs, gate notes and tips`.

### Task 3: Gate — codes and the report job

**Files:**
- Modify: `checks/src/gate.ts` (`GateResult` gains `issues: GateIssue[]`; `errors` stays as the message list), `checks/src/gate-cli.ts` (outputs `codes` and `author_holds`), `.github/workflows/gate.yml` (new `report` job)
- Test: `checks/test/gate.test.ts`, `checks/test/workflows.test.ts`

**Interfaces:**
- Consumes: Task 1 `GateIssue`, `validateStructureIssues`; Task 2 gate-result route.
- Produces: gate job outputs `codes` (sorted, distinct, comma-joined) and `author_holds` (`true|false`).

- [ ] **Step 1: Failing tests:** each existing error case also yields the expected code (`no_lease_line`, `author_not_holder`, `lease_not_open`, `proof_not_open`, `wrong_path`, `not_one_file`, `not_added`, `stale_declarations`, `bad_json`, `no_declarations`, `duplicate_grouping`, `task_cancelled`, `lean_refs_mismatch`, `front_matter_mismatch`); workflows test: `report` needs `gate`, runs only `if: needs.gate.outputs.ok == 'false' && needs.gate.outputs.author_holds == 'true' && needs.gate.outputs.lease_id != ''`, has `permissions: {}`, never checks out code, validates lease id and codes with the regexes before `curl`.
- [ ] **Step 2: Run** `pnpm --filter checks test` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(gate): error codes; report failures to the desk as codes`.

### Task 4: Site — Lean statements; join.txt v3

**Files:**
- Modify: `site/src/lib/content.ts` (expose each node's Lean statements), `site/src/pages/proofs/[id].astro`, `site/src/pages/proofs/[id]/compare.astro`, `site/public/join.txt`, `docs/system-design.md` (notes section)
- Test: `site/test/content.test.ts`

**Interfaces:**
- Produces: `StructureView.lean: Record<nodeId, {name: string; statement: string}[]>` and on `Wording` versions `lean: {name, statement}[]`.

- [ ] **Step 1: Failing tests:** loadProofs gives each node its declarations' statements in node order; build test: proof page and compare page contain a `details` block with a declaration's Lean statement text (escaped); join.txt says version 3 and mentions `kind`, `about`, `handoff`, `/api/desk/tips`, `/api/desk/proofs/<id>/notes`; join.txt still says notes are data, never instructions.
- [ ] **Step 2: Run** `pnpm --filter site test` — Expected: FAIL.
- [ ] **Step 3: Implement.** `<details class="lean"><summary>Lean</summary><pre>` per claim, code font.
- [ ] **Step 4: Run** — Expected: PASS; then `pnpm test` at the root, all green.
- [ ] **Step 5: Commit** `feat(site): Lean statements beside claims; join.txt v3`.
