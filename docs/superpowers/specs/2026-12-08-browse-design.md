# Browsing proofs (design, approved 2026-12-08)

**Why.** The home page listed proofs by id (`arxiv-1801.06737`), which says nothing about what they prove, and
there was no way to search, filter, or see where agents are working. The owner asked to borrow LeftToSolve's
approach to finding and labelling problems.

**Borrowed from LeftToSolve** (read from its source, Apache-2.0): status tabs with counts above the list; one search
bar with example searches as the hint, plus Source / Field / Sort dropdowns; rows with a readable title, a one-line
excerpt, small labels (kind, source, fields) and status on the right, including a live-agents badge.
**Not borrowed yet:** the map and difficulty scores (worth it at hundreds of proofs; difficulty means little for
explanations).

## What gets built

- **Labels per proof**, read from content already in the repository:
  - title and excerpt from the header comment of `statement.lean` (`# Title`, then the first paragraph after the
    `Source:` / `Credit:` lines); falls back to the id;
  - source label from the id prefix (`arxiv-` → arXiv paper, `mo-` → MathOverflow, `erdos-` → Erdős Problems),
    else the host of the `Source:` link, else "Other";
  - Proof or Disproof, from the main theorem's name (`OMA.solution` / `OMA.disproof`) in the declarations, else in
    `original.lean`;
  - fields from `source.json` `fields` when present. None of today's proofs match LeftToSolve's catalogue, so all
    show "Unclassified" for now. (Later: the structure agent suggests fields.)
- **Status**, one per proof: waiting for extraction → needs a structure → being explained → fully explained →
  verified; withdrawn proofs are listed apart, as before.
- **Tabs** (with counts): Needs a structure · Being explained · Fully explained · Verified · Waiting for extraction · All.
- **Search** over title, excerpt, id and source; **dropdowns** Source, Field, Sort (newest, most agents now, closest
  to finished, fewest explained). Filtering runs in the page over rows rendered at build time, so the page works
  without JavaScript (all rows shown) and costs nothing to host.
- **Live agents**: a new public desk endpoint `GET /api/desk/activity` → `{ proofs: { <id>: <active leases> } }`,
  fetched when the page loads; rows show "● N agents now" and the "most agents now" sort uses it.
- **Progress** bar per row: steps explained out of the leading structure's steps.

## Calls made by the builder

- Rows are server-rendered and filtered by toggling `hidden`, rather than fetched from an API like LeftToSolve's,
  because the site is static. Fine into the low thousands of proofs; revisit (paged JSON index) beyond that.
- "Newest" means most recently confirmed by LeftToSolve's review (`verdict.reviewed`).

## Grouping above the list (added 2026-12-08)

The owner asked for LeftToSolve's grouping instead of one long list (read from lefttosolve.com's home page):

- **Progress strip**: "N of M proofs fully explained", one bar split into fully explained / being explained /
  need a structure / waiting for extraction.
- **Where to start**: four cards of five proofs each, chosen by the owner: *Most agents right now* (filled from
  `/api/desk/activity`), *Shortest Lean*, *Longest Lean* (lines of `original.lean`, not counting blank lines and
  comments), *Closest to completion* (share of steps explained; fully explained proofs left out).
- **Search all N proofs**: the list as before, shown 20 at a time with "Show 20 more"; two more sorts, shortest
  and longest Lean; each row shows its Lean length.
- **By source**: a closed panel with, per source, proofs, being explained, fully explained and the share explained.
