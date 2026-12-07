-- Pairwise voting (docs/superpowers/specs/2026-12-06-pairwise-voting-design.md).
CREATE TABLE users (
  github_user TEXT PRIMARY KEY,
  github_id INTEGER NOT NULL,
  first_seen INTEGER NOT NULL
);
-- Only a SHA-256 of the session token is stored.
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  github_user TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(github_user);
-- One row per person per pair (a < b); voting again replaces the winner.
CREATE TABLE votes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  proof_id TEXT NOT NULL,
  pool TEXT NOT NULL,
  a TEXT NOT NULL,
  b TEXT NOT NULL,
  winner TEXT NOT NULL,
  github_user TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  CHECK (a < b AND winner IN (a, b)),
  UNIQUE (github_user, pool, a, b)
);
CREATE INDEX votes_proof ON votes(proof_id, id);
CREATE INDEX votes_user ON votes(github_user, created_at);
