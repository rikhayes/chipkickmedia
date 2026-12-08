DELETE FROM standings WHERE sport_key IN ('nbl', 'nba');
--> statement-breakpoint
DELETE FROM fixtures WHERE sport_key IN ('nbl', 'nba');
--> statement-breakpoint
DELETE FROM news_items WHERE sport_key IN ('nbl', 'nba');
