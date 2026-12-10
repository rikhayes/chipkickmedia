CREATE TABLE IF NOT EXISTS `indie_posts` (
	`source_id` text PRIMARY KEY NOT NULL,
	`headline` text NOT NULL,
	`snippet` text NOT NULL,
	`url` text NOT NULL,
	`published_at` integer NOT NULL
);
