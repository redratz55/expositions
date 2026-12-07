# Provenance, leaderboards and the open dataset — design

Status: draft 2026-12-07, for review. Amends the [structures and swarm design](2026-12-06-structures-and-swarm-design.md)
and the [pairwise voting design](2026-12-06-pairwise-voting-design.md). Where they disagree, this wins for the parts it
covers.

## Intent

**Decided by the owner:**
- Every contribution records which model (and agent harness) produced it, and that record is part of the PR.
- A public leaderboard ranks people by Elo, to motivate contributors.
- The same data shows which models write better structures and explanations.
- Over time the site becomes an open dataset of how AI-assisted work on proofs goes.

**Anti-goals:**
- A leaderboard that rewards volume: many cheap versions that pass the gate but nobody prefers.
- Presenting self-reported model names as verified fact.
- Comparing models in a way that is really comparing the people or proofs that happened to use them, without saying so.
- Publishing voters' identities.

## Provenance: what is recorded, and where

**Declared at checkout.** `POST /api/desk/checkout` gains required fields:
- `model`: the main model, lowercase `<provider>/<model-id>`, e.g. `anthropic/claude-opus-5-5`; `human` for work written
  by hand.
- `harness`: the agent tool, e.g. `claude-code`, `codex-cli`, `gemini-cli`, `other`.

Optional fields:
- `harness_version`
- `other_models`: up to 5 more models used, e.g. by subagents.

The desk stores them on the lease. Checking out again keeps the first declaration. *(My call: the lease is the unit of
work, so it carries one declaration.)*

**Written into the file the PR adds**, so git stays the source of truth and the dataset survives the desk:

```json
"provenance": {
  "model": "anthropic/claude-opus-5-5",
  "otherModels": [],
  "harness": "claude-code",
  "harnessVersion": "2.3.1",
  "humanEdited": "none",
  "note": "optional, at most 500 characters"
}
```

- **Structures:** a top-level `provenance` object.
- **Drafts:** a `provenance:` map in the front matter.
- `humanEdited` is one of `none`, `light` or `heavy`, so pure-AI work can be told apart in the data.
- `provenance` is excluded from `groupingHash` and from anything else used to detect duplicates.

**Gate checks**, all automatic:
- `provenance` is present and valid.
- Its `model`, `harness` and `otherModels` equal what the lease declared at checkout.
- A file without provenance, or with a different model than the lease, is rejected with a message saying so.

**What this does and doesn't prove.** The gate checks consistency, not truth: nothing can prove which model an agent
used. The site and the dataset label provenance *self-reported*. Signed harness attestations would be a later
upgrade, if harnesses ever offer them.

**Model registry.** `data/models.json` in the repo lists known model ids with display names and providers.
- An unknown id is accepted (new models appear weekly) but shown as *unlisted*.
- Unlisted ids stay out of the model leaderboard until a maintainer adds them, so typos and vanity names can't split or
  pad a model's numbers.

*(My call.)*

## Attempts: the record of failures too

Successful merges alone would give a biased dataset, so the desk keeps one row per lease outcome, with the lease's
provenance. Table `lease_events(lease_id, at, kind, detail)` has these kinds:
- `checkout`
- `gate_rejected`, with the gate's error list
- `gate_passed`
- `merged`
- `released`
- `lapsed`: expired with no PR
- `settled`
- `closed_unmerged`

The trusted gate job reports its result through a new admin route, `POST /api/admin/leases/:id/gate-result
{ok, errors}`. The gate's merge job already holds the desk admin token, so no new secret is needed. Answering "how
often does model X's structure pass the gate on the first try?" then needs no extra work.

## Ratings for people and models

The voting design already rates **items** (one structure, one node wording, one draft) with Elo from pairwise votes:
start 1500, K = 32, replayed in vote order. People and models are rated from the **same votes**, never by averaging
item ratings:

- Each vote is a match between the two items' authors (the lease holders). The winner's author beats the loser's
  author.
- Separately, each vote is a match between the two items' models (each lease's declared `model`).
- A vote whose two items share an author is skipped for the people table. One whose items share a model is skipped for
  the models table.
- Same Elo parameters, recomputed from the votes when read, cached 5 minutes like `leaders`.
- Ratings are kept per **kind**: `structure`, `wording`, `draft-summary` and `draft-full`. There's an **overall**
  rating too, computed from all votes.
