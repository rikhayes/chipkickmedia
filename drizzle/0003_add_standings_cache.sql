CREATE TABLE `standings` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`sport_key` text NOT NULL,
	`label` text NOT NULL,
	`official_url` text NOT NULL,
	`rows_json` text NOT NULL,
	`fetched_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `standings_sport_key_unique` ON `standings` (`sport_key`);
