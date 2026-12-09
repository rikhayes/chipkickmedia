CREATE TABLE transfer_news (
  id TEXT PRIMARY KEY,
  headline TEXT NOT NULL,
  snippet TEXT NOT NULL,
  source TEXT NOT NULL,
  url TEXT NOT NULL,
  published_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE rumours (
  id TEXT PRIMARY KEY,
  headline TEXT NOT NULL,
  snippet TEXT NOT NULL,
  source TEXT NOT NULL,
  reported_by TEXT NOT NULL,
  url TEXT NOT NULL,
  published_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE completed_transfers (
  id TEXT PRIMARY KEY,
  player TEXT NOT NULL,
  from_club TEXT NOT NULL,
  to_club TEXT NOT NULL,
  fee TEXT NOT NULL DEFAULT '',
  deal_date TEXT NOT NULL,
  deal_date_iso TEXT NOT NULL DEFAULT '',
  source_url TEXT NOT NULL
);
