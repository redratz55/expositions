CREATE TABLE tasks (
  id TEXT PRIMARY KEY,
  proof_id TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('extract','verify','draft')),
  node_id TEXT NULL,
  level TEXT NULL CHECK (level IS NULL OR level IN ('summary','full')),
  status TEXT NOT NULL CHECK (status IN ('blocked','open','done','frozen','cancelled')),
  max_leases INTEGER NOT NULL,
  exclude_users TEXT NOT NULL DEFAULT '[]',
  deps TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);
CREATE INDEX tasks_proof ON tasks(proof_id);
CREATE INDEX tasks_status ON tasks(status, created_at);

CREATE TABLE leases (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id),
  github_user TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  hard_expires_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active','released','expired','submitted','completed')),
  pr_number INTEGER NULL
);
CREATE INDEX leases_task ON leases(task_id, status);
CREATE INDEX leases_user ON leases(github_user, status);

CREATE TABLE proofs (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('extracting','verifying','drafting','drafted','frozen','withdrawn')),
  extract_user TEXT NULL,
  graph_sha TEXT NULL,
  mismatches INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE merged_events (lease_id TEXT PRIMARY KEY);
