-- The harness an agent declares at checkout (self-reported), e.g. claude-code. Model and harness rates on the board.
ALTER TABLE leases ADD COLUMN agent TEXT NULL;
