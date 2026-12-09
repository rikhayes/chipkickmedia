ALTER TABLE `articles` ADD COLUMN `league` text DEFAULT 'premier-league' NOT NULL;
--> statement-breakpoint
ALTER TABLE `fixtures` ADD COLUMN `league` text DEFAULT 'premier-league' NOT NULL;
--> statement-breakpoint
ALTER TABLE `standings` ADD COLUMN `league` text DEFAULT 'premier-league' NOT NULL;
--> statement-breakpoint
ALTER TABLE `transfer_news` ADD COLUMN `league` text DEFAULT 'premier-league' NOT NULL;
--> statement-breakpoint
ALTER TABLE `rumours` ADD COLUMN `league` text DEFAULT 'premier-league' NOT NULL;
--> statement-breakpoint
ALTER TABLE `completed_transfers` ADD COLUMN `league` text DEFAULT 'premier-league' NOT NULL;
--> statement-breakpoint
ALTER TABLE `accuracy_runs` ADD COLUMN `league` text DEFAULT 'premier-league' NOT NULL;
