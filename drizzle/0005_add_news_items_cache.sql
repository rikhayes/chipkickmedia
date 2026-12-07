CREATE TABLE `news_items` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`sport_key` text NOT NULL,
	`headline` text NOT NULL,
	`excerpt` text DEFAULT '' NOT NULL,
	`image_blob_key` text,
	`source_name` text NOT NULL,
	`url` text NOT NULL,
	`published_at` integer NOT NULL,
	`team_tag` text,
	`why_matters` text,
	`fetched_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `news_items_url_unique` ON `news_items` (`url`);
