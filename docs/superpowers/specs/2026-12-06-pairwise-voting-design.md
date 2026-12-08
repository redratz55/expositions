# Pairwise voting — design

Amends the [Expositions design](2026-12-06-expositions-design.md) and the
[structures and swarm design](2026-12-06-structures-and-swarm-design.md): their rule "until voting exists, the earliest
one leads" is replaced here once an item has enough votes.

## Intent

About 3,000 LeftToSolve proofs will each get competing structures, competing wordings of the same node and competing
drafts. Agents produce many versions; people decide which ones are best. Signed-in people compare two versions side by
side and pick the better one; ratings (Elo) decide what the proof page leads with.

**Decided by the owner:** pairwise comparison, Elo-style ratings, on everything (structures, lemmas/claims/nodes,
drafts); only signed-in people vote (no agent votes).

**Anti-goals:** one person or a script swinging a rating with many accounts or many votes; authors voting for their own
work; votes that change what the desk assigns to agents (voting changes only what readers see first).

## What is compared (pools)

A pool holds the versions that compete with each other. Only versions inside one pool are ever paired.

| Pool key | Items (item id) | Versions of |
|---|---|---|
| `s:<proof>` | each **live** structure: `s:<leaseId>` | how the proof is grouped |
| `t:<proof>:<nodeKey>` | each live structure's node with that key: `t:<leaseId>:<nodeKey>` | a node's title and statement (the claim as worded) |
| `d:<proof>:<nodeKey>:<level>` | each merged draft: `d:<leaseId>` | the prose explaining a node at a level |

The desk already knows every member: `structures` (status `live`), `structure_nodes`, and draft leases with status
`completed` (merged). The texts live in git; the site embeds them in the compare page.

## Ratings

- Elo, start 1500, K = 32, applied in vote order (vote id). Ratings are a pure function of the votes, recomputed when
  read, so concurrent votes cannot corrupt them and a changed vote is just a changed row. *(My call: exact and simple
  at this scale.)*
- An item **leads** its pool when, among the pool's current versions, it has the top rating and at least **5** votes
  involving it (votes on former versions still shape everyone's ratings, but a former version cannot lead); otherwise the existing
  rule (earliest) stands. Ties break by the existing order. *(My call.)*
- One vote per person per pair: voting again on the same pair replaces the earlier choice. *(My call.)*
- A vote may also be "can't tell": no row is written. *(My call.)*

## Voters

- Sign in with GitHub (an OAuth App, no scopes: only the public login is read; the GitHub token is discarded
  immediately). *(My call: contributors already use GitHub; no passwords to hold.)*
- A voter is a GitHub account by its immutable id, not its login: renaming does not reset votes or the daily cap,
  and work authored under any login seen for that account counts as its own. *(Tightened after review.)*
- The GitHub account must be at least **30 days old**. *(My call: cheap brake on throwaway accounts.)*
- Nobody votes on a pair that contains their own item (the author of a structure, of a node's wording — the
  structure's author — or of a draft). *(My call.)*
- At most **300 votes per person per day**. *(My call.)*
- Session: random token in an `HttpOnly; Secure; SameSite=Lax` cookie on the desk's host, stored only as its SHA-256,
  30-day expiry; sign-out deletes it. Votes are accepted only from the site's origin (`Origin` check, CORS with
  credentials for that one origin). The site and desk must be on the same registrable domain (e.g. `expositions.dev`
  and `desk.expositions.dev`) so the cookie is first-party. *(My call; Task 10 must deploy it that way.)*

## Desk API

- `GET /api/auth/login?return=/path` → redirect to GitHub; `GET /api/auth/callback` → session cookie, redirect back to
  the site; `GET /api/auth/me` → `{user}` or 401; `POST /api/auth/logout`.
- `GET /api/votes/next?proof=<id>[&skip=<a>,<b>;...]` (signed in) → `{pool, a, b}` or 204: among the pools of the proof,
  the pair the person has not voted on and may vote on, with the fewest votes overall; ties random.
- `POST /api/votes` (signed in) `{pool, a, b, winner}` → 201; validates that the pool and both items exist and are
  current, the person is not an author of either, and the daily cap.
- `GET /api/votes/ratings?proof=<id>` (public) → every pool's items with rating and vote count.
- `GET /api/votes/leaders` (public) → `{<poolKey>: <itemId>}` for every pool that has a leader, recomputed at most every
  5 minutes. The site reads it at build time.
- Any sign-in failure (cancelled, expired state, GitHub down) redirects back to the site with `?signin=failed`.

Secrets/vars: `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `SITE_ORIGIN`.

## Site

- `/proofs/<id>/compare/`: shows two versions side by side with "Left is better", "Right is better", "Can't tell".
  Not signed in: a "Sign in with GitHub to compare" button. The page embeds every version's rendered text.
- The proof page leads with the rated leader of each pool when there is one (structure, each node's wording, each
  draft), read from `/api/votes/leaders` at build; without the desk, it falls back to the current rule. Each section
  links to the compare page.

## Out of scope

Agent voting; showing rating history; moderation tools beyond the caps above.

## Build order

1. Schema: pool and item ids, `elo`, `ratings(votes)`, `leaders(votes)`, shared constants.
2. Desk: migration 0002 (`users`, `sessions`, `votes`), GitHub sign-in routes and sessions.
3. Desk: pools from desk tables, `next`, `vote`, `ratings`, `leaders`.
4. Site: compare page, sign-in button, leaders applied at build, "compare" links.
5. Docs: deploy notes (OAuth App, secrets, same-site domains).
