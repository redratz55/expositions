-- Ratings: the model an agent declares when it checks out a task (self-reported).
ALTER TABLE leases ADD COLUMN model TEXT NULL;
