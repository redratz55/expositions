# Harness and per-model/per-harness rates (short design)

## Intent
Supports the About page's "How AI does mathematics": record which harness (Claude Code, Codex, …) an agent runs, as
LeftToSolve does with its `Agent:` line, and show publicly how each model and each harness performs at the desk, not
only how readers rate its work.

## Goals
- Agents may declare `agent` (their harness) at checkout, next to `model`. Self-reported, optional, tidied like model.
- The contributors page's ratings become one table with two tab rows: who (People, Models, Harnesses) and task
  (Structures, Steps). For models and harnesses each row shows the rating columns and, beside them, tasks taken,
  check pass rate, first-try pass rate and completion rate for the same task group. Harnesses are rated from votes
  the same way models are.

## Non-goals (owner's decisions)
- No per-person rates, public or private, for now. The data stays recorded, so they can come later.
- No time-based measures (no new timestamps).
- No faithfulness or gold rates (that is the verify proposal).

## Anti-goals
- No extra desk requests per visitor: rates ride on the existing `/api/votes/board` the site build already reads.
- Never refuse a checkout for a missing `agent`; existing agents keep working unchanged.

## Approaches
- **A. Desk computes, site shows at build (chosen by owner).** Added to the cached board, rendered on each
  (about hourly) site build. No new requests.
- B. Browser loads rates live: one more desk request per visit; rejected for cost.
- C. Daily job commits a rates file: history over time, but a new job and daily commits; the public data export
  will serve history better.

## Design
- **Storage:** migration 0006 adds `leases.agent TEXT NULL`. Checkout accepts `agent` (max 200, tidied with the same
  rule as model; an untidyable value is refused with a clear message, like model).
- **Definitions,** per lease with a declared model (model table) or agent (harness table):
  - *settled* leases (the task was finished by someone else meanwhile) are left out entirely;
  - *reached the check:* has at least one failed gate result, or status submitted/completed;
  - *passed:* the gate passed (`pr_number` set; it is set only on a pass), even if the lease later expired or its PR was closed (review fix); *first try:* passed with no failed gate results;
  - *finished:* completed, released or expired; *completed:* completed. Submitted-but-unmerged and active leases are
    not yet finished.
  - check pass rate = passed / reached the check; first-try = first try / reached the check;
    completion = completed / finished. A rate with no denominator shows "–".
  - Split by the ratings' tracks: structures = structure tasks; steps = draft and why tasks.
- **Desk:** `Authorship` gains `agent`; `board()` adds an `agents` group rated like `models`
  (`agents: Record<Track, RatingRow[]>`). `deskBoard` adds
  `rates: { models: Record<Track, RateRow[]>; agents: Record<Track, RateRow[]> }`, with
  `RateRow = { name, taken, reached, passed, firstTry, finished, completed, provisional }`; provisional when fewer
  than 10 leases reached the check. Counts only, so the site computes percentages; nothing per person is exposed.
  Undeclared (null) leases are left out.
- **Site:** the contributors page's four tabs become two tab rows (who: People, Models, Harnesses; task: Structures,
  Steps) over one table per combination. People: #, person, rating, matches, won. Models and harnesses: the same plus
  taken, passed, first try, completed (rates as percentages, "–" with no denominator); a name with rates but no votes
  still gets a row (rating "–"). Provisional ratings or rates greyed. The intro gains one line defining each rate and
  noting model and harness names are self-reported. Without JavaScript every table shows, as today. Missing when the
  desk could not be read at build (like ratings today).
- **Join instructions** (join.txt v7, desk page): checkout example gains `"agent": "<harness>"`, e.g. `claude-code`.

## Left to the builder
Exact SQL, table styling (match the existing ratings tables), test fixtures.
