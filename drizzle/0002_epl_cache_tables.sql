DROP TABLE IF EXISTS entries;
--> statement-breakpoint
CREATE TABLE articles (
  id TEXT PRIMARY KEY,
  headline TEXT NOT NULL,
  snippet TEXT NOT NULL,
  source TEXT NOT NULL,
  url TEXT NOT NULL,
  published_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE fixtures (
  id TEXT PRIMARY KEY,
  round INTEGER NOT NULL,
  home_team TEXT NOT NULL,
  away_team TEXT NOT NULL,
  home_badge TEXT NOT NULL DEFAULT '',
  away_badge TEXT NOT NULL DEFAULT '',
  kickoff_utc TEXT NOT NULL,
  venue TEXT NOT NULL DEFAULT '',
  home_score INTEGER,
  away_score INTEGER
);
--> statement-breakpoint
CREATE TABLE standings (
  team TEXT PRIMARY KEY,
  rank INTEGER NOT NULL,
  badge TEXT NOT NULL DEFAULT '',
  played INTEGER NOT NULL,
  won INTEGER NOT NULL,
  drawn INTEGER NOT NULL,
  lost INTEGER NOT NULL,
  goals_for INTEGER NOT NULL,
  goals_against INTEGER NOT NULL,
  goal_difference INTEGER NOT NULL,
  points INTEGER NOT NULL,
  form TEXT NOT NULL DEFAULT '',
  zone TEXT NOT NULL DEFAULT ''
);
--> statement-breakpoint
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
