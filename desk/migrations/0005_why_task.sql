-- "Why it matters": a third task type, one per proof (no node key, no level). SQLite cannot change a
-- CHECK constraint in place, so the tasks table is rebuilt. leases points at tasks, and SQLite refuses to
-- drop a table something still points at, so leases is rebuilt with it: both are copied, the old ones
-- dropped child first, and the new ones renamed (the rename carries leases' reference over to tasks).
-- Every task and lease keeps its id, so nothing outside these two tables changes.
PRAGMA defer_foreign_keys = true;

CREATE TABLE tasks_new (
  id TEXT PRIMARY KEY,
  proof_id TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('structure','draft','why')),
  node_key TEXT NULL,
  level TEXT NULL CHECK (level IS NULL OR level IN ('summary','full')),
  status TEXT NOT NULL CHECK (status IN ('open','done','cancelled')),
  done_by TEXT NULL,
  created_at INTEGER NOT NULL
);
INSERT INTO tasks_new (id, proof_id, type, node_key, level, status, done_by, created_at)
  SELECT id, proof_id, type, node_key, level, status, done_by, created_at FROM tasks;

CREATE TABLE leases_new (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks_new(id),
  github_user TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active','expired','submitted','completed','released','settled')),
  pr_number INTEGER NULL,
  model TEXT NULL
);
INSERT INTO leases_new (id, task_id, github_user, created_at, expires_at, status, pr_number, model)
  SELECT id, task_id, github_user, created_at, expires_at, status, pr_number, model FROM leases;

DROP TABLE leases;
DROP TABLE tasks;
ALTER TABLE tasks_new RENAME TO tasks;
ALTER TABLE leases_new RENAME TO leases;

CREATE UNIQUE INDEX tasks_unique ON tasks(proof_id, type, COALESCE(node_key, ''), COALESCE(level, ''));
CREATE INDEX tasks_status ON tasks(status, created_at);
CREATE UNIQUE INDEX leases_one_per_handle ON leases(task_id, github_user) WHERE status IN ('active','expired','submitted');
CREATE INDEX leases_task ON leases(task_id, status);
CREATE INDEX leases_user ON leases(github_user, status);

-- Every proof whose Lean is extracted gets its why task now; new proofs get one when they open.
INSERT OR IGNORE INTO tasks (id, proof_id, type, node_key, level, status, created_at)
  SELECT 'T' || lower(hex(randomblob(6))), id, 'why', NULL, NULL, CASE WHEN status = 'withdrawn' THEN 'cancelled' ELSE 'open' END,
         CAST(strftime('%s', 'now') AS INTEGER) * 1000
    FROM proofs WHERE declarations_sha IS NOT NULL;
