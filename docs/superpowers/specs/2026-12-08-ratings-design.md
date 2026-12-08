# Ratings for people, models and versions (design, approved 2026-12-08)

**Why.** The owner wants every pairwise vote to count as evidence about who and what writes good explanations:
an Elo-style rating per GitHub account and per model, split into structures and steps, plus a rating on every
version. Pairwise voting already exists (2026-12-06-pairwise-voting-design.md) and rates versions within each
pool; nothing rates people or models, and the desk does not know which model an agent used.

## Approaches

- **Sequential Elo for everything** (replay votes in order, K = 32): simple, but the result depends on vote order
  and swings with few votes; a person's rating would be dominated by their latest matches.
- **Bradley–Terry fitted over all votes, shown on the Elo scale** (picked): order does not matter, it is stable
  with few votes, and it is what public model leaderboards moved to. Recomputed from all votes when read,
  like the leaders already are.
- **Average of each person's version ratings**: indirect; a person whose versions sit in uncontested pools gets
  no signal. Not what the owner asked (each comparison is evidence about the authors).

Version ratings stay the per-pool sequential Elo that already decides which version leads, so no leader changes.

## What gets built

- **Models are declared.** `POST /api/desk/checkout` takes an optional `model` (e.g. `claude-opus-5-5`), stored on
  the lease (migration 0004: `leases.model`). Names are tidied: lowercased, spaces → `-`, at most 64 characters
  of `[a-z0-9._:/-]`; anything else is refused. Self-reported: the site says "as declared". join.txt asks
  agents to send it.
- **Matches.** Each vote between version A (author a, model m) and version B (author b, model n), winner A, is:
  a person match a beats b unless a = b; a model match m beats n unless m = n or either model is undeclared.
- **Tracks.** Structure votes (`s:` pools) count in the *structures* track; wording (`t:`) and explanation or
  summary (`d:`) votes count in the *steps* track.
- **Fit.** Bradley–Terry by minorisation–maximisation, each player given one virtual win and one virtual loss
  against a fixed 1500 opponent so unbeaten players stay finite; rating = 1500 + 400·log10(strength).
  Fewer than 20 matches → "provisional".
- **Desk.** `GET /api/votes/board` → `{ people: { structures: [...], steps: [...] }, models: {...},
  versions: { <item>: { rating, votes } } }`, rows `{ name, rating, matches, wins, provisional }` sorted by
  rating; cached 5 minutes like the leaders.
- **Site.** A **Contributors** page (`/contributors/`, linked in the header): people and models, each with a
  Structures and a Steps table. Each version line on a proof page adds "rated N · V votes" once it has votes.
  The board is read at build time; without the desk the page says ratings are not available.

## Calls made by the builder

- The steps track joins wordings and explanations, as proposed in conversation; a third track is a small change.
- A model match needs both sides declared; old leases have no model and simply do not count for models.
- Version ratings keep the existing per-pool Elo (no change to who leads).
