CREATE TABLE podcast_episodes (
  show_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  title TEXT NOT NULL,
  date_iso TEXT NOT NULL DEFAULT '',
  duration_secs INTEGER NOT NULL DEFAULT 0,
  audio_url TEXT NOT NULL,
  PRIMARY KEY (show_id, position)
);
--> statement-breakpoint
CREATE TABLE youtube_videos (
  channel_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  video_id TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  published_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (channel_id, position)
);
