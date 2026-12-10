-- "Want this explained" (docs/superpowers/specs/2026-12-09-interest-ranking-design.md): one row per reader per proof.
-- voter_id is the GitHub account id, as in votes. Counts are public; who wanted what is only shown to that reader.
CREATE TABLE interest (
  proof_id TEXT NOT NULL,
  voter_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (proof_id, voter_id)
);
CREATE INDEX interest_voter ON interest(voter_id);
