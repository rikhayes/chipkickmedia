import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const articles = sqliteTable("articles", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  slug: text("slug").notNull().unique(),
  sport: text("sport").notNull(),
  sportSlug: text("sport_slug").notNull(),
  kicker: text("kicker").notNull().default("NEWS"),
  formatLabel: text("format_label"),
  headline: text("headline").notNull(),
  standfirst: text("standfirst").notNull(),
  scoreLine: text("score_line"),
  body: text("body").notNull(),
  publishedAt: integer("published_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  publishedLabel: text("published_label").notNull().default("Today"),
  sourceNote: text("source_note").notNull().default(""),
});

/* Cached ladders — one row per competition (afl / aflw / bbl / epl).
   The server fetches the public sources (Squiggle, the AFL API,
   Cricket Australia, football-data.org / TheSportsDB for the EPL)
   and stores the normalised ladder here as JSON; the client only
   ever reads this cache, never the upstream APIs. fetched_at is
   when that ladder was last fetched successfully, so a failed
   refresh keeps the last good ladder and its age. The NBA was
   removed in the 2026-12-07 legal audit: its only source was
   ESPN's unofficial site API, whose terms prohibit automated
   extraction, and no official or licensed NBA feed is available. */
export const standings = sqliteTable("standings", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  sportKey: text("sport_key").notNull().unique(),
  label: text("label").notNull(),
  officialUrl: text("official_url").notNull(),
  rowsJson: text("rows_json").notNull(),
  fetchedAt: integer("fetched_at", { mode: "timestamp_ms" }).notNull(),
});

/* Cached fixtures — one row per competition (afl / aflw / bbl /
   epl), mirroring the standings cache. The server fetches the
   public sources (Squiggle, the AFL API, Cricket Australia,
   football-data.org / TheSportsDB for the EPL) and stores each
   sport's normalised games (upcoming + results) here as JSON; the
   client only ever reads this cache. fetched_at is when that
   sport's fixtures were last fetched successfully, so a failed
   refresh keeps the last good fixtures and their age. */
export const fixtures = sqliteTable("fixtures", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  sportKey: text("sport_key").notNull().unique(),
  label: text("label").notNull(),
  gamesJson: text("games_json").notNull(),
  fetchedAt: integer("fetched_at", { mode: "timestamp_ms" }).notNull(),
});

/* Cached external news — one row per article, grouped by sport_key
   (afl / aflw / bbl / epl). The server fetches the allowlisted free
   sources' RSS feeds hourly, runs every candidate through the
   paywall and readability filters, adds an AI team tag and a
   one-sentence "why this matters" line, and stores the survivors
   here; the client only ever reads this cache. The article itself is
   never copied — headline, excerpt and thumbnail are the feed's own,
   and the card links out to the original. Cards are text-only since
   2026-12-07: new stories are saved with image_blob_key null, and
   the publisher thumbnails stored before the switch were purged
   from blob storage (purgeNewsThumbnails), clearing this column on
   the rows that had one. The column stays for history only. */
export const newsItems = sqliteTable("news_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  sportKey: text("sport_key").notNull(),
  /* 1 = Tier 1 (the big established outlets); 2 = Tier 2 (the
     independent / fan sources, badged "Independent" on the card).
     Both tiers pass the same allowlist, paywall and readability
     filters before a story is saved. */
  tier: integer("tier").notNull().default(1),
  headline: text("headline").notNull(),
  excerpt: text("excerpt").notNull().default(""),
  imageBlobKey: text("image_blob_key"),
  sourceName: text("source_name").notNull(),
  url: text("url").notNull().unique(),
  publishedAt: integer("published_at", { mode: "timestamp_ms" }).notNull(),
  teamTag: text("team_tag"),
  whyMatters: text("why_matters"),
  fetchedAt: integer("fetched_at", { mode: "timestamp_ms" }).notNull(),
});

/* Support invoice requests — rate-limit records ONLY. When a
   supporter asks for an invoice from the Support sheet, the app
   emails the request to Heat Street Productions and keeps nothing
   but a one-way hash of the requester's email plus the time, so
   the "one request per email per hour" limit can be enforced
   without storing anyone's email address in the database. The
   email itself is never stored here (or anywhere in the app) and
   is never used for marketing. */
export const invoiceRequests = sqliteTable("invoice_requests", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  emailHash: text("email_hash").notNull(),
  requestedAt: integer("requested_at", { mode: "timestamp_ms" }).notNull(),
});
