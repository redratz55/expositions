-- Expositions desk: task, lease, structure and note bookkeeping. Content lives in git.
CREATE TABLE proofs (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('extracting','open','frozen','withdrawn')),
  declarations_sha TEXT NULL,
  freeze_reason TEXT NULL
);

-- One structure task per proof; one draft task per node key and level. Whether a draft task is
-- offered (blocked, parked) is derived from the live structures, not stored.
CREATE TABLE tasks (
  id TEXT PRIMARY KEY,
  proof_id TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('structure','draft')),
  node_key TEXT NULL,
  level TEXT NULL CHECK (level IS NULL OR level IN ('summary','full')),
  status TEXT NOT NULL CHECK (status IN ('open','done','cancelled')),
  done_by TEXT NULL,
  created_at INTEGER NOT NULL
);
-- UNIQUE treats NULLs as distinct, so the structure task's NULL key and level are coalesced.
CREATE UNIQUE INDEX tasks_unique ON tasks(proof_id, type, COALESCE(node_key, ''), COALESCE(level, ''));
CREATE INDEX tasks_status ON tasks(status, created_at);

CREATE TABLE leases (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id),
  github_user TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active','expired','submitted','completed','released','settled')),
  pr_number INTEGER NULL
);
-- One live lease per handle per task: concurrent checkouts by one handle cannot create two.
CREATE UNIQUE INDEX leases_one_per_handle ON leases(task_id, github_user) WHERE status IN ('active','expired','submitted');
CREATE INDEX leases_task ON leases(task_id, status);
CREATE INDEX leases_user ON leases(github_user, status);

CREATE TABLE structures (
  lease_id TEXT PRIMARY KEY,
  proof_id TEXT NOT NULL,
  github_user TEXT NOT NULL,
  grouping_hash TEXT NOT NULL,
  merged_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('live','superseded','duplicate')),
  root_key TEXT NOT NULL
);
CREATE INDEX structures_proof ON structures(proof_id, status);

CREATE TABLE structure_nodes (
  lease_id TEXT NOT NULL,
  node_key TEXT NOT NULL,
  decls TEXT NOT NULL DEFAULT '[]',
  deps TEXT NOT NULL DEFAULT '[]',
  PRIMARY KEY (lease_id, node_key)
);
CREATE INDEX structure_nodes_key ON structure_nodes(node_key);

CREATE TABLE notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  proof_id TEXT NOT NULL,
  lease_id TEXT NOT NULL,
  github_user TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX notes_proof ON notes(proof_id, id);
CREATE INDEX notes_lease ON notes(lease_id);

-- Recent checkouts per salted IP hash, for the 30-per-minute limit. Pruned by expireLeases.
CREATE TABLE checkouts (ip_hash TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX checkouts_ip ON checkouts(ip_hash, at);

CREATE TABLE merged_events (lease_id TEXT PRIMARY KEY);
