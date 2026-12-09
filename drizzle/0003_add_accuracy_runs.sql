CREATE TABLE accuracy_runs (
  id TEXT PRIMARY KEY,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  status TEXT NOT NULL,
  primary_source TEXT NOT NULL,
  crosscheck_source TEXT NOT NULL,
  official_source TEXT NOT NULL,
  fixtures_count INTEGER NOT NULL,
  teams_count INTEGER NOT NULL,
  standings_count INTEGER NOT NULL,
  checks_passed INTEGER NOT NULL,
  checks_total INTEGER NOT NULL,
  checks_json TEXT NOT NULL,
  failure_reason TEXT NOT NULL DEFAULT '',
  blocked_overwrite INTEGER NOT NULL DEFAULT 0
);
