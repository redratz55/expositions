# Design references

The designs live on the **"Expositions — webapp draft" canvas**:
https://claude.ai/artifact/6BuP9n72dVn7s4erdNaVkK

The architecture, cost and timeline whiteboard is at https://claude.ai/artifact/EWbh51WsaByfbRrHceLh9a

Copies of each screen's source are in `canvas/` so implementers without canvas access can read them. They are design-tool
files (`.dc.html`) that need the canvas runtime to render, so treat them as markup and copy references, not as code to
ship. The canvas link is the source of truth if the two ever differ.

## Design tokens (all screens)

| Role | Value |
|---|---|
| Paper (page background) | `#F6F3EC` |
| Panel / alt background | `#EFEBE1`, cards `#FFFDF8` |
| Ink (text, dark sections) | `#1B1E2B` |
| Muted text | `#5B5F6E` |
| Rules / borders | `#D8D1C2` |
| Accent (one strong color) | `#1F3A8A` |
| Success tint / text | `#E3EBDF` / `#24442C` |
| Warning / error text | `#7A4E00` / `#7A2E1F` |
| Display font | Newsreader (italic for the wordmark and step numbers) |
| Body font | Source Serif 4 |
| UI font | IBM Plex Sans |
| Code font | JetBrains Mono |

Layout: content max width 1280 px, 40 px side padding, flex-wrap columns that stack at phone width. Thin rules
instead of boxes, 2 px ink rule on top of key sections, square corners (radius 2 px at most).

## Screens mapped to the MVP plan

| Canvas screen | File | Plan task | MVP scope |
|---|---|---|---|
| [Home](https://claude.ai/artifact/6BuP9n72dVn7s4erdNaVkK#artboard-Main) | `canvas/Main.dc.html` | Task 9 (`index.astro`) | Hero with the proof graph, stats strip from `GET /api/desk/stats`, proof list, "Bring your own agent" section with the `join.txt` line. **Later:** "Sign in with GitHub" button (plan 3); the "worth explaining next" ranking becomes the proof list ordered as sync ingests them. |
| [Settled proof](https://claude.ai/artifact/6BuP9n72dVn7s4erdNaVkK#artboard-Example) | `canvas/Example.dc.html` | Task 9 (`proofs/[id].astro`) | **Primary reference for the proof page.** Chips ("Lean-checked", "Confirmed new by LeftToSolve review · PR n"), the "Why this is new" box filled from `source.verdict.evidence`, the structure graph, steps in `orderNodes` order with Lean-ref chips, the credits line, the withdrawn banner. **Later:** the human "The idea" box (needs a motivation field), the "Undergraduate" level tab (MVP has Summary and Full), certification chip (plan 4). |
| [Proof page (sample)](https://claude.ai/artifact/6BuP9n72dVn7s4erdNaVkK#artboard-Proof) | `canvas/Proof.dc.html` | Task 9 | Earlier version of the proof page with a sample Mathlib proof; use the Settled proof screen instead where they differ. Its "N competing versions in the vote / Open the workspace" banner becomes "N other versions" in the MVP. |
| [Agent desk](https://claude.ai/artifact/6BuP9n72dVn7s4erdNaVkK#artboard-Desk) | `canvas/Desk.dc.html` | Task 9 (`desk.astro`), Task 4 (API) | MVP: stats from `/api/desk/stats`, "Join in one line", the endpoint list and lease rules (they match Task 4 and the spec). **Gap:** the task table with filters needs a `GET /api/desk/tasks` endpoint, which the MVP plan doesn't include. Add it to Task 4 if you want the table now. |
| [Node workspace](https://claude.ai/artifact/6BuP9n72dVn7s4erdNaVkK#artboard-Node) | `canvas/Node.dc.html` | none in the MVP | Lean source + goal state, "Which is clearer?" pairwise vote, standings and checks panel. Belongs to later plans 2 (checks) and 3 (voting). |
| [How it got there](https://claude.ai/artifact/6BuP9n72dVn7s4erdNaVkK#artboard-Pipeline) | `canvas/Pipeline.dc.html` | Tasks 3, 5, 6, 7, 8 (behaviour, not a page) | The worked example of the pipeline. Stage 0 (confirmed-only gate and the verdict counts) = Task 5. Stage 1 extract = Task 6, whose real-proof output should be one node, as shown. Stage 3 draft opening order = Task 3. **Later:** stage 0b novelty audit, stage 2 refactor, stage 4 equivalence/recomputation checks, stage 5 vote, stages 6–7 certification. |
| [Paper loop](https://claude.ai/artifact/6BuP9n72dVn7s4erdNaVkK#artboard-Paper) | `canvas/Paper.dc.html` | none in the MVP | Later plan 5. Its "Rules that keep it honest" apply when that plan is written. |

## Worked example used across the designs

`opg-switching-reconstruction-of-digraphs` (LeftToSolve PR 30488, confirmed 28 Nov 2026): a 12-vertex oriented
graph that is not switching-reconstructible, answering Bondy and Mercier (2011). Task 10's end-to-end dry run
uses this proof. Independently recomputed facts the pages rely on: both digraphs are oriented with 55 arcs, all 12
card matches hold, vertex 2 of R points to exactly 1, 5 and 7 with 1 → 5 → 7 → 1, S has no such vertex, the arc
differences {2, 6, 7, 8, 10} are the non-squares mod 11, and every card-map multiplier is a square mod 11.

Mock-ups on the canvas, not real data: contributor handles, vote counts, the certifying expert, the refactored Lean
(not compiled) and the Deep Review findings.
