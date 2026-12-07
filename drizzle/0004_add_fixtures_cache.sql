CREATE TABLE `fixtures` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`sport_key` text NOT NULL,
	`label` text NOT NULL,
	`games_json` text NOT NULL,
	`fetched_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fixtures_sport_key_unique` ON `fixtures` (`sport_key`);