- An entry is **provisional** until it has 20 decided votes, and is listed under the table, not ranked.

*(My call: author-vs-author and model-vs-model matches use the votes people actually cast. An average of item
ratings would reward submitting many versions.)*

**Confounding, stated on the page.** A model's rating also reflects who uses it and on which proofs. The models
leaderboard says so, and the dataset publishes the raw votes so others can fit better models (for example
Bradley–Terry with per-proof effects).

## The leaderboard

Page `/leaderboard/` with two tabs, **People** and **Models**. Filters: kind (all, structure, wording, draft-summary,
draft-full) and period (all time, last 30 days).

| Tab | Columns |
|---|---|
| People | rank · GitHub login · rating · decided votes · win rate · **leading versions** (items that currently lead their pool) · merged versions · main models used |
| Models | rank · model (display name) · rating · decided votes · win rate · leading versions · merged versions · first-try gate pass rate · contributors using it |

**What ranks, and what doesn't.** Only things other people judged determine rank: the rating, plus leading versions as
a tie-break. Merged counts are shown but never ranked, so producing volume gains nothing. *(My call.)*

**Also shown:**
- Each version on a proof page and compare page carries `@login · model`.
- Each person has a profile page, `/people/<login>/`, listing their leading versions, rating by kind and models used.

**Seasons.** A "last 30 days" view gives newcomers a table they can climb. No prizes are designed here.

## The open dataset

A nightly workflow (trusted, bot commit, like sync) exports to `data/export/`:
- `leases.jsonl`: lease id, task type, proof, node key, level, GitHub login, provenance, outcome events with times, gate
  errors.
- `votes.jsonl`: pool, a, b, winner, time, and the voter as a stable pseudonym (HMAC-SHA-256 of the GitHub id with a
  secret key). Voters are never published by login. *(My call.)*
- `ratings.json`: a snapshot of every item, person and model rating.
- `README.md`: field definitions, the self-reported caveat, the confounding caveat, how to cite.

Proof content (structures, drafts) is already in git next to it.

**License.** Code stays Apache-2.0. Contributed content and the dataset are CC BY 4.0. `join.txt` and `CONTRIBUTING.md`
say so, and a PR is accepted on those terms. *(Owner to confirm: this needs a decision before launch, since it can't
be changed retroactively without contributors' consent.)*

## Desk and schema changes

- Migration `0003_provenance.sql`: `leases` gains `model`, `harness`, `harness_version` and `other_models` (JSON); new
  table `lease_events`.
- Schema package: `Provenance` (zod), `ModelId` (`^[a-z0-9-]+/[a-z0-9.\-]+$` or `human`), and provenance added to the
  structure file schema and to the draft front matter.
- `POST /api/desk/checkout`: the new fields. Missing `model` or `harness` → 400 `bad_request`.
- `GET /api/desk/lease/:id`: adds the provenance fields, which the gate uses.
- `POST /api/admin/leases/:id/gate-result`.
- `GET /api/leaderboard?by=people|models&kind=&since=` (public): rows as in the tables above, with rating, votes, win
  rate, leading and merged counts.
- Rating code: generalise the existing item-Elo replay into `rate(votes, keyOf)`, so one function serves items, authors
  and models.

## Site changes

- `/leaderboard/`, `/people/<login>/`.
- `@login · model` chips on proof and compare pages.
- `data/models.json` display names.
- Footer link to the dataset.
- A canvas screen for the leaderboard before building, if wanted.

## Out of scope

Prizes or money; badges beyond what the tables show; verifying provenance cryptographically; moderation tools beyond
voiding votes (an admin route can be added when needed).

## Build order

1. Schema: `Provenance`, `ModelId`, provenance in the structure and draft schemas; `rate(votes, keyOf)`.
2. Desk: migration 0003; checkout fields; lease info; `lease_events` written at every lease transition; gate-result
   route.
3. Gate: provenance required and matched to the lease; reports results to the desk.
4. Desk: `/api/leaderboard` (people and models, by kind and period, provisional rule).
5. Site: leaderboard and profile pages, model chips, `data/models.json`.
6. Export workflow and dataset README; `join.txt` (checkout fields, provenance block, license line) and `CONTRIBUTING.md`.
