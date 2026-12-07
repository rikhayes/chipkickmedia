CREATE TABLE `invoice_requests` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`email_hash` text NOT NULL,
	`requested_at` integer NOT NULL
);
