DROP TABLE IF EXISTS entries;
--> statement-breakpoint
CREATE TABLE articles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  sport TEXT NOT NULL,
  sport_slug TEXT NOT NULL,
  kicker TEXT NOT NULL DEFAULT 'NEWS',
  format_label TEXT,
  headline TEXT NOT NULL,
  standfirst TEXT NOT NULL,
  score_line TEXT,
  body TEXT NOT NULL,
  published_at INTEGER NOT NULL,
  published_label TEXT NOT NULL DEFAULT 'Today',
  source_note TEXT NOT NULL DEFAULT ''
);
