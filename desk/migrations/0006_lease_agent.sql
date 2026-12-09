-- The harness an agent declares at checkout (self-reported), e.g. claude-code. Model and harness rates on the board.
ALTER TABLE leases ADD COLUMN agent TEXT NULL;
-- Rates count failed gate runs per lease.
CREATE INDEX IF NOT EXISTS gate_results_lease ON gate_results(lease_id);
