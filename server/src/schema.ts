// Drizzle schema for ChipKick.
//
// Two leagues share every table, split by the `league` column:
// "premier-league" (20 clubs) and "championship" (24 clubs). Every read
// and every publish is league-scoped, so adding a league never touches
// another league's cache.
//
// The app caches three feeds from its sources so the page opens instantly
// and stays readable when a source is briefly unreachable:
//   articles   — spoiler-free Premier League news (top 20, newest first)
//   fixtures   — one season of Premier League fixtures/results, by round
//   standings  — the 20-row league table
//   settings   — small key/value store (followed team, refresh stamps)

import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const articles = sqliteTable("articles", {
  league: text("league").notNull().default("premier-league"), // premier-league | championship
  // The article URL is the natural identity: dedupe is by link.
  id: text("id").primaryKey(),
  headline: text("headline").notNull(),
  snippet: text("snippet").notNull(),
  source: text("source").notNull(),
  url: text("url").notNull(),
  publishedAt: integer("published_at").notNull(), // epoch ms
});

export const fixtures = sqliteTable("fixtures", {
  league: text("league").notNull().default("premier-league"),
  id: text("id").primaryKey(), // TheSportsDB idEvent
  round: integer("round").notNull(),
  homeTeam: text("home_team").notNull(),
  awayTeam: text("away_team").notNull(),
  homeBadge: text("home_badge").notNull().default(""),
  awayBadge: text("away_badge").notNull().default(""),
  kickoffUtc: text("kickoff_utc").notNull(), // ISO instant
  venue: text("venue").notNull().default(""),
  homeScore: integer("home_score"),
  awayScore: integer("away_score"),
});

export const standings = sqliteTable(
  "standings",
  {
    league: text("league").notNull().default("premier-league"),
    team: text("team").notNull(),
    rank: integer("rank").notNull(),
    badge: text("badge").notNull().default(""),
    played: integer("played").notNull(),
    won: integer("won").notNull(),
    drawn: integer("drawn").notNull(),
    lost: integer("lost").notNull(),
    goalsFor: integer("goals_for").notNull(),
    goalsAgainst: integer("goals_against").notNull(),
    goalDifference: integer("goal_difference").notNull(),
    points: integer("points").notNull(),
    form: text("form").notNull().default(""),
    zone: text("zone").notNull().default(""), // source description, e.g. "Relegation"
  },
  // Composite (league, team) primary key — audit fix C1 (2026-12-10):
  // the old team-only key meant a club playing in two competitions
  // (Arsenal / Liverpool / Real Madrid / Bayern … in their domestic
  // league AND the Champions League) could only ever hold ONE
  // standings row; the second league's row collided with the first.
  // Migration 0007 rebuilds the table with this key.
  (t) => [primaryKey({ columns: [t.league, t.team] })],
);

// Transfers tab — three strictly separate lists, never mixed:
//   transfer_news      — confirmed / factual transfer stories only
//   rumours            — unconfirmed reports only, always labelled RUMOUR
//   completed_transfers — done deals parsed from BBC Sport's done-deals list
export const transferNews = sqliteTable("transfer_news", {
  league: text("league").notNull().default("premier-league"),
  id: text("id").primaryKey(), // article URL, dedupe by link (same as articles)
  headline: text("headline").notNull(),
  snippet: text("snippet").notNull(),
  source: text("source").notNull(),
  url: text("url").notNull(),
  publishedAt: integer("published_at").notNull(), // epoch ms
});

export const rumours = sqliteTable("rumours", {
  league: text("league").notNull().default("premier-league"),
  id: text("id").primaryKey(), // article URL
  headline: text("headline").notNull(),
  snippet: text("snippet").notNull(),
  source: text("source").notNull(),
  reportedBy: text("reported_by").notNull(), // who reported it, e.g. "BBC Sport — Football Gossip"
  url: text("url").notNull(),
  publishedAt: integer("published_at").notNull(), // epoch ms
});

export const completedTransfers = sqliteTable("completed_transfers", {
  league: text("league").notNull().default("premier-league"),
  id: text("id").primaryKey(), // player + clubs + date, from the BBC list line
  player: text("player").notNull(),
  fromClub: text("from_club").notNull(),
  toClub: text("to_club").notNull(),
  fee: text("fee").notNull().default(""), // exactly as BBC reported it; "" = not reported
  dealDate: text("deal_date").notNull(), // display label, e.g. "1 September 2026"
  dealDateIso: text("deal_date_iso").notNull().default(""), // YYYY-MM-DD for sorting
  sourceUrl: text("source_url").notNull(), // the BBC done-deals article the line came from
});

// Listen / Watch media library — the rolling 5 latest per show / channel,
// replaced wholesale by every daily media scan inside refreshData (the
// feed's newest 5 in, the oldest out). Seeded by the first scan; the
// client falls back to its bundled Dec 2026 lists until a scan lands.
//   podcast_episodes — 5 latest episodes per podcast show, from the
//     show's own official RSS feed (position 0 = newest)
//   youtube_videos   — 5 latest videos per Watch channel, from the
//     channel's own public YouTube RSS feed (position 0 = newest)
export const podcastEpisodes = sqliteTable(
  "podcast_episodes",
  {
    showId: text("show_id").notNull(), // client/src/podcasts.ts show id
    position: integer("position").notNull(), // 0 = newest
    title: text("title").notNull(),
    dateIso: text("date_iso").notNull().default(""), // YYYY-MM-DD from the feed pubDate
    durationSecs: integer("duration_secs").notNull().default(0), // feed itunes:duration; 0 = not reported
    audioUrl: text("audio_url").notNull(), // episode enclosure on the creator's own host
  },
  (t) => [primaryKey({ columns: [t.showId, t.position] })],
);

export const youtubeVideos = sqliteTable(
  "youtube_videos",
  {
    channelId: text("channel_id").notNull(), // client/src/watchChannels.ts channel id
    position: integer("position").notNull(), // 0 = newest
    videoId: text("video_id").notNull(),
    title: text("title").notNull(),
    url: text("url").notNull(), // the video's own YouTube URL, verbatim from the feed
    publishedAt: text("published_at").notNull().default(""), // ISO instant from the feed
  },
  (t) => [primaryKey({ columns: [t.channelId, t.position] })],
);

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export const accuracyRuns = sqliteTable("accuracy_runs", {
  league: text("league").notNull().default("premier-league"),
  id: text("id").primaryKey(),
  startedAt: text("started_at").notNull(), // ISO instant
  finishedAt: text("finished_at").notNull(),
  status: text("status").notNull(), // verified | blocked | degraded
  primarySource: text("primary_source").notNull(),
  crosscheckSource: text("crosscheck_source").notNull(),
  officialSource: text("official_source").notNull(),
  fixturesCount: integer("fixtures_count").notNull(),
  teamsCount: integer("teams_count").notNull(),
  standingsCount: integer("standings_count").notNull(),
  checksPassed: integer("checks_passed").notNull(),
  checksTotal: integer("checks_total").notNull(),
  checksJson: text("checks_json").notNull(), // JSON array of {id,label,passed,detail,critical}
  failureReason: text("failure_reason").notNull().default(""),
  blockedOverwrite: integer("blocked_overwrite").notNull().default(0), // 1 = fail-closed kept last good cache
});
