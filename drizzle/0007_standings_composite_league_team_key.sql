CREATE TABLE standings_new (
  league TEXT NOT NULL DEFAULT 'premier-league',
  team TEXT NOT NULL,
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
  zone TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (league, team)
);
--> statement-breakpoint
INSERT INTO standings_new (league, team, rank, badge, played, won, drawn, lost, goals_for, goals_against, goal_difference, points, form, zone)
SELECT league, team, rank, badge, played, won, drawn, lost, goals_for, goals_against, goal_difference, points, form, zone FROM standings;
--> statement-breakpoint
DROP TABLE standings;
--> statement-breakpoint
ALTER TABLE standings_new RENAME TO standings;
