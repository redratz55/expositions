-- The lease whose merge completed the task. Advancement statements are guarded on it, so two merges
-- racing on one task cannot both advance the proof.
ALTER TABLE tasks ADD COLUMN done_by TEXT NULL;
