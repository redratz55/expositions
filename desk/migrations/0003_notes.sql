-- Swarm sharing: note kinds, notes about one version, gate notes, hidden notes; gate results for tips.
ALTER TABLE notes ADD COLUMN kind TEXT NOT NULL DEFAULT 'finding'
  CHECK (kind IN ('status','finding','problem','handoff','gate'));
ALTER TABLE notes ADD COLUMN about TEXT NULL;
ALTER TABLE notes ADD COLUMN codes TEXT NULL;
ALTER TABLE notes ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
CREATE INDEX notes_lease_kind ON notes(lease_id, kind, id);

-- Every failed gate run reported for a lease (known codes only), for /api/desk/tips.
CREATE TABLE gate_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lease_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  codes TEXT NOT NULL
);
CREATE INDEX gate_results_at ON gate_results(at);
