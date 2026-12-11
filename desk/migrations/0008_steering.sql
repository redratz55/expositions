-- Steering (docs/superpowers/specs/2026-12-10-steering-design.md): priority serving for agents, points for people.

-- Append-only points ledger (§6.5). Totals are always derived from it. `account` is the GitHub login (lowercase);
-- agent work is credited to the account that held the lease. One row per (account, unit, stage) makes awards idempotent.
CREATE TABLE points_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account TEXT NOT NULL,
  actor TEXT NOT NULL CHECK (actor IN ('person','agent')),
  model TEXT NULL,
  proof_id TEXT NOT NULL,
  task TEXT NOT NULL,
  category TEXT NOT NULL,
  unit TEXT NOT NULL,
  stage TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('award','clawback')),
  amount REAL NOT NULL,
  reason TEXT NOT NULL,
  policy_version INTEGER NOT NULL,
  jitter REAL NULL,
  at INTEGER NOT NULL
);
CREATE UNIQUE INDEX points_once ON points_ledger(account, unit, stage, kind);
CREATE INDEX points_account ON points_ledger(account, at);
CREATE INDEX points_at ON points_ledger(at);

-- Every serve of /api/desk/next under a steering policy (§9), for counterfactual replay.
CREATE TABLE serve_log (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  account TEXT NOT NULL,
  requested_type TEXT NULL,
  candidates TEXT NOT NULL,
  chosen_task TEXT NULL,
  chosen_unit TEXT NULL,
  explore INTEGER NOT NULL DEFAULT 0,
  policy TEXT NOT NULL,
  policy_version INTEGER NOT NULL
);
CREATE INDEX serve_log_at ON serve_log(at);

-- The quote locked at checkout (§6.1) and the priority behind it.
ALTER TABLE leases ADD COLUMN quote INTEGER NULL;
ALTER TABLE leases ADD COLUMN priority REAL NULL;
ALTER TABLE leases ADD COLUMN policy_version INTEGER NULL;
-- When each merge happened, for throughput (WIP limit) and aging. Older rows stay NULL.
ALTER TABLE merged_events ADD COLUMN at INTEGER NULL;
-- A proof first opened by an exploration serve (§5.4).
ALTER TABLE proofs ADD COLUMN explore INTEGER NOT NULL DEFAULT 0;
