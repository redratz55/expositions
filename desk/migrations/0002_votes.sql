-- Pairwise voting (docs/superpowers/specs/2026-12-06-pairwise-voting-design.md).
-- A voter is a GitHub account, by its immutable id: renaming an account does not make a new voter.
CREATE TABLE users (
  github_id INTEGER PRIMARY KEY,
  login TEXT NOT NULL,
  first_seen INTEGER NOT NULL
);
-- Every login seen for an account, so work authored under an old login still counts as its own.
CREATE TABLE user_logins (
  login TEXT NOT NULL,
  github_id INTEGER NOT NULL,
  PRIMARY KEY (login, github_id)
);
-- Only a SHA-256 of the session token is stored.
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  github_id INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(github_id);
-- One row per voter per pair (a < b); voting again replaces the winner. github_user is the login at the time.
CREATE TABLE votes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  proof_id TEXT NOT NULL,
  pool TEXT NOT NULL,
  a TEXT NOT NULL,
  b TEXT NOT NULL,
  winner TEXT NOT NULL,
  voter_id INTEGER NOT NULL,
  github_user TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  CHECK (a < b AND winner IN (a, b)),
  UNIQUE (voter_id, pool, a, b)
);
CREATE INDEX votes_proof ON votes(proof_id, id);
CREATE INDEX votes_voter ON votes(voter_id, created_at);
-- Small computed results with their time, e.g. the leaders of every pool (recomputed at most every 5 minutes).
CREATE TABLE cached (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  at INTEGER NOT NULL
);
