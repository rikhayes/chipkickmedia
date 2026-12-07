import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { desc, eq, inArray, isNotNull } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { contracts } from "@space/privileged";
import * as schema from "./schema";

const articleShape = z.object({
  id: z.number(),
  slug: z.string(),
  sport: z.string(),
  sportSlug: z.string(),
  kicker: z.string(),
  formatLabel: z.string().nullable(),
  headline: z.string(),
  standfirst: z.string(),
  scoreLine: z.string().nullable(),
  body: z.string(),
  publishedAt: z.string(),
  publishedLabel: z.string(),
  sourceNote: z.string(),
});

type ArticleRow = typeof schema.articles.$inferSelect;

/* ------------------------------------------------------------------ */
/* In-house articles — the articles table held the eight              */
/* ChipKickMedia-written stories until they were removed at the owner's request, on       */
/* removed on 2026-12-07 (see removeInHouseArticles). The table is      */
/* empty now and nothing re-seeds it, so listArticles,                 */
/* listArchivedArticles and getArticle return nothing and Home shows   */
/* only the official external news (getNews). The freshness partition  */
/* below is kept as-is: it still defines what these actions would      */
/* return if a row ever existed, and the client still calls them.     */
/* ------------------------------------------------------------------ */

const TOP_NEWS_LIMIT = 20;
const TOP_NEWS_MAX_AGE_MS = 3 * 24 * 3600 * 1000;
/* The old Top News feed was AFL / AFLW only; both competitions stored
   under sportSlug "afl". Kept for the (now empty) articles queries. */
const FEED_SPORTS = ["afl"];

function partitionByFreshness(rows: ArticleRow[], now = Date.now()): { current: ArticleRow[]; archived: ArticleRow[] } {
  const current: ArticleRow[] = [];
  const archived: ArticleRow[] = [];
  rows.forEach((row, idx) => {
    const ageMs = now - row.publishedAt.getTime();
    if (idx < TOP_NEWS_LIMIT && ageMs <= TOP_NEWS_MAX_AGE_MS) current.push(row);
    else archived.push(row);
  });
  return { current, archived };
}

function toArticle(row: ArticleRow) {
  return {
    id: row.id,
    slug: row.slug,
    sport: row.sport,
    sportSlug: row.sportSlug,
    kicker: row.kicker,
    formatLabel: row.formatLabel ?? null,
    headline: row.headline,
    standfirst: row.standfirst,
    scoreLine: row.scoreLine ?? null,
    body: row.body,
    publishedAt: row.publishedAt.toISOString(),
    publishedLabel: row.publishedLabel,
    sourceNote: row.sourceNote,
  };
}

/* ------------------------------------------------------------------ */
/* In-house articles — REMOVED 2026-12-07 at the owner's request. The app   */
/* no longer carries any ChipKickMedia-written articles: the eight    */
/* seeded stories (the Essendon AFLW trade haul, the AFLW trade wrap,  */
/* North Melbourne's Grand Final three-peat, the 2026 AFL Draft wrap, */
/* the two Sheffield Shield reports, the Hockey One summary and the   */
/* Sophie Devine WBBL farewell) were deleted from the articles table  */
/* by the removeInHouseArticles action below, and their seed data and  */
/* seed actions were removed from this file so they cannot come back.  */
/* Home now shows only the official external news (see getNews); the   */
/* articles table stays in the schema, empty, so listArticles,         */
/* listArchivedArticles and getArticle simply return nothing.          */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* Podcast feeds — independent AFL podcasts.                          */
/*                                                                     */
/* Each show's public RSS feed, resolved via the Apple Podcasts        */
/* directory (iTunes Search API) and verified at build time to serve   */
/* real episode enclosures with direct audio URLs. Episodes are        */
/* played in-app from the creators' own feeds — the shows stay         */
/* credited to, and owned by, their creators.                          */
/* ------------------------------------------------------------------ */

/* AFL library trimmed 2026-12-07 to the audit's 26-show shortlist:
   one club show per club (18) plus General (6) and Fantasy/Draft
   (2). The other 31 AFL shows were removed from the app. Pies
   Nation (Collingwood) and The CreedCast (Port Adelaide) were not
   in the old 55 — both were resolved via the Apple Podcasts
   directory (AU) and verified live the same day (Pies Nation: 271
   items, latest 2026-10-03; The CreedCast: 319 items, latest
   2026-12-06). A Yank on the Footy stays out — it is the named
   reserve, added only if needed. Football with Susan stays out —
   the named Geelong reserve behind Feral Cats-Geelong. */
const PODCAST_FEEDS = {
  backchat: "https://feeds.megaphone.fm/PCPYT1227727649",
  "junktime-afl": "https://feeds.acast.com/public/shows/dac4772b-9ec4-457c-9eff-aebd3e9f4383",
  "how-goods-footy": "https://feeds.acast.com/public/shows/e2498e48-c302-4768-a83b-71efc52502f1",
  "dan-does-footy": "https://www.omnycontent.com/d/playlist/d3d56d8d-11c9-411a-aade-af8f001be4a7/2799a765-2d0d-4c71-bfbe-b11100610430/692a7f13-ed62-4422-a93c-b11100625824/podcast.rss",
  "through-the-banner": "https://anchor.fm/s/25a962ec/podcast/rss",
  "zero-hanger": "https://anchor.fm/s/11321096c/podcast/rss",
  "hawk-talk": "https://feeds.acast.com/public/shows/61f4d262b5ab510012ce59c5",
  "true-bloods": "https://feeds.acast.com/public/shows/63cef7e2b03a6e0012034f2a",
  "purple-reign": "https://feeds.megaphone.fm/PCPYT6677208694",
  "saints-tv": "https://feeds.megaphone.fm/PCPYT1336597132",
  "don-the-stat": "https://feed.podbean.com/donthestat/feed.xml",
  "the-deebrief": "https://feeds.megaphone.fm/PCPYT5331066689",
  "the-roar-deal": "https://anchor.fm/s/ced77b4c/podcast/rss",
  "richmond-tiger-talk": "https://feed.podbean.com/richo/feed.xml",
  "crowvid": "https://www.spreaker.com/show/5430387/episodes/feed",
  "eaglenation": "https://feeds.soundcloud.com/users/soundcloud:users:339363292/sounds.rss",
  "feral-cats": "https://rss.pdrl.fm/1924ec/feeds.libsyn.com/173303/rss/?redirect=false",
  "baggers-chat": "https://anchor.fm/s/64a62e94/podcast/rss",
  "hashtag-kangaroos": "https://anchor.fm/s/6c2138f8/podcast/rss",
  "never-surrender": "https://anchor.fm/s/e74491ec/podcast/rss",
  "the-salty-bulldog": "https://anchor.fm/s/4af540d4/podcast/rss",
  "turnover-the-tape": "https://rss.buzzsprout.com/1727183.rss",
  "pies-nation": "https://feeds.megaphone.fm/PCPYT1869255537",
  "the-creedcast": "https://feeds.transistor.fm/the-creedcast",
  "craft-of-the-draft": "https://anchor.fm/s/11320f134/podcast/rss",
  "tradies": "https://feeds.megaphone.fm/CRDOR1818502115",
  /* BBL podcasts (added 2026-12-07) — independent shows only, each
     resolved via the Apple Podcasts directory (AU) and verified the
     same day to serve real RSS with direct audio enclosures and a
     latest episode within days: Surges & Sixes (94 items, latest
     2026-12-04), SC Playbook Cricket (27, 2026-12-03), The Grade
     Cricketer (675, 2026-12-03), All Over Bar the Cricket (53,
     2026-12-04). The Surge was NOT added — it is Cricket Australia's
     official show, so it fails the independent rule. */
  "surges-sixes": "https://feeds.acast.com/public/shows/64e322b689247600117c663d",
  "sc-playbook-cricket": "https://anchor.fm/s/1199ebd20/podcast/rss",
  "the-grade-cricketer": "https://www.omnycontent.com/d/playlist/d3d56d8d-11c9-411a-aade-af8f001be4a7/f9ddc13f-8a37-4937-81c7-b081006fa5c2/ebea9171-5a2f-4a13-96e0-b081006fa5e8/podcast.rss",
  "all-over-bar-cricket": "https://feeds.acast.com/public/shows/6858ed4c8d560ebfbb0aac07",
  /* EPL podcasts (added 2026-12-07) — independent shows only, same
     verification: EPL Weekly (71 items, latest 2026-12-04), The EPL
     Index Podcast (2578, 2026-12-06 — the feed also carries the Two
     Footed podcast), Average Aussies (170, 2026-12-01), Football
     Social Daily (2057, 2026-12-03), Back Post (144, 2026-12-06),
     The Anfield Wrap (1842, 2026-12-04). EPL Round Table was NOT
     added (latest episode Aug 2024 — fails the recent-activity rule)
     and Starting Eleven stays on the watchlist only. */
  "epl-weekly": "https://feeds.acast.com/public/shows/689e1958aabbc2ace33e2044",
  "epl-index": "https://feeds.megaphone.fm/COMG5825583607",
  "average-aussies": "https://rss.libsyn.com/shows/430254/destinations/3585954.xml",
  "football-social-daily": "https://feeds.megaphone.fm/COMG9297908545",
  "back-post": "https://feeds.acast.com/public/shows/69205cae087c4173ab65ad93",
  "anfield-wrap": "https://feeds.megaphone.fm/COMG6516013185",
} as const;

type PodcastShowId = keyof typeof PODCAST_FEEDS;

const podcastShowIds = Object.keys(PODCAST_FEEDS) as [PodcastShowId, ...PodcastShowId[]];

function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&rsquo;/g, "’")
    .replace(/&lsquo;/g, "‘")
    .replace(/&rdquo;/g, "”")
    .replace(/&ldquo;/g, "“")
    .replace(/&hellip;/g, "…")
    .replace(/&mdash;/g, "—")
    .replace(/&ndash;/g, "–")
    .replace(/&amp;/g, "&")
    .trim();
}

function tagText(block: string, tag: string): string | null {
  const m = block.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  if (!m || m[1] === undefined) return null;
  let raw = m[1].trim();
  const cdata = raw.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
  if (cdata && cdata[1] !== undefined) raw = cdata[1];
  return decodeEntities(raw);
}

function parseDurationSecs(raw: string | null): number | null {
  if (!raw) return null;
  const t = raw.trim();
  if (/^\d+(\.\d+)?$/.test(t)) return Math.round(Number(t));
  const parts = t.split(":").map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n))) return null;
  if (parts.length === 3) return (parts[0] ?? 0) * 3600 + (parts[1] ?? 0) * 60 + (parts[2] ?? 0);
  if (parts.length === 2) return (parts[0] ?? 0) * 60 + (parts[1] ?? 0);
  return null;
}

function durationLabel(secs: number | null): string | null {
  if (secs === null || secs <= 0) return null;
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) return `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

const episodeShape = z.object({
  id: z.string(),
  title: z.string(),
  publishedLabel: z.string(),
  publishedAt: z.string().nullable(),
  durationSecs: z.number().nullable(),
  durationLabel: z.string().nullable(),
  audioUrl: z.string(),
  summary: z.string(),
});

type Episode = z.infer<typeof episodeShape>;

function parseFeedEpisodes(xml: string, limit: number): Episode[] {
  const blocks = xml.split(/<item[\s>]/).slice(1);
  const episodes: Episode[] = [];
  for (const block of blocks) {
    if (episodes.length >= limit) break;
    const enc = block.match(/<enclosure[^>]*\burl="([^"]+)"/);
    if (!enc || enc[1] === undefined) continue;
    const audioUrl = decodeEntities(enc[1]);
    if (!audioUrl.startsWith("http")) continue;
    const title = tagText(block, "title") ?? "Untitled episode";
    const guid = tagText(block, "guid") ?? audioUrl;
    const pubRaw = tagText(block, "pubDate");
    let publishedLabel = "";
    let publishedAt: string | null = null;
    if (pubRaw) {
      const d = new Date(pubRaw);
      if (!Number.isNaN(d.getTime())) {
        publishedAt = d.toISOString();
        publishedLabel = d.toLocaleDateString("en-AU", {
          weekday: "short",
          day: "numeric",
          month: "short",
          timeZone: "Australia/Melbourne",
        });
      }
    }
    const secs = parseDurationSecs(tagText(block, "itunes:duration"));
    const descRaw = tagText(block, "description") ?? tagText(block, "itunes:summary") ?? "";
    const summary = decodeEntities(descRaw.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").slice(0, 220);
    episodes.push({
      id: guid,
      title,
      publishedLabel,
      publishedAt,
      durationSecs: secs,
      durationLabel: durationLabel(secs),
      audioUrl,
      summary,
    });
  }
  return episodes;
}

async function fetchFeedEpisodes(showId: PodcastShowId, limit: number): Promise<Episode[]> {
  const feedUrl = PODCAST_FEEDS[showId];
  const res = await fetch(feedUrl, {
    headers: { "user-agent": "ChipKickMedia/1.0 (podcast player)" },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Podcast feed unavailable (HTTP ${res.status})`);
  const xml = await res.text();
  return parseFeedEpisodes(xml, limit);
}

/* ------------------------------------------------------------------ */
/* Standings — the four ladders (AFL, AFLW, BBL, EPL), fetched
/* side from free public sources with no API keys and cached in the    */
/* standings table as one normalised shape. This is the Muse        */
/* equivalent of the requested single standings function: the browser  */
/* never calls the upstream APIs (CORS); it reads getStandings. The    */
/* ladder schedule runs refreshStandings once a day at 6am Adelaide   */
/* time (chipkickmedia-standings-daily) — EPL is the only ladder       */
/* really moving right now, on weekly matchdays, not hourly. Each      */
/* ladder row carries its own fetchedAt, so Ladder / Home show when    */
/* that cache was last refreshed. A failed fetch leaves the last       */
/* cached ladder in place — the client shows it with its age, never    */
/* a blank screen.                                                     */
/*                                                                     */
/* Sources (verified live 2026-12-07):                                 */
/* - AFL: Squiggle public API, standings for 2026 — real ladder        */
/*   (Fremantle 1st, 19-4, 76 pts).                                    */
/* - AFLW: AFL official API — compseasons (pageSize=200) resolves the  */
/*   2026 NAB AFLW Season (id 96), whose ladders endpoint returns the  */
/*   final home-and-away ladder (North Melbourne 1st, 11-1).           */
/* - BBL: Cricket Australia API — the /web/competitions list does NOT  */
/*   include the BBL, so the competitionId is discovered from the      */
/*   CA: series ids embedded in cricket.com.au's own BBL ladder page;  */
/*   the id whose standings are the eight BBL men's teams wins         */
/*   (verified: 4691, BBL|16, all eight teams on zero — the season     */
/*   has not started yet). The last working id is tried first.         */
/* ------------------------------------------------------------------ */

const standingRowShape = z.object({
  pos: z.number(),
  team: z.string(),
  played: z.number(),
  wins: z.number(),
  losses: z.number(),
  draws: z.number(),
  points: z.number(),
  pct: z.number().nullable(),
  nrr: z.number().nullable(),
  gd: z.number().nullable(),
  /* Legacy grouped-ladder fields (null for every current ladder):
     the group a row belongs to, win percentage, games behind and
     the last-10 record. Kept so older cached rows still parse. */
  group: z.string().nullable(),
  winPct: z.number().nullable(),
  gb: z.number().nullable(),
  last10: z.string().nullable(),
});

type StandingRow = z.infer<typeof standingRowShape>;

const ladderShape = z.object({
  key: z.string(),
  label: z.string(),
  officialUrl: z.string(),
  updatedAt: z.string().nullable(),
  rows: z.array(standingRowShape),
});


const STANDINGS_UA = "ChipKickMedia/1.0 (standings fetcher; contact info@heatstreet.com.au)";

const LADDER_META = {
  afl: { label: "AFL — 2026 Final Ladder", officialUrl: "https://www.afl.com.au/ladder" },
  aflw: { label: "AFLW — 2026 Final Ladder", officialUrl: "https://www.afl.com.au/aflw/ladder" },
  bbl: { label: "BBL — 2026/27 Live Ladder", officialUrl: "https://www.cricket.com.au/big-bash/ladder" },
  epl: { label: "EPL — 2026/27 Live Ladder", officialUrl: "https://www.premierleague.com/en/tables/premier-league" },
} as const;

type LadderKey = keyof typeof LADDER_META;
const LADDER_KEYS = Object.keys(LADDER_META) as LadderKey[];

async function fetchJson(url: string, ms = 20000): Promise<unknown> {
  const res = await fetch(url, {
    headers: { "user-agent": STANDINGS_UA },
    signal: AbortSignal.timeout(ms),
  });
  if (!res.ok) throw new Error(`Standings source unavailable (HTTP ${res.status})`);
  return (await res.json()) as unknown;
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function num(v: unknown, fallback = 0): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

async function fetchAflLadder(): Promise<StandingRow[]> {
  const data = asRecord(await fetchJson("https://api.squiggle.com.au/?q=standings;year=2026"));
  const list = data?.standings;
  if (!Array.isArray(list) || list.length === 0) throw new Error("Squiggle returned no AFL standings");
  const rows: StandingRow[] = [];
  for (const item of list) {
    const r = asRecord(item);
    if (!r || typeof r.name !== "string") continue;
    rows.push({
      pos: num(r.rank, rows.length + 1),
      team: r.name,
      played: num(r.played),
      wins: num(r.wins),
      losses: num(r.losses),
      draws: num(r.draws),
      points: num(r.pts),
      pct: Math.round(num(r.percentage) * 10) / 10,
      nrr: null,
      gd: null,
      group: null,
      winPct: null,
      gb: null,
      last10: null,
    });
  }
  if (rows.length === 0) throw new Error("Squiggle AFL standings were empty");
  return rows.sort((a, b) => a.pos - b.pos);
}

async function fetchAflwLadder(): Promise<StandingRow[]> {
  const seasons = asRecord(await fetchJson("https://aflapi.afl.com.au/afl/v2/compseasons?pageSize=200"));
  const list = seasons?.compSeasons;
  if (!Array.isArray(list)) throw new Error("AFL API returned no comp seasons");
  let seasonId: number | null = null;
  for (const item of list) {
    const cs = asRecord(item);
    const comp = asRecord(cs?.competition);
    const season = asRecord(cs?.season);
    if (comp?.code === "AFLW" && num(season?.year) === 2026 && typeof cs?.name === "string" && cs.name.includes("Season")) {
      seasonId = num(cs.id);
      break;
    }
  }
  if (!seasonId) throw new Error("AFLW 2026 season not found in the AFL API");
  const data = asRecord(await fetchJson(`https://aflapi.afl.com.au/afl/v2/compseasons/${seasonId}/ladders`));
  const ladders = data?.ladders;
  const first = Array.isArray(ladders) ? asRecord(ladders[0]) : null;
  const entries = first?.entries;
  if (!Array.isArray(entries) || entries.length === 0) throw new Error("AFL API returned no AFLW ladder");
  const rows: StandingRow[] = [];
  for (const item of entries) {
    const e = asRecord(item);
    const team = asRecord(e?.team);
    const record = asRecord(e?.thisSeasonRecord);
    const wl = asRecord(record?.winLossRecord);
    if (!e || typeof team?.name !== "string" || !record || !wl) continue;
    rows.push({
      pos: num(e.position, rows.length + 1),
      team: team.name,
      played: num(wl.played, num(e.played)),
      wins: num(wl.wins),
      losses: num(wl.losses),
      draws: num(wl.draws),
      points: num(record.aggregatePoints),
      pct: Math.round(num(record.percentage) * 10) / 10,
      nrr: null,
      gd: null,
      group: null,
      winPct: null,
      gb: null,
      last10: null,
    });
  }
  if (rows.length === 0) throw new Error("AFLW ladder entries were empty");
  return rows.sort((a, b) => a.pos - b.pos);
}

const BBL_TEAM_NAMES = [
  "Adelaide Strikers",
  "Brisbane Heat",
  "Hobart Hurricanes",
  "Melbourne Renegades",
  "Melbourne Stars",
  "Perth Scorchers",
  "Sydney Sixers",
  "Sydney Thunder",
];

/* The last Cricket Australia competitionId that served the BBL
   ladder (verified 2026-12-07: 4691 = BBL|16). Tried first on every
   refresh; if it stops matching, the id is re-discovered from the
   series ids embedded in cricket.com.au's BBL ladder page. */
let lastBblCompetitionId = 4691;

async function fetchBblStandingsFor(competitionId: number): Promise<StandingRow[] | null> {
  const data = asRecord(
    await fetchJson(`https://apiv2.cricket.com.au/web/standings?competitionId=${competitionId}`, 15000),
  );
  const list = data?.Standings;
  if (!Array.isArray(list) || list.length < 8) return null;
  const rows: StandingRow[] = [];
  for (const item of list) {
    const r = asRecord(item);
    if (!r || typeof r.TeamName !== "string") return null;
    const team = r.TeamName.replace(/\s+Men$/, "");
    if (!BBL_TEAM_NAMES.includes(team)) return null;
    rows.push({
      pos: num(r.Position, rows.length + 1),
      team,
      played: num(r.Played),
      wins: num(r.Won),
      losses: num(r.Lost),
      draws: num(r.NoResult),
      points: num(r.Points),
      pct: null,
      nrr: Math.round(num(r.NetRunRate) * 1000) / 1000,
      gd: null,
      group: null,
      winPct: null,
      gb: null,
      last10: null,
    });
  }
  return rows.length >= 8 ? rows.sort((a, b) => a.pos - b.pos) : null;
}

async function fetchBblLadder(): Promise<StandingRow[]> {
  const first = await fetchBblStandingsFor(lastBblCompetitionId).catch(() => null);
  if (first) return first;
  const res = await fetch(LADDER_META.bbl.officialUrl, {
    headers: { "user-agent": STANDINGS_UA },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Cricket Australia ladder page unavailable (HTTP ${res.status})`);
  const html = await res.text();
  const ids = [...new Set([...html.matchAll(/CA:(\d+)/g)].map((m) => Number(m[1])))];
  for (const id of ids) {
    if (id === lastBblCompetitionId) continue;
    const rows = await fetchBblStandingsFor(id).catch(() => null);
    if (rows) {
      lastBblCompetitionId = id;
      return rows;
    }
  }
  throw new Error("BBL competition not found in the Cricket Australia API");
}

/* ------------------------------------------------------------------ */
/* LEGAL AUDIT 2026-12-07 — the NBA was REMOVED from this app, and   */
/* ESPN's unofficial site API is no longer called anywhere: ESPN     */
/* has no public API and its terms prohibit extracting data by       */
/* robot / script / automated means, so the NBA — whose standings,   */
/* fixtures and news had no other source — was scrapped entirely     */
/* rather than kept on an unlawful feed. Live radio was cut back     */
/* to ABC Sport only: the other three launch stations were removed   */
/* completely — their streams were unreliable in the app, and        */
/* third-party playback permission could not be confirmed for them   */
/* (a Radio Browser directory listing is not a rebroadcast           */
/* licence). ABC Sport stays as the single station, on its official  */
/* stream (see the radio section below). The NBA and the removed     */
/* stations may not return without a confirmed official feed /       */
/* stream permission.                                                */
/* ------------------------------------------------------------------ */

const LADDER_FETCHERS: Record<LadderKey, (apiKey: string | null) => Promise<StandingRow[]>> = {
  afl: fetchAflLadder,
  aflw: fetchAflwLadder,
  bbl: fetchBblLadder,
  epl: fetchEplLadder,
};

async function refreshOneLadder(
  ctx: Ctx,
  key: LadderKey,
  apiKey: string | null,
  cycleAt?: Date,
): Promise<"updated" | "failed"> {
  try {
    const rows = await LADDER_FETCHERS[key](apiKey);
    const db = ctx.db<typeof schema>();
    const existing = await db
      .select()
      .from(schema.standings)
      .where(eq(schema.standings.sportKey, key))
      .limit(1);
    const values = {
      label: LADDER_META[key].label,
      officialUrl: LADDER_META[key].officialUrl,
      rowsJson: JSON.stringify(rows),
      /* When refreshAllCaches (manual combined refresh) drives
         this fetch, it passes a shared stamp; the scheduled daily
         refreshStandings passes no stamp, so each ladder carries
         the time its own cache was refreshed. */
      fetchedAt: cycleAt ?? new Date(),
    };
    if (existing.length > 0) {
      await db.update(schema.standings).set(values).where(eq(schema.standings.sportKey, key));
    } else {
      await db.insert(schema.standings).values({ sportKey: key, ...values });
    }
    return "updated";
  } catch {
    /* the last cached ladder (if any) stays in place */
    return "failed";
  }
}

/* ------------------------------------------------------------------ */
/* Fixtures — the AFL, AFLW, BBL and EPL games (upcoming +        */
/* fetched server-side from the same free public sources as the        */
/* ladders and cached in the fixtures table in the same normalised     */
/* shape. This mirrors the standings cache exactly (the Muse        */
/* equivalent of the requested single fixtures function): the browser  */
/* never calls the upstream APIs; it reads getFixtures. The fixtures   */
/* schedule runs refreshFixtures twice a week only — Tuesday and      */
/* Friday at 6am Adelaide time (chipkickmedia-fixtures-tue-fri). Each  */
/* set carries its own fetchedAt, so Fixtures shows when that cache    */
/* was last refreshed. A failed fetch leaves the last cached fixtures  */
/* in place — the client shows them with their age, never a blank      */
/* screen.                                                             */
/*                                                                     */
/* Sources (verified live 2026-12-07):                                 */
/* - AFL: Squiggle public API, all 2027 games — complete=0 rows are    */
/*   upcoming, complete=100 rows are results (Sydney v Geelong opens   */
/*   the season at the S.C.G., 17 Mar 2027).                           */
/* - AFLW: AFL official API — compseasons resolves the newest AFLW      */
/*   season (2026, id 96); its games come from the same API's matches   */
/*   endpoint (compseasons/{id}/fixtures itself 404s — matches?        */
/*   compSeasonId={id} is the working equivalent on the same API,      */
/*   117 games with teams, scores, venues and round names). The        */
/*   2026 season is complete, so AFLW currently serves results only.   */
/* - BBL: Cricket Australia API — as with the ladder, the /web/        */
/*   competitions list does NOT include the BBL, so the competitionId  */
/*   is the same one the ladder uses (verified: 4691, BBL|16, whose    */
/*   fixtures start 12 Dec 2026), re-discovered from the CA: series    */
/*   ids on cricket.com.au's BBL ladder page if it stops matching.    */
/*   The fixtures endpoint pages at 10 by default; its page-size      */
/*   parameter is `limit`, so both fetches pass limit=200 to cache    */
/*   the full 44-game season including the January finals. The        */
/*   finals use a placeholder team id that resolves to no team, so    */
/*   their sides are labelled TBC (finalists not yet known) rather    */
/*   than dropping the games. Fixtures carry team/venue ids only:     */
/*   team names resolve through /web/teams, and the API exposes no    */
/*   venue names for BBL games, so BBL rows carry an empty venue      */
/*   rather than an invented one. A played BBL game's result line is  */
/*   the API's own ResultText.                                        */
/* ------------------------------------------------------------------ */

const fixtureGameShape = z.object({
  id: z.string(),
  group: z.string(),
  homeTeam: z.string(),
  awayTeam: z.string(),
  startUtc: z.string(),
  venue: z.string(),
  played: z.boolean(),
  homeScore: z.string().nullable(),
  awayScore: z.string().nullable(),
  resultText: z.string().nullable(),
});

type FixtureGame = z.infer<typeof fixtureGameShape>;

const fixtureSetShape = z.object({
  key: z.string(),
  label: z.string(),
  updatedAt: z.string().nullable(),
  upcoming: z.array(fixtureGameShape),
  results: z.array(fixtureGameShape),
});

type FixtureData = { upcoming: FixtureGame[]; results: FixtureGame[] };

const FIXTURE_META = {
  afl: { label: "AFL — 2027 Fixtures" },
  aflw: { label: "AFLW — Fixtures & Results" },
  bbl: { label: "BBL — 2026/27 Fixtures" },
  epl: { label: "EPL — 2026/27 Fixtures" },
} as const;

type FixtureKey = keyof typeof FIXTURE_META;
const FIXTURE_KEYS = Object.keys(FIXTURE_META) as FixtureKey[];

async function fetchAflFixtures(): Promise<FixtureData> {
  const data = asRecord(await fetchJson("https://api.squiggle.com.au/?q=games;year=2027"));
  const list = data?.games;
  if (!Array.isArray(list) || list.length === 0) throw new Error("Squiggle returned no AFL games");
  const upcoming: FixtureGame[] = [];
  const results: FixtureGame[] = [];
  for (const item of list) {
    const g = asRecord(item);
    if (!g || typeof g.hteam !== "string" || typeof g.ateam !== "string") continue;
    const unix = num(g.unixtime);
    if (!unix) continue;
    const played = num(g.complete) >= 100;
    const game: FixtureGame = {
      id: `afl-${num(g.id)}`,
      group:
        typeof g.roundname === "string" && g.roundname ? g.roundname : `Round ${num(g.round)}`,
      homeTeam: g.hteam,
      awayTeam: g.ateam,
      startUtc: new Date(unix * 1000).toISOString(),
      venue: typeof g.venue === "string" ? g.venue : "",
      played,
      homeScore: played ? `${num(g.hgoals)}.${num(g.hbehinds)} (${num(g.hscore)})` : null,
      awayScore: played ? `${num(g.agoals)}.${num(g.abehinds)} (${num(g.ascore)})` : null,
      resultText: null,
    };
    (played ? results : upcoming).push(game);
  }
  if (upcoming.length + results.length === 0) throw new Error("Squiggle AFL games were empty");
  upcoming.sort((a, b) => a.startUtc.localeCompare(b.startUtc));
  results.sort((a, b) => b.startUtc.localeCompare(a.startUtc));
  return { upcoming, results };
}

async function fetchAflwFixtures(): Promise<FixtureData> {
  const seasons = asRecord(await fetchJson("https://aflapi.afl.com.au/afl/v2/compseasons?pageSize=200"));
  const list = seasons?.compSeasons;
  if (!Array.isArray(list)) throw new Error("AFL API returned no comp seasons");
  let seasonId: number | null = null;
  let bestYear = -1;
  for (const item of list) {
    const cs = asRecord(item);
    const comp = asRecord(cs?.competition);
    const season = asRecord(cs?.season);
    if (comp?.code === "AFLW" && typeof cs?.name === "string" && cs.name.includes("Season")) {
      const year = num(season?.year);
      if (year > bestYear) {
        bestYear = year;
        seasonId = num(cs.id);
      }
    }
  }
  if (!seasonId) throw new Error("AFLW season not found in the AFL API");
  const data = asRecord(
    await fetchJson(`https://aflapi.afl.com.au/afl/v2/matches?compSeasonId=${seasonId}&pageSize=200`),
  );
  const matches = data?.matches;
  if (!Array.isArray(matches) || matches.length === 0) throw new Error("AFL API returned no AFLW matches");
  const upcoming: FixtureGame[] = [];
  const results: FixtureGame[] = [];
  for (const item of matches) {
    const m = asRecord(item);
    const home = asRecord(m?.home);
    const away = asRecord(m?.away);
    const homeTeam = asRecord(home?.team);
    const awayTeam = asRecord(away?.team);
    const venue = asRecord(m?.venue);
    const round = asRecord(m?.round);
    if (!m || typeof homeTeam?.name !== "string" || typeof awayTeam?.name !== "string") continue;
    const rawStart = typeof m.utcStartTime === "string" ? m.utcStartTime : "";
    const start = new Date(rawStart.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
    if (Number.isNaN(start.getTime())) continue;
    const played = m.status === "CONCLUDED";
    const hs = asRecord(home?.score);
    const as = asRecord(away?.score);
    const game: FixtureGame = {
      id: `aflw-${num(m.id)}`,
      group: typeof round?.name === "string" && round.name ? round.name : "Fixture",
      homeTeam: homeTeam.name,
      awayTeam: awayTeam.name,
      startUtc: start.toISOString(),
      venue: typeof venue?.name === "string" ? venue.name : "",
      played,
      homeScore: played && hs ? `${num(hs.goals)}.${num(hs.behinds)} (${num(hs.totalScore)})` : null,
      awayScore: played && as ? `${num(as.goals)}.${num(as.behinds)} (${num(as.totalScore)})` : null,
      resultText: null,
    };
    (played ? results : upcoming).push(game);
  }
  if (upcoming.length + results.length === 0) throw new Error("AFLW matches were empty");
  upcoming.sort((a, b) => a.startUtc.localeCompare(b.startUtc));
  results.sort((a, b) => b.startUtc.localeCompare(a.startUtc));
  return { upcoming, results };
}

/* The last Cricket Australia competitionId that served the BBL
   fixtures (verified 2026-12-07: 4691 = BBL|16 — the same id the
   ladder uses). Tried first on every refresh; if it stops matching,
   the id is re-discovered from the series ids embedded in
   cricket.com.au's BBL ladder page, exactly as the ladder does. */
let lastBblFixtureCompetitionId = 4691;

async function fetchBblFixturesFor(competitionId: number): Promise<FixtureData | null> {
  /* The CA fixtures endpoint pages at 10 games by default and ignores
     page/pageSize/offset — its page-size parameter is `limit` (verified
     live 2026-12-07: limit=200 returns the full BBL|16 set, all 44
     games — 40 matches plus The Qualifier, The Knockout, The
     Challenger and The Final, 12 Dec 2026 – 26 Jan 2027). */
  const [upRes, doneRes] = await Promise.all([
    fetchJson(
      `https://apiv2.cricket.com.au/web/fixtures?competitionId=${competitionId}&isCompleted=false&limit=200`,
      15000,
    ).catch(() => null),
    fetchJson(
      `https://apiv2.cricket.com.au/web/fixtures?competitionId=${competitionId}&isCompleted=true&limit=200`,
      15000,
    ).catch(() => null),
  ]);
  const upList = asRecord(upRes)?.Fixtures;
  const doneList = asRecord(doneRes)?.Fixtures;
  if (!Array.isArray(upList) || !Array.isArray(doneList)) return null;
  const all = [...upList, ...doneList];
  if (all.length === 0) return null;
  const tour = asRecord(asRecord(all[0])?.Tour);
  if (typeof tour?.Name !== "string" || !tour.Name.includes("Big Bash")) return null;
  const teamsData = asRecord(
    await fetchJson("https://apiv2.cricket.com.au/web/teams", 15000).catch(() => null),
  );
  const teamList = teamsData?.Teams;
  if (!Array.isArray(teamList)) return null;
  const names = new Map<number, string>();
  for (const t of teamList) {
    const r = asRecord(t);
    if (r && typeof r.Name === "string") names.set(num(r.Id), r.Name.replace(/\s+Men$/, ""));
  }
  const dateFmt = new Intl.DateTimeFormat("en-AU", {
    timeZone: "Australia/Melbourne",
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  const toGame = (item: unknown, played: boolean): FixtureGame | null => {
    const f = asRecord(item);
    if (!f) return null;
    const home = names.get(num(f.HomeTeamId));
    const away = names.get(num(f.AwayTeamId));
    const name = typeof f.Name === "string" ? f.Name : "";
    /* A side that resolves to a non-BBL team means this is not the BBL
       competition — drop the game. A side whose id resolves to no team
       at all is the API's finals placeholder (id 12, used by The
       Qualifier / Knockout / Challenger / Final before the finalists
       are known — both sides are placeholders until the semi-finalists
       are decided): keep a named finals game and label its unresolved
       sides TBC rather than dropping the finals from the fixture
       list. A regular "Match N" game always has both real teams, so an
       unresolved side there still drops the game. */
    if ((home && !BBL_TEAM_NAMES.includes(home)) || (away && !BBL_TEAM_NAMES.includes(away))) return null;
    const isNamedFinal = name !== "" && !/^Match \d+$/.test(name);
    if ((!home || !away) && !isNamedFinal) return null;
    const start = new Date(typeof f.StartDateTime === "string" ? f.StartDateTime : "");
    if (Number.isNaN(start.getTime())) return null;
    /* Finals carry their own name in the API ("The Final", …) instead
       of "Match N" — surface it in the group label so a TBC v TBC row
       still says which final it is. */
    const group =
      name && !/^Match \d+$/.test(name) ? `${dateFmt.format(start)} · ${name}` : dateFmt.format(start);
    return {
      id: `bbl-${num(f.Id)}`,
      group,
      homeTeam: home ?? "TBC",
      awayTeam: away ?? "TBC",
      startUtc: start.toISOString(),
      venue: "",
      played,
      homeScore: null,
      awayScore: null,
      resultText:
        played && typeof f.ResultText === "string" && f.ResultText ? f.ResultText : null,
    };
  };
  const upcoming = upList
    .map((i) => toGame(i, false))
    .filter((g): g is FixtureGame => g !== null);
  const results = doneList
    .map((i) => toGame(i, true))
    .filter((g): g is FixtureGame => g !== null);
  if (upcoming.length + results.length === 0) return null;
  upcoming.sort((a, b) => a.startUtc.localeCompare(b.startUtc));
  results.sort((a, b) => b.startUtc.localeCompare(a.startUtc));
  return { upcoming, results };
}

async function fetchBblFixtures(): Promise<FixtureData> {
  const first = await fetchBblFixturesFor(lastBblFixtureCompetitionId).catch(() => null);
  if (first) return first;
  const res = await fetch(LADDER_META.bbl.officialUrl, {
    headers: { "user-agent": STANDINGS_UA },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Cricket Australia ladder page unavailable (HTTP ${res.status})`);
  const html = await res.text();
  const ids = [...new Set([...html.matchAll(/CA:(\d+)/g)].map((m) => Number(m[1])))];
  for (const id of ids) {
    if (id === lastBblFixtureCompetitionId) continue;
    const data = await fetchBblFixturesFor(id).catch(() => null);
    if (data) {
      lastBblFixtureCompetitionId = id;
      return data;
    }
  }
  throw new Error("BBL fixtures not found in the Cricket Australia API");
}

/* ------------------------------------------------------------------ */
/* EPL — the Premier League joins the ladders and fixtures. The       */
/* brief's source is football-data.org (GET competitions/PL/          */
/* standings and competitions/PL/matches); its API key is read        */
/* server-side from the FOOTBALL_DATA_API_KEY environment variable —  */
/* never in app code, never sent to the browser. Until a key is       */
/* configured, the same competitions are served by TheSportsDB's      */
/* free public API (its published test key is part of the base URL):  */
/* its per-round endpoint returns every match of a round, so the      */
/* ladder is computed from the played rounds' real results (points,   */
/* then goal difference, then goals for — the Premier League's own    */
/* ordering) and the fixtures are those same rounds split into        */
/* upcoming and results. Verified live 2026-12-07: the computed table */
/* matches TheSportsDB's own published top rows exactly (Arsenal 1st, */
/* P14 W9 D4 L1, GD +10, 31 pts). Either way the browser only reads   */
/* the standings / fixtures caches, exactly like the other sports,    */
/* and kick-off times arrive as UTC and are shown in Australian       */
/* Eastern time by the client.                                        */
/* ------------------------------------------------------------------ */

/* The key is read on the host via the privileged contract (see
   server/src/privileged.ts) — action code never touches the process
   environment. Any failure resolves to null, i.e. "no key configured",
   and the EPL fetchers fall back to TheSportsDB. */
async function footballDataKey(ctx: Ctx): Promise<string | null> {
  try {
    const { key } = await ctx.executePrivileged(contracts.getFootballDataKey, {});
    return key;
  } catch {
    return null;
  }
}

async function fetchFootballData(path: string, key: string): Promise<unknown> {
  const res = await fetch(`https://api.football-data.org/v4/${path}`, {
    headers: { "X-Auth-Token": key, "user-agent": STANDINGS_UA },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`football-data.org unavailable (HTTP ${res.status})`);
  return (await res.json()) as unknown;
}

const TSDB_BASE = "https://www.thesportsdb.com/api/v1/json/123";
const EPL_LEAGUE_ID = "4328";

function eplSeasonLabel(): string {
  const now = new Date();
  const startYear = now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  return `${startYear}-${startYear + 1}`;
}

type EplGame = {
  id: string;
  round: number;
  homeTeam: string;
  awayTeam: string;
  startUtc: string;
  venue: string;
  played: boolean;
  homeGoals: number | null;
  awayGoals: number | null;
};

function numOrNull(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function parseTsdbEvent(item: unknown): EplGame | null {
  const e = asRecord(item);
  if (!e || typeof e.strHomeTeam !== "string" || typeof e.strAwayTeam !== "string") return null;
  const ts = typeof e.strTimestamp === "string" ? e.strTimestamp : "";
  const start = new Date(ts.endsWith("Z") ? ts : `${ts}Z`);
  if (Number.isNaN(start.getTime())) return null;
  const postponed = e.strPostponed === "yes" || e.strStatus === "Postponed";
  const homeGoals = postponed ? null : numOrNull(e.intHomeScore);
  const awayGoals = postponed ? null : numOrNull(e.intAwayScore);
  return {
    id: `epl-${typeof e.idEvent === "string" ? e.idEvent : `${e.strHomeTeam}-${ts}`}`,
    round: numOrNull(e.intRound) ?? 0,
    homeTeam: e.strHomeTeam,
    awayTeam: e.strAwayTeam,
    startUtc: start.toISOString(),
    venue: typeof e.strVenue === "string" ? e.strVenue : "",
    played: homeGoals !== null && awayGoals !== null,
    homeGoals,
    awayGoals,
  };
}

/* The season's rounds, fetched once and shared by the EPL ladder and
   fixtures fetchers (10-minute in-process cache — the hourly refresh
   of one does not re-fetch for the other). The window runs from
   round 1 (the ladder needs every played match) to three rounds past
   the next round (so Up Next and the fixtures page look ahead). */
let eplRoundsCache: { at: number; games: EplGame[] } | null = null;

async function fetchEplTsdbGames(): Promise<EplGame[]> {
  if (eplRoundsCache && Date.now() - eplRoundsCache.at < 10 * 60 * 1000) return eplRoundsCache.games;
  const season = eplSeasonLabel();
  let anchor: number | null = null;
  const nextData = asRecord(
    await fetchJson(`${TSDB_BASE}/eventsnextleague.php?id=${EPL_LEAGUE_ID}`, 15000).catch(() => null),
  );
  const nextEvents = nextData?.events;
  if (Array.isArray(nextEvents) && nextEvents.length > 0) {
    anchor = numOrNull(asRecord(nextEvents[0])?.intRound);
  }
  if (anchor === null) {
    const pastData = asRecord(
      await fetchJson(`${TSDB_BASE}/eventspastleague.php?id=${EPL_LEAGUE_ID}`, 15000).catch(() => null),
    );
    const pastEvents = pastData?.events;
    if (Array.isArray(pastEvents) && pastEvents.length > 0) {
      const lastPlayed = numOrNull(asRecord(pastEvents[0])?.intRound);
      if (lastPlayed !== null) anchor = lastPlayed + 1;
    }
  }
  if (anchor === null) throw new Error("TheSportsDB returned no EPL anchor round");
  const lastRound = Math.min(38, anchor + 3);
  const rounds: number[] = [];
  for (let r = 1; r <= lastRound; r++) rounds.push(r);
  const byId = new Map<string, EplGame>();
  let next = 0;
  const workers = Array.from({ length: 6 }, async () => {
    while (next < rounds.length) {
      const r = rounds[next++];
      if (r === undefined) break;
      const data = asRecord(
        await fetchJson(`${TSDB_BASE}/eventsround.php?id=${EPL_LEAGUE_ID}&r=${r}&s=${season}`, 15000).catch(
          () => null,
        ),
      );
      const list = data?.events;
      if (Array.isArray(list)) {
        for (const item of list) {
          const g = parseTsdbEvent(item);
          if (g) byId.set(g.id, g);
        }
      }
    }
  });
  await Promise.all(workers);
  const games = [...byId.values()];
  if (games.length === 0) throw new Error("TheSportsDB returned no EPL matches");
  eplRoundsCache = { at: Date.now(), games };
  return games;
}

async function fetchEplLadder(apiKey: string | null): Promise<StandingRow[]> {
  const key = apiKey;
  if (key) {
    const data = asRecord(await fetchFootballData("competitions/PL/standings", key));
    const list = data?.standings;
    if (!Array.isArray(list) || list.length === 0) throw new Error("football-data.org returned no EPL standings");
    const total =
      list.map((s) => asRecord(s)).find((s) => s?.type === "TOTAL") ?? asRecord(list[0]);
    const table = total?.table;
    if (!Array.isArray(table) || table.length === 0) throw new Error("football-data.org EPL table was empty");
    const rows: StandingRow[] = [];
    for (const item of table) {
      const r = asRecord(item);
      const team = asRecord(r?.team);
      if (!r || typeof team?.name !== "string") continue;
      rows.push({
        pos: num(r.position, rows.length + 1),
        team: team.name,
        played: num(r.playedGames),
        wins: num(r.won),
        losses: num(r.lost),
        draws: num(r.draw),
        points: num(r.points),
        pct: null,
        nrr: null,
        gd: num(r.goalDifference),
        group: null,
        winPct: null,
        gb: null,
        last10: null,
      });
    }
    if (rows.length === 0) throw new Error("football-data.org EPL table was empty");
    return rows.sort((a, b) => a.pos - b.pos);
  }
  /* No key configured: compute the table from the season's real
     results, in the Premier League's own order — points, then goal
     difference, then goals scored, then club name. */
  const games = await fetchEplTsdbGames();
  type Acc = { played: number; wins: number; draws: number; losses: number; gf: number; ga: number };
  const acc = new Map<string, Acc>();
  const blank = (): Acc => ({ played: 0, wins: 0, draws: 0, losses: 0, gf: 0, ga: 0 });
  for (const g of games) {
    if (!g.played || g.homeGoals === null || g.awayGoals === null) continue;
    const home = acc.get(g.homeTeam) ?? blank();
    const away = acc.get(g.awayTeam) ?? blank();
    home.played += 1;
    away.played += 1;
    home.gf += g.homeGoals;
    home.ga += g.awayGoals;
    away.gf += g.awayGoals;
    away.ga += g.homeGoals;
    if (g.homeGoals > g.awayGoals) {
      home.wins += 1;
      away.losses += 1;
    } else if (g.homeGoals < g.awayGoals) {
      away.wins += 1;
      home.losses += 1;
    } else {
      home.draws += 1;
      away.draws += 1;
    }
    acc.set(g.homeTeam, home);
    acc.set(g.awayTeam, away);
  }
  if (acc.size < 10) throw new Error("EPL table could not be computed from the season's results");
  const rows: StandingRow[] = [...acc.entries()]
    .map(([team, a]) => ({
      pos: 0,
      team,
      played: a.played,
      wins: a.wins,
      losses: a.losses,
      draws: a.draws,
      points: a.wins * 3 + a.draws,
      pct: null,
      nrr: null,
      gd: a.gf - a.ga,
      group: null,
      winPct: null,
      gb: null,
      last10: null,
      gf: a.gf,
    }))
    .sort((x, y) => y.points - x.points || (y.gd ?? 0) - (x.gd ?? 0) || y.gf - x.gf || x.team.localeCompare(y.team))
    .map((r, i) => {
      const { gf: _gf, ...row } = r;
      return { ...row, pos: i + 1 };
    });
  return rows;
}

async function fetchEplFixtures(apiKey: string | null): Promise<FixtureData> {
  const key = apiKey;
  if (key) {
    const data = asRecord(await fetchFootballData("competitions/PL/matches", key));
    const list = data?.matches;
    if (!Array.isArray(list) || list.length === 0) throw new Error("football-data.org returned no EPL matches");
    const upcoming: FixtureGame[] = [];
    const results: FixtureGame[] = [];
    for (const item of list) {
      const m = asRecord(item);
      const home = asRecord(m?.homeTeam);
      const away = asRecord(m?.awayTeam);
      if (!m || typeof home?.name !== "string" || typeof away?.name !== "string") continue;
      const start = new Date(typeof m.utcDate === "string" ? m.utcDate : "");
      if (Number.isNaN(start.getTime())) continue;
      const played = m.status === "FINISHED";
      const score = asRecord(m.score);
      const fullTime = asRecord(score?.fullTime);
      const homeGoals = played ? numOrNull(fullTime?.home) : null;
      const awayGoals = played ? numOrNull(fullTime?.away) : null;
      const game: FixtureGame = {
        id: `epl-${num(m.id)}`,
        group: `Round ${num(m.matchday)}`,
        homeTeam: home.name,
        awayTeam: away.name,
        startUtc: start.toISOString(),
        venue: "",
        played,
        homeScore: homeGoals !== null ? String(homeGoals) : null,
        awayScore: awayGoals !== null ? String(awayGoals) : null,
        resultText: null,
      };
      (played ? results : upcoming).push(game);
    }
    if (upcoming.length + results.length === 0) throw new Error("football-data.org EPL matches were empty");
    upcoming.sort((a, b) => a.startUtc.localeCompare(b.startUtc));
    results.sort((a, b) => b.startUtc.localeCompare(a.startUtc));
    return { upcoming, results };
  }
  const games = await fetchEplTsdbGames();
  const upcoming: FixtureGame[] = [];
  const results: FixtureGame[] = [];
  for (const g of games) {
    const game: FixtureGame = {
      id: g.id,
      group: `Round ${g.round}`,
      homeTeam: g.homeTeam,
      awayTeam: g.awayTeam,
      startUtc: g.startUtc,
      venue: g.venue,
      played: g.played,
      homeScore: g.homeGoals !== null ? String(g.homeGoals) : null,
      awayScore: g.awayGoals !== null ? String(g.awayGoals) : null,
      resultText: null,
    };
    (g.played ? results : upcoming).push(game);
  }
  upcoming.sort((a, b) => a.startUtc.localeCompare(b.startUtc));
  results.sort((a, b) => b.startUtc.localeCompare(a.startUtc));
  return { upcoming, results };
}

const FIXTURE_FETCHERS: Record<FixtureKey, (apiKey: string | null) => Promise<FixtureData>> = {
  afl: fetchAflFixtures,
  aflw: fetchAflwFixtures,
  bbl: fetchBblFixtures,
  epl: fetchEplFixtures,
};

async function refreshOneFixtureSet(
  ctx: Ctx,
  key: FixtureKey,
  apiKey: string | null,
  cycleAt?: Date,
): Promise<"updated" | "failed"> {
  try {
    const data = await FIXTURE_FETCHERS[key](apiKey);
    const db = ctx.db<typeof schema>();
    const existing = await db
      .select()
      .from(schema.fixtures)
      .where(eq(schema.fixtures.sportKey, key))
      .limit(1);
    const values = {
      label: FIXTURE_META[key].label,
      gamesJson: JSON.stringify(data),
      /* Shared stamp only when driven by the manual combined
         refresh (refreshAllCaches) — see refreshOneLadder. The
         scheduled Tue & Fri refreshFixtures stamps its own time. */
      fetchedAt: cycleAt ?? new Date(),
    };
    if (existing.length > 0) {
      await db.update(schema.fixtures).set(values).where(eq(schema.fixtures.sportKey, key));
    } else {
      await db.insert(schema.fixtures).values({ sportKey: key, ...values });
    }
    return "updated";
  } catch {
    /* the last cached fixtures (if any) stay in place */
    return "failed";
  }
}

/* ------------------------------------------------------------------ */
/* News — external headlines per sport (AFL / AFLW / BBL / EPL), */
/* fetched server-side from allowlisted free sources' RSS feeds and   */
/* cached in the news_items table. This is the Muse equivalent    */
/* of the requested single news function: the hourly schedule runs     */
/* refreshNews (chipkickmedia-news-hourly); getNews also refreshes     */
/* inline when a sport's cache is missing or over an hour old. Each    */
/* sport's stories carry their own fetchedAt, so Home shows when the   */
/* news cache was last refreshed. The browser only ever reads the      */
/* cache.                                                              */
/* ChipKickMedia does not republish these articles — each card        */
/* carries only the publisher's own headline, a snippet capped at     */
/* 160 characters, the source name, the time and a "Read full         */
/* article" link to the original. Nothing is added: the AI team tag   */
/* and "Why this matters" line were removed from the cards and from   */
/* this pipeline in the 2026-12-07 legal audit.                       */
/*                                                                     */
/* ALLOWLIST ONLY, IN TWO TIERS — if a source is not on this list    */
/* it is never fetched. Both tiers pass the SAME filters below; a     */
/* Tier 2 source that goes paywall / ad-wall drops automatically,     */
/* exactly like a Tier 1 one. The tier is kept in the data only —     */
/* cards show headline, snippet, source, time and link, nothing       */
/* else. (Feeds verified live 2026-12-07.)                            */
/*                                                                     */
/* TIER 1 — the established outlets:                                   */
/* - AFL/AFLW: afl.com.au, club official sites, ABC Sport, ESPN AFL.   */
/*   ESPN's AFL RSS and afl.com.au's own RSS are fetched (afl.com.au  */
/*   RSS verified live 2026-12-07 — 20 fresh items, article pages     */
/*   pass the readability scan; club sites and ABC Sport still        */
/*   expose no verifiable RSS). Items mentioning AFLW file under      */
/*   AFLW, the rest under AFL.                                        */
/* - BBL: ESPNcricinfo, BBC Sport, plus Tier 2 cricket independents.  */
/*   Fetched: ESPNcricinfo's RSS and BBC Sport's cricket RSS          */
/*   (verified live 2026-12-07), filtered to men's Big Bash items —   */
/*   WBBL items are excluded (the WBBL is not the BBL pill).          */
/*   cricket.com.au publishes no RSS and its news pages are not       */
/*   scraped (scraper removed in the 2026-12-07 legal audit).         */
/*   ESPNcricinfo's CDN currently refuses this fetcher (Akamai), so   */
/*   its stories drop at the readability scan until that changes.     */
/* - EPL: BBC Sport, Sky Sports, The Guardian, ESPN. Fetched: BBC     */
/*   Sport, The Guardian and ESPN's soccer RSS, filtered to Premier   */
/*   League items — the competition named, or one of the 2026/27      */
/*   Premier League clubs in the headline. (Sky Sports' RSS is a      */
/*   general all-sports feed with no Premier League edition.)         */
/*                                                                     */
/* TIER 2 — the independents, for speed:                               */
/* - AFL/AFLW: The Mongrel Punt, Footyology, The Footy Almanac,       */
/*   Girls Play Footy, Siren Sport, SEN, The Roar. Fetched: Footyology */
/*   (live RSS), The Footy Almanac (live RSS, filtered to AFL items   */
/*   — it covers other sports too) and The Roar's AFL feed (live RSS  */
/*   but stale since Jan 2026, so it contributes nothing until it     */
/*   updates — the age filter drops its items). Extension verified   */
/*   live 2026-12-07: Zero Hanger, Rookie Me Central and AFLRATINGS   */
/*   (all live RSS with fresh items; article pages pass the           */
/*   readability scan; AFLRATINGS' "Premium" headlines drop at the    */
/*   paywall check). The Mongrel Punt's feed sits behind a bot wall   */
/*   that refuses this fetcher, so it drops automatically until      */
/*   that changes. Girls Play Footy, Siren Sport and SEN publish no   */
/*   public RSS feed that could be verified (Siren Sport's feed URL   */
/*   answers 202 with no items), so they are allowlisted but not      */
/*   fetched.                                                         */
/* - BBL: The Cricketer, Wisden, local state cricket sites, fan       */
/*   blogs. Fetched: Wisden's RSS and The Roar's cricket RSS (both    */
/*   live, filtered to BBL items), plus BBC Sport's cricket RSS as    */
/*   Tier 1. The Cricketer's feed is behind the same kind of bot      */
/*   wall and drops automatically. State cricket sites were          */
/*   re-checked 2026-12-07 (Cricket NSW / Victoria / Queensland,      */
/*   WACA, SACA, Cricket Tasmania): none publishes a verifiable       */
/*   public RSS feed, so none is fetched.                             */
/* - EPL: The Football Faithful, Football London, fan sites / club    */
/*   fanzines, local journos. Fetched: The Football Faithful plus,    */
/*   from the 2026-12-07 extension (each verified live — feed serves  */
/*   fresh items, article pages pass the readability scan):           */
/*   Football365, TEAMtalk, CaughtOffside, Planet Football, EPL       */
/*   Index, Football Whispers, the club fanzines Empire of the Kop,   */
/*   Arseblog, The Peoples Person and Spurs Web, and the local        */
/*   papers Birmingham Live, Liverpool Echo and Manchester Evening    */
/*   News — all filtered to Premier League items like Tier 1.         */
/*   Football London publishes no public RSS feed that could be       */
/*   verified, so it is allowlisted but not fetched. Aston Villa      */
/*   News' feed serves but its article pages return 403, so it was    */
/*   not added.                                                       */
/*                                                                     */
/* Blocked outright, never fetched: Code Sports, Herald Sun, Daily    */
/* Telegraph, The Australian, The Athletic, The Times, Fox Sports.    */
/*                                                                     */
/* FILTER — in this order, before a story is saved:                    */
/* 1. Source on the allowlist, and the item's link on the source's    */
/*    own domain.                                                      */
/* 2. Paywall check: link or headline contains subscribe / premium /  */
/*    /code/ / members-only / sign-in language → drop.                */
/* 3. Readability scan: the article page itself is fetched; under     */
/*    200 words of real text, or a "Subscribe to continue reading"    */
/*    wall in the text → drop.                                        */
/* 4. DEDUPE: the title is normalised (lowercase, punctuation         */
/*    stripped, a leading team name stripped) and the URL is          */
/*    canonicalised (tracking parameters and trailing slash removed). */
/*    A candidate whose normalised title OR canonical URL matches a   */
/*    story already saved in the last 6 hours — in this sport's new   */
/*    batch or in another sport's cache — is skipped. The EARLIEST    */
/*    published version wins, so the fastest source (usually the      */
/*    indie) is the one that stays; the same story never shows twice. */
/* Survivors are capped at 6 per sport, newest first, published       */
/* within the last 3 days (the app's freshness rule). A sport whose   */
/* refresh finds nothing keeps its last cached stories — never a      */
/* blank feed. News cards are text-only: feed thumbnails are never    */
/* copied or rendered (see storeNewsImage).                            */
/*                                                                     */
/* SPORT CLASSIFICATION GUARD — the app covers AFL, AFLW, BBL and    */
/* EPL only. NFL / American football items are dropped from every */
/* sport's pool (isNflNews) and again at read time in getNews, so     */
/* they can never file under any pill; ESPN-wire items additionally   */
/* need a positive AFL marker before they can file under AFL/AFLW.    */
/* ------------------------------------------------------------------ */

const NEWS_UA = "Mozilla/5.0 (compatible; ChipKickMedia/1.0; contact info@heatstreet.com.au)";
const NEWS_KEYS = ["afl", "aflw", "bbl", "epl"] as const;
type NewsKey = (typeof NEWS_KEYS)[number];
const NEWS_PER_SPORT = 6;
const NEWS_SCAN_LIMIT = 12;
const NEWS_MAX_AGE_MS = 3 * 24 * 3600 * 1000;

const newsItemShape = z.object({
  id: z.number(),
  tier: z.number(),
  headline: z.string(),
  excerpt: z.string(),
  imageUrl: z.string().nullable(),
  sourceName: z.string(),
  url: z.string(),
  publishedAt: z.string(),
});

const newsSportShape = z.object({
  key: z.string(),
  updatedAt: z.string().nullable(),
  items: z.array(newsItemShape),
});

/* News cards carry a snippet only — one to two lines, never enough
   of the article that the reader doesn't need to click through to
   the publisher. Every excerpt is cut to at most 160 characters at
   a word boundary before it is stored or served. */
const NEWS_SNIPPET_MAX = 160;

function truncateSnippet(raw: string): string {
  const text = raw.replace(/\s+/g, " ").trim();
  if (text.length <= NEWS_SNIPPET_MAX) return text;
  const cut = text.slice(0, NEWS_SNIPPET_MAX);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 60 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

type NewsCandidate = {
  headline: string;
  excerpt: string;
  url: string;
  sourceName: string;
  tier: 1 | 2;
  publishedAt: Date;
  imageUrl: string | null;
};

/* tier: 1 = the established outlets, 2 = the independents (kept in
   the data only; cards show headline/snippet/source/time/link).
   aflRelevantOnly marks a general feed
   whose items must actually be about the AFL/AFLW before they can
   file under those pills (The Footy Almanac covers many sports). */
type NewsFeedDef = {
  sourceName: string;
  feedUrl: string;
  hosts: string[];
  tier: 1 | 2;
  aflRelevantOnly?: boolean;
};

const AFL_NEWS_FEEDS: NewsFeedDef[] = [
  /* Tier 1 — ESPN plus afl.com.au's own RSS (verified live
     2026-12-07: 20 fresh items, article pages pass the readability
     scan; the earlier note that afl.com.au publishes no RSS no
     longer holds). AFL.com.au items mentioning AFLW file under
     AFLW by the same text rule as every other AFL-pool source. */
  { sourceName: "ESPN", feedUrl: "https://www.espn.com/espn/rss/afl/news", hosts: ["espn.com"], tier: 1 },
  { sourceName: "AFL.com.au", feedUrl: "https://www.afl.com.au/rss", hosts: ["afl.com.au"], tier: 1 },
  /* Tier 2 — independents. The Mongrel Punt's feed is behind a bot
     wall (verified 2026-12-07): the fetch fails and it drops
     automatically until the wall lets the fetcher through. The
     Roar's AFL feed has served January 2026 items all year — stale —
     so the age filter drops its items until it updates again.
     Extension verified live 2026-12-07 (feed serves fresh items
     and article pages pass the readability scan): Zero Hanger,
     Rookie Me Central (draft / AFLW-prospect coverage — its items
     carry AFLW markers and file under AFLW) and AFLRATINGS (its
     "Premium" headlines drop at the paywall check, as designed). */
  { sourceName: "The Mongrel Punt", feedUrl: "https://themongrelpunt.com/feed/", hosts: ["themongrelpunt.com"], tier: 2 },
  { sourceName: "Footyology", feedUrl: "https://footyology.com.au/feed/", hosts: ["footyology.com.au"], tier: 2 },
  { sourceName: "The Footy Almanac", feedUrl: "https://www.footyalmanac.com.au/feed/", hosts: ["footyalmanac.com.au"], tier: 2, aflRelevantOnly: true },
  { sourceName: "The Roar", feedUrl: "https://www.theroar.com.au/afl/feed/", hosts: ["theroar.com.au"], tier: 2 },
  { sourceName: "Zero Hanger", feedUrl: "https://www.zerohanger.com/feed/", hosts: ["zerohanger.com"], tier: 2 },
  { sourceName: "Rookie Me Central", feedUrl: "https://central.rookieme.com/afl/feed/", hosts: ["rookieme.com"], tier: 2 },
  { sourceName: "AFLRATINGS", feedUrl: "https://aflratings.com.au/feed/", hosts: ["aflratings.com.au"], tier: 2 },
];
const BBL_NEWS_FEEDS: NewsFeedDef[] = [
  /* Tier 1 — ESPNcricinfo plus BBC Sport's cricket feed (verified
     live 2026-12-07, filtered to BBL items by isBblNews; its WBBL
     items are excluded by the same rule). */
  { sourceName: "ESPNcricinfo", feedUrl: "https://www.espncricinfo.com/rss/content/story/feeds/0.xml", hosts: ["espncricinfo.com", "cricinfo.com"], tier: 1 },
  { sourceName: "BBC Sport", feedUrl: "https://feeds.bbci.co.uk/sport/cricket/rss.xml", hosts: ["bbc.co.uk", "bbc.com"], tier: 1 },
  /* Tier 2 — The Cricketer's feed is behind a bot wall (verified
     2026-12-07) and drops automatically; Wisden serves live. The
     Roar's cricket feed (verified live 2026-12-07) joins them.
     All are filtered to BBL items by isBblNews, like Tier 1.
     State cricket sites (Cricket NSW, Cricket Victoria, Queensland
     Cricket, WACA, SACA, Cricket Tasmania) were re-checked
     2026-12-07: none publishes a verifiable public RSS feed, so
     none is fetched. */
  { sourceName: "The Cricketer", feedUrl: "https://www.thecricketer.com/feed", hosts: ["thecricketer.com"], tier: 2 },
  { sourceName: "Wisden", feedUrl: "https://www.wisden.com/feed", hosts: ["wisden.com"], tier: 2 },
  { sourceName: "The Roar", feedUrl: "https://www.theroar.com.au/cricket/feed/", hosts: ["theroar.com.au"], tier: 2 },
];
const EPL_NEWS_FEEDS: NewsFeedDef[] = [
  /* Tier 1 */
  { sourceName: "BBC Sport", feedUrl: "https://feeds.bbci.co.uk/sport/football/rss.xml", hosts: ["bbc.co.uk", "bbc.com"], tier: 1 },
  { sourceName: "The Guardian", feedUrl: "https://www.theguardian.com/football/rss", hosts: ["theguardian.com"], tier: 1 },
  { sourceName: "ESPN", feedUrl: "https://www.espn.com/espn/rss/soccer/news", hosts: ["espn.com"], tier: 1 },
  /* Tier 2 — independent football writing, filtered to Premier
     League items by isEplNews, like Tier 1. Extension verified
     live 2026-12-07 (each feed serves fresh items and its article
     pages pass the readability scan): Football365, TEAMtalk,
     CaughtOffside, Planet Football, EPL Index and Football
     Whispers (independent football sites); the club fanzines
     Empire of the Kop (Liverpool), Arseblog (Arsenal), The
     Peoples Person (Manchester United) and Spurs Web (Tottenham);
     and the local papers' football feeds — Birmingham Live
     (Aston Villa), Liverpool Echo and the Manchester Evening
     News. Aston Villa News (astonvilla.news) was NOT added: its
     feed serves but every article page returned 403, so its
     stories would all drop at the readability scan. */
  { sourceName: "The Football Faithful", feedUrl: "https://thefootballfaithful.com/feed/", hosts: ["thefootballfaithful.com"], tier: 2 },
  { sourceName: "Football365", feedUrl: "https://www.football365.com/feed", hosts: ["football365.com"], tier: 2 },
  { sourceName: "TEAMtalk", feedUrl: "https://www.teamtalk.com/feed", hosts: ["teamtalk.com"], tier: 2 },
  { sourceName: "CaughtOffside", feedUrl: "https://www.caughtoffside.com/feed/", hosts: ["caughtoffside.com"], tier: 2 },
  { sourceName: "Planet Football", feedUrl: "https://www.planetfootball.com/feed/", hosts: ["planetfootball.com"], tier: 2 },
  { sourceName: "EPL Index", feedUrl: "https://www.eplindex.com/feed", hosts: ["eplindex.com"], tier: 2 },
  { sourceName: "Football Whispers", feedUrl: "https://www.footballwhispers.com/feed/", hosts: ["footballwhispers.com"], tier: 2 },
  { sourceName: "Empire of the Kop", feedUrl: "https://www.empireofthekop.com/feed/", hosts: ["empireofthekop.com"], tier: 2 },
  { sourceName: "Arseblog", feedUrl: "https://arseblog.com/feed/", hosts: ["arseblog.com"], tier: 2 },
  { sourceName: "The Peoples Person", feedUrl: "https://www.thepeoplesperson.com/feed/", hosts: ["thepeoplesperson.com"], tier: 2 },
  { sourceName: "Spurs Web", feedUrl: "https://www.spurs-web.com/feed/", hosts: ["spurs-web.com"], tier: 2 },
  { sourceName: "Birmingham Live", feedUrl: "https://www.birminghammail.co.uk/sport/football/rss.xml", hosts: ["birminghammail.co.uk"], tier: 2 },
  { sourceName: "Liverpool Echo", feedUrl: "https://www.liverpoolecho.co.uk/sport/football/rss.xml", hosts: ["liverpoolecho.co.uk"], tier: 2 },
  { sourceName: "Manchester Evening News", feedUrl: "https://www.manchestereveningnews.co.uk/sport/football/rss.xml", hosts: ["manchestereveningnews.co.uk"], tier: 2 },
];
/* AFL / AFLW club names — used to tell whether a general indie
   feed's item is actually a footy story, and to strip a leading
   team name when normalising titles for dedupe. */
const AFL_NEWS_CLUBS = [
  "Adelaide Crows",
  "Brisbane Lions",
  "Carlton",
  "Collingwood",
  "Essendon",
  "Fremantle",
  "Geelong Cats",
  "Gold Coast Suns",
  "GWS Giants",
  "Hawthorn",
  "Melbourne",
  "North Melbourne",
  "Port Adelaide",
  "Richmond",
  "St Kilda",
  "Sydney Swans",
  "Tasmania Devils",
  "West Coast Eagles",
  "Western Bulldogs",
  "Adelaide",
  "Brisbane",
  "Geelong",
  "Gold Coast",
  "Sydney",
  "West Coast",
  "Magpies",
  "Bombers",
  "Dockers",
  "Kangaroos",
];

function isAflRelevant(c: NewsCandidate): boolean {
  const t = newsText(c);
  if (/\baflw?\b/i.test(t)) return true;
  const lower = t.toLowerCase();
  return AFL_NEWS_CLUBS.some((club) => lower.includes(club.toLowerCase()));
}

/* The 2026/27 Premier League clubs (all 20, from the season's own
   fixtures), plus the short forms headlines actually use. */
const EPL_HEADLINE_CLUBS = [
  "Arsenal",
  "Aston Villa",
  "Bournemouth",
  "Brentford",
  "Brighton",
  "Chelsea",
  "Coventry City",
  "Crystal Palace",
  "Everton",
  "Fulham",
  "Hull City",
  "Ipswich Town",
  "Leeds United",
  "Liverpool",
  "Manchester City",
  "Manchester United",
  "Newcastle United",
  "Nottingham Forest",
  "Sunderland",
  "Tottenham Hotspur",
  "Man City",
  "Man Utd",
  "Man United",
  "Spurs",
];

async function fetchNewsFeed(def: NewsFeedDef): Promise<NewsCandidate[]> {
  const res = await fetch(def.feedUrl, {
    headers: { "user-agent": NEWS_UA },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`News feed unavailable (HTTP ${res.status})`);
  const xml = await res.text();
  const blocks = xml.split(/<item[\s>]/).slice(1);
  const out: NewsCandidate[] = [];
  for (const block of blocks) {
    const title = tagText(block, "title");
    const link = tagText(block, "link");
    if (!title || !link || !link.startsWith("http")) continue;
    let host = "";
    try {
      host = new URL(link).hostname;
    } catch {
      continue;
    }
    /* Filter 1 (domain half): the link must sit on the source's own
       domain — an allowlisted feed pointing elsewhere is dropped. */
    if (!def.hosts.some((h) => host === h || host.endsWith(`.${h}`))) continue;
    const pubRaw = tagText(block, "pubDate");
    const published = pubRaw ? new Date(pubRaw) : null;
    if (!published || Number.isNaN(published.getTime())) continue;
    const descRaw = tagText(block, "description") ?? "";
    const excerpt = decodeEntities(descRaw.replace(/<[^>]+>/g, " "))
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 220);
    const thumb =
      block.match(/<media:thumbnail[^>]*\burl="([^"]+)"/) ??
      block.match(/<media:content[^>]*\burl="([^"]+)"/) ??
      block.match(/<enclosure[^>]*\burl="([^"]+)"[^>]*\btype="image\//);
    const thumbUrl = thumb?.[1] ? decodeEntities(thumb[1]) : null;
    out.push({
      headline: title,
      excerpt,
      url: link,
      sourceName: def.sourceName,
      tier: def.tier,
      publishedAt: published,
      imageUrl: thumbUrl && thumbUrl.startsWith("http") ? thumbUrl : null,
    });
  }
  return def.aflRelevantOnly ? out.filter(isAflRelevant) : out;
}

async function fetchAllFeeds(defs: NewsFeedDef[]): Promise<NewsCandidate[]> {
  const lists = await Promise.all(defs.map((d) => fetchNewsFeed(d).catch(() => [] as NewsCandidate[])));
  return lists.flat();
}

/* BBL news is official RSS only. cricket.com.au publishes no RSS
   feed and its news listing pages are NOT scraped — that scraper
   was removed in the 2026-12-07 legal audit. (ESPNcricinfo stays
   allowlisted and is still fetched, but its CDN currently refuses
   this fetcher outright — Akamai "Access Denied" — so its stories
   drop at the readability scan until that changes.) */
function newsText(c: NewsCandidate): string {
  return `${c.headline} ${c.excerpt}`;
}

function isBblNews(c: NewsCandidate): boolean {
  /* WBBL stories are not BBL stories — the women's league is named
     in the headline or, on cricket.com.au, in the story URL itself
     (a WBBL farewell can headline as a "Big Bash career"). */
  if (/wbbl/i.test(c.url)) return false;
  const t = newsText(c);
  if (/wbbl|women's big bash/i.test(t)) return false;
  if (/\bbbl\b/i.test(t) || /big bash/i.test(t)) return true;
  return BBL_TEAM_NAMES.some((name) => t.includes(name));
}

function isEplNews(c: NewsCandidate): boolean {
  if (/premier league/i.test(newsText(c))) return true;
  const headline = c.headline.toLowerCase();
  return EPL_HEADLINE_CLUBS.some((club) => headline.includes(club.toLowerCase()));
}

/* NFL / American football — never in this app, under any pill. The
   app covers AFL, AFLW, BBL and EPL only, and American football is
   not Australian rules: an ESPN AFL-wire item about the Buffalo
   Bills once filed under AFL because the AFL pool trusted its feed
   blindly. This guard matches the league's own markers, an /nfl/
   story URL, and every NFL franchise's full name. Full names only
   for the franchises, because bare nicknames collide with
   Australian clubs (Eagles, Giants, Lions and Saints are AFL clubs
   too); "Bills" and "Patriots" are matched bare because no club in
   any covered sport carries either name. The guard is applied to
   every sport's candidate pool in gatherNewsCandidates and again
   at read time in getNews, so a story already sitting in the cache
   can never render under any pill either. */
const NFL_TEAM_NAMES = [
  "Arizona Cardinals",
  "Atlanta Falcons",
  "Baltimore Ravens",
  "Buffalo Bills",
  "Carolina Panthers",
  "Chicago Bears",
  "Cincinnati Bengals",
  "Cleveland Browns",
  "Dallas Cowboys",
  "Denver Broncos",
  "Detroit Lions",
  "Green Bay Packers",
  "Houston Texans",
  "Indianapolis Colts",
  "Jacksonville Jaguars",
  "Kansas City Chiefs",
  "Las Vegas Raiders",
  "Los Angeles Chargers",
  "Los Angeles Rams",
  "Miami Dolphins",
  "Minnesota Vikings",
  "New England Patriots",
  "New Orleans Saints",
  "New York Giants",
  "New York Jets",
  "Philadelphia Eagles",
  "Pittsburgh Steelers",
  "San Francisco 49ers",
  "Seattle Seahawks",
  "Tampa Bay Buccaneers",
  "Tennessee Titans",
  "Washington Commanders",
];

const NFL_TEXT_RE =
  /\bnfl\b|national football league|super bowl|american football|\bquarterback\b|\bbills\b|\bpatriots\b/i;

function isNflNewsText(text: string, url: string): boolean {
  if (/\/nfl\//i.test(url)) return true;
  if (NFL_TEXT_RE.test(text)) return true;
  const lower = text.toLowerCase();
  return NFL_TEAM_NAMES.some((name) => lower.includes(name));
}

function isNflNews(c: NewsCandidate): boolean {
  return isNflNewsText(newsText(c), c.url);
}

async function gatherNewsCandidates(key: NewsKey): Promise<NewsCandidate[]> {
  let pool: NewsCandidate[] = [];
  if (key === "afl" || key === "aflw") {
    const items = await fetchAllFeeds(AFL_NEWS_FEEDS);
    pool = items
      /* ESPN's AFL wire is a mixed feed: an item from it only files
         under AFL/AFLW when it actually carries an AFL marker (the
         league's name or an AFL club — isAflRelevant). That is
         what stops an NFL story riding the AFL wire into the AFL
         pill. The Tier 2 indie feeds are AFL-dedicated (or already
         relevance-filtered at fetch), so they are not held to it. */
      .filter((c) => c.sourceName !== "ESPN" || isAflRelevant(c))
      .filter((c) => (/\baflw\b/i.test(newsText(c)) ? "aflw" : "afl") === key);
  } else if (key === "bbl") {
    /* Official RSS feeds only — cricket.com.au's news pages are no
       longer scraped for headlines (legal audit 2026-12-07). */
    pool = (await fetchAllFeeds(BBL_NEWS_FEEDS)).filter(isBblNews);
  } else {
    pool = (await fetchAllFeeds(EPL_NEWS_FEEDS)).filter(isEplNews);
  }
  /* No NFL, ever, under any pill — American football is not
     classified as AFL, AFLW, BBL or EPL. Applied to every
     sport's pool, whatever its source feed carried. */
  pool = pool.filter((c) => !isNflNews(c));
  const now = Date.now();
  const seenUrls = new Set<string>();
  const seenHeadlines = new Set<string>();
  return pool
    .filter((c) => {
      const age = now - c.publishedAt.getTime();
      if (age < -3600 * 1000 || age > NEWS_MAX_AGE_MS) return false;
      const headlineKey = c.headline.trim().toLowerCase();
      if (seenUrls.has(c.url) || seenHeadlines.has(headlineKey)) return false;
      seenUrls.add(c.url);
      seenHeadlines.add(headlineKey);
      return true;
    })
    .sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());
}

/* Filter 2 — paywall check on the link and headline. */
const PAYWALL_RE = /subscribe|premium|\/code\/|members-only|member-only|sign-in|signin|paywall/i;

function passesPaywallCheck(c: NewsCandidate): boolean {
  return !PAYWALL_RE.test(c.url) && !PAYWALL_RE.test(c.headline);
}

/* Filter 3 — readability scan of the article page itself. */
async function passesReadabilityCheck(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, {
      headers: { "user-agent": NEWS_UA },
      signal: AbortSignal.timeout(12000),
      redirect: "follow",
    });
    if (!res.ok) return false;
    const html = await res.text();
    const text = html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ");
    if (/subscribe to continue reading/i.test(text)) return false;
    return text.split(" ").filter(Boolean).length >= 200;
  } catch {
    return false;
  }
}

/* Filter 4 — dedupe. Titles are normalised (lowercase, punctuation
   stripped, a leading team name stripped) and URLs canonicalised
   (tracking parameters and any trailing slash removed). A story
   whose normalised title OR canonical URL matches one already saved
   in the last 6 hours is a duplicate and is skipped; the EARLIEST
   published version is the one kept, so the fastest source — usually
   the Tier 2 indie — wins and the same story never shows twice. */
const NEWS_DEDUPE_WINDOW_MS = 6 * 3600 * 1000;

const NEWS_TEAM_NAMES_NORMALIZED = [...AFL_NEWS_CLUBS, ...BBL_TEAM_NAMES, ...EPL_HEADLINE_CLUBS]
  .map((name) =>
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim(),
  )
  .filter(Boolean)
  .sort((a, b) => b.length - a.length);

function normalizeNewsTitle(headline: string): string {
  let t = headline
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  for (const team of NEWS_TEAM_NAMES_NORMALIZED) {
    if (t === team) return "";
    if (t.startsWith(`${team} `)) {
      t = t.slice(team.length).trim();
      break;
    }
  }
  return t;
}

function canonicalNewsUrl(raw: string): string {
  try {
    const u = new URL(raw);
    u.hostname = u.hostname.toLowerCase().replace(/^www\./, "");
    u.hash = "";
    for (const key of [...u.searchParams.keys()]) {
      if (/^(utm_|fbclid$|gclid$|mc_|ref$|source$|cmpid$|icid$)/i.test(key)) u.searchParams.delete(key);
    }
    const path = u.pathname.replace(/\/+$/, "") || "/";
    const qs = u.searchParams.toString();
    return `${u.protocol}//${u.hostname}${path}${qs ? `?${qs}` : ""}`;
  } catch {
    return raw.trim().toLowerCase();
  }
}

/* News cards show the publisher's headline and a short snippet
   only (legal audit 2026-12-07): the AI team tag and "why this
   matters" line that used to be generated per story are gone —
   a card is headline, snippet, source name, time and the link to
   the original article, nothing more. */

/* News cards are text-only (2026-12-07): feed thumbnails are
   no longer copied into blob storage, so every newly refreshed story
   is saved with no image. The publisher thumbnails copied in before
   the switch were deleted from blob storage by purgeNewsThumbnails
   (the purge was confirmed on 2026-12-07), which also cleared the
   image_blob_key on the cached rows it belonged to — the story rows
   themselves (headline, excerpt, source, URL, team tag, why-matters)
   are untouched. */
async function storeNewsImage(_ctx: Ctx, _key: NewsKey, _c: NewsCandidate): Promise<string | null> {
  return null;
}

async function refreshOneNewsSport(
  ctx: Ctx,
  key: NewsKey,
  cycleAt?: Date,
): Promise<"updated" | "failed"> {
  try {
    const gathered = await gatherNewsCandidates(key);
    /* Dedupe (filter 4): drop anything whose normalised title or
       canonical URL matches a story saved under ANOTHER sport in
       the last 6 hours (this sport's own rows are excluded — the
       refresh replaces them, and a story still current in this
       sport's feeds must survive being re-saved), then dedupe the
       batch itself, earliest published first, so the fastest
       source wins. */
    const db0 = ctx.db<typeof schema>();
    const recentRows = await db0.select().from(schema.newsItems);
    const cutoff = Date.now() - NEWS_DEDUPE_WINDOW_MS;
    const seenTitles = new Set<string>();
    const seenUrls = new Set<string>();
    for (const r of recentRows) {
      if (r.sportKey === key) continue;
      if (r.fetchedAt.getTime() < cutoff) continue;
      const nt = normalizeNewsTitle(r.headline);
      if (nt) seenTitles.add(nt);
      seenUrls.add(canonicalNewsUrl(r.url));
    }
    const pool: NewsCandidate[] = [];
    for (const c of [...gathered].sort((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime())) {
      const nt = normalizeNewsTitle(c.headline);
      const cu = canonicalNewsUrl(c.url);
      if ((nt && seenTitles.has(nt)) || seenUrls.has(cu)) continue;
      if (nt) seenTitles.add(nt);
      seenUrls.add(cu);
      pool.push(c);
    }
    pool.sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());
    const scanned = pool.filter(passesPaywallCheck).slice(0, NEWS_SCAN_LIMIT);
    const kept: NewsCandidate[] = [];
    for (let i = 0; i < scanned.length && kept.length < NEWS_PER_SPORT; i += 4) {
      const batch = scanned.slice(i, i + 4);
      const oks = await Promise.all(batch.map((c) => passesReadabilityCheck(c.url)));
      batch.forEach((c, j) => {
        if (oks[j] && kept.length < NEWS_PER_SPORT) kept.push(c);
      });
    }
    if (kept.length === 0) return "failed";
    const imageKeys = await Promise.all(kept.map((c) => storeNewsImage(ctx, key, c)));
    const db = ctx.db<typeof schema>();
    /* Shared stamp only when driven by the manual combined refresh
       (refreshAllCaches); the scheduled hourly refreshNews stamps
       each sport's stories with their own refresh time. */
    const now = cycleAt ?? new Date();
    const statements: BatchItem<"sqlite">[] = [
      db.delete(schema.newsItems).where(eq(schema.newsItems.sportKey, key)),
    ];
    kept.forEach((c, i) => {
      statements.push(
        db.insert(schema.newsItems).values({
          sportKey: key,
          tier: c.tier,
          headline: c.headline,
          excerpt: truncateSnippet(c.excerpt),
          imageBlobKey: imageKeys[i] ?? null,
          sourceName: c.sourceName,
          url: c.url,
          publishedAt: c.publishedAt,
          teamTag: null,
          whyMatters: null,
          fetchedAt: now,
        }),
      );
    });
    const [first, ...rest] = statements;
    if (first) await db.batch([first, ...rest]);
    return "updated";
  } catch {
    /* the last cached stories (if any) stay in place */
    return "failed";
  }
}


/* ------------------------------------------------------------------ */
/* Live radio — ONE station only: ABC Sport, on the ABC's official   */
/* stream, played direct from the broadcaster to the listener's      */
/* device. Nothing is hosted, stored, re-hosted, recorded or cached  */
/* as audio here, no station ads are stripped, and no app or sponsor */
/* audio is ever laid over it. The station is credited by name with  */
/* a link to the ABC's own website, and geo-blocking is the ABC's    */
/* own — never bypassed. The other three launch stations were      */
/* removed in the 2026-12-07 legal audit (see the audit note in      */
/* the standings section). The Radio Browser API is used             */
/* server-side only, as a directory to confirm the official stream   */
/* URL; the app itself never calls it, and the resolved list is      */
/* cached in memory for a day with the verified stream as fallback.  */
/* ABC Sport: AAC+ 56 kbps Icecast over HTTPS                          */
/* (abc.streamguys1.com/live/sport), verified live 2026-12-07.       */
/* ------------------------------------------------------------------ */

const RADIO_BROWSER_BASE = "https://de1.api.radio-browser.info/json";
const RADIO_UA = "ChipKickMedia/1.0 (radio; contact info@heatstreet.com.au)";

const radioStationShape = z.object({
  id: z.string(),
  name: z.string(),
  covers: z.string(),
  streamUrl: z.string(),
  logoUrl: z.string().nullable(),
  bitrate: z.number().nullable(),
  isHls: z.boolean(),
  websiteUrl: z.string(),
});

type RadioStation = z.infer<typeof radioStationShape>;

const ABC_SPORT_STATION: RadioStation = {
  id: "abc-sport",
  name: "ABC Sport",
  covers: "AFL, AFLW, BBL, cricket — ad-free",
  streamUrl: "https://abc.streamguys1.com/live/sport/icecast.audio",
  logoUrl:
    "https://live-production.wcms.abc-cdn.net.au/0e4716af37e3f3b3195240a06d4a1409?impolicy=wcms_crop_resize&cropH=1500&cropW=1500&xPos=0&yPos=0&width=862&height=862",
  bitrate: 56,
  isHls: false,
  websiteUrl: "https://www.abc.net.au/listen",
};

let radioCache: { station: RadioStation; at: number } | null = null;
const RADIO_CACHE_MS = 24 * 60 * 60 * 1000;

async function resolveRadioStations(): Promise<RadioStation[]> {
  if (radioCache && Date.now() - radioCache.at < RADIO_CACHE_MS) return [radioCache.station];
  let station = ABC_SPORT_STATION;
  try {
    const res = await fetch(
      `${RADIO_BROWSER_BASE}/stations/byname/${encodeURIComponent("ABC Sport")}`,
      { headers: { "user-agent": RADIO_UA }, signal: AbortSignal.timeout(12000) },
    );
    if (res.ok) {
      const rows = (await res.json()) as Array<{
        name?: unknown;
        url_resolved?: unknown;
        favicon?: unknown;
        bitrate?: unknown;
        lastcheckok?: unknown;
      }>;
      /* Only the ABC's own listing counts, and only a stream the
         directory reports working; anything else keeps the
         verified fallback. */
      const usable = rows.filter(
        (r) =>
          r.name === "ABC Sport" &&
          typeof r.url_resolved === "string" &&
          r.url_resolved.startsWith("https://") &&
          r.lastcheckok !== 0,
      );
      const best = usable[0];
      if (best && typeof best.url_resolved === "string") {
        station = {
          ...station,
          streamUrl: best.url_resolved,
          logoUrl:
            typeof best.favicon === "string" && best.favicon.startsWith("http")
              ? best.favicon
              : station.logoUrl,
          bitrate:
            typeof best.bitrate === "number" && best.bitrate > 0 ? best.bitrate : station.bitrate,
          isHls: best.url_resolved.includes(".m3u8"),
        };
      }
    }
  } catch {
    /* directory unreachable — the verified fallback stands */
  }
  radioCache = { station, at: Date.now() };
  return [station];
}

export const Actions = {
  listArticles: defineAction({
    description:
      "Lists the current in-house (ChipKickMedia-written) articles for the Home feed, newest first. All in-house articles were removed on 2026-12-07 at the owner's request, so this returns an empty list — Home shows only the official external news (getNews). An optional sportSlug filters to one sport.",
    request: z.object({
      sportSlug: z.string().optional(),
      limit: z.number().int().positive().max(100).default(50),
    }),
    response: z.object({ articles: z.array(articleShape) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      if (args.sportSlug && args.sportSlug !== "top-news" && !FEED_SPORTS.includes(args.sportSlug)) {
        return { articles: [] };
      }
      const rows: ArticleRow[] = await db
        .select()
        .from(schema.articles)
        .where(inArray(schema.articles.sportSlug, FEED_SPORTS))
        .orderBy(desc(schema.articles.publishedAt));
      const { current } = partitionByFreshness(rows);
      const filtered =
        args.sportSlug && args.sportSlug !== "top-news"
          ? current.filter((row) => row.sportSlug === args.sportSlug)
          : current;
      return { articles: filtered.slice(0, args.limit).map(toArticle) };
    },
  }),

  listArchivedArticles: defineAction({
    description:
      "Lists archived in-house (ChipKickMedia-written) articles, newest first, for the Archives view (grouped by sport, then by date). All in-house articles were removed on 2026-12-07 at the owner's request, so this returns an empty list and the Archives view shows its empty state. The external news cache is separate and untouched. An optional sportSlug filters the archive to one sport.",
    request: z.object({
      sportSlug: z.string().optional(),
      limit: z.number().int().positive().max(500).default(200),
    }),
    response: z.object({ articles: z.array(articleShape) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows: ArticleRow[] = await db
        .select()
        .from(schema.articles)
        .orderBy(desc(schema.articles.publishedAt));
      const aflRows = rows.filter((row) => FEED_SPORTS.includes(row.sportSlug));
      const nonAflRows = rows.filter((row) => !FEED_SPORTS.includes(row.sportSlug));
      const { archived: archivedAfl } = partitionByFreshness(aflRows);
      const archived = [...nonAflRows, ...archivedAfl].sort(
        (a, b) => b.publishedAt.getTime() - a.publishedAt.getTime(),
      );
      const filtered = args.sportSlug ? archived.filter((row) => row.sportSlug === args.sportSlug) : archived;
      return { articles: filtered.slice(0, args.limit).map(toArticle) };
    },
  }),

  getArticle: defineAction({
    description: "Gets one article by slug.",
    request: z.object({ slug: z.string().min(1) }),
    response: z.object({ article: articleShape.nullable() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.articles)
        .where(eq(schema.articles.slug, args.slug))
        .limit(1);
      const row = rows[0];
      return { article: row ? toArticle(row) : null };
    },
  }),

  removeInHouseArticles: defineAction({
    description:
      "Deletes every ChipKickMedia-written (in-house) article from the articles table — the seeded stories removed on 2026-12-07 at the owner's request — leaving only the official external news (the news_items cache is untouched). Idempotent: once the table is empty it removes nothing. Home then shows only the official external stories, or the caught-up state where a sport has none.",
    request: z.object({}),
    response: z.object({ removed: z.number(), remaining: z.number() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const before = await db.select().from(schema.articles);
      if (before.length > 0) {
        await db.delete(schema.articles);
        ctx.invalidateQueries();
      }
      const after = await db.select().from(schema.articles);
      return { removed: before.length - after.length, remaining: after.length };
    },
  }),


  getPodcastEpisodes: defineAction({
    description:
      "Fetches up to the 5 most recent episodes of a free podcast from its public RSS feed so the app can play them in-app; the full library stays on the show's own page.",
    request: z.object({
      showId: z.enum(podcastShowIds),
      limit: z.number().int().positive().max(5).default(5),
    }),
    response: z.object({ episodes: z.array(episodeShape) }),
    async handler(_ctx, args) {
      return { episodes: await fetchFeedEpisodes(args.showId, args.limit) };
    },
  }),

  getPodcastLatestEpisodes: defineAction({
    description:
      "Fetches the latest episode of several podcast shows in one call, for the new-episode indicator. A show whose feed fails is returned with a null episode instead of failing the whole call.",
    request: z.object({
      showIds: z.array(z.enum(podcastShowIds)).min(1).max(100),
    }),
    response: z.object({
      latest: z.array(z.object({ showId: z.string(), episode: episodeShape.nullable() })),
    }),
    async handler(_ctx, args) {
      const latest: Array<{ showId: string; episode: Episode | null }> = args.showIds.map(
        (showId) => ({ showId, episode: null }),
      );
      let next = 0;
      const workers = Array.from({ length: Math.min(6, args.showIds.length) }, async () => {
        while (next < args.showIds.length) {
          const i = next++;
          const showId = args.showIds[i];
          if (showId === undefined) break;
          try {
            const episodes = await fetchFeedEpisodes(showId, 1);
            const row = latest[i];
            if (row) row.episode = episodes[0] ?? null;
          } catch {
            /* a feed that fails simply has no latest episode */
          }
        }
      });
      await Promise.all(workers);
      return { latest };
    },
  }),

  getRadioStations: defineAction({
    description:
      "Returns the app's single live-radio station: ABC Sport, with the ABC's official stream URL, its logo and a link to the ABC's own website. The stream URL is confirmed server-side through the free Radio Browser API (used as a directory only) and cached for a day, with the build-time-verified ABC stream as fallback; the audio itself streams direct from the ABC to the listener's device and never passes through the server. The other three launch stations were removed in the 2026-12-07 legal audit.",
    request: z.object({}),
    response: z.object({ stations: z.array(radioStationShape) }),
    async handler() {
      return { stations: await resolveRadioStations() };
    },
  }),

  getStandings: defineAction({
    description:
      "Returns the four cached ladders (AFL 2026 final, AFLW 2026 final, BBL 2026/27 live, EPL 2026/27 live) for the Standings view and the feed's standings shortcut cards. Ladders are fetched server-side from Squiggle, the AFL API, Cricket Australia and — for the EPL — football-data.org when its API key is configured in the server environment, otherwise TheSportsDB's free public API, and cached on a daily 6am Adelaide schedule; any ladder missing from the cache or older than 36 hours is refreshed inline first as a fallback if the daily run missed. Each ladder returns its own fetchedAt as updatedAt, so last-updated shows when that ladder cache was last refreshed. A ladder that has never been fetched successfully comes back with no rows and a null updatedAt rather than failing the call.",
    request: z.object({}),
    response: z.object({ ladders: z.array(ladderShape) }),
    privileged: [contracts.getFootballDataKey],
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const cached = await db.select().from(schema.standings);
      const staleBefore = Date.now() - 36 * 3600 * 1000;
      let refreshed = false;
      let apiKey: string | null = null;
      let apiKeyResolved = false;
      for (const key of LADDER_KEYS) {
        const row = cached.find((r) => r.sportKey === key);
        if (!row || row.fetchedAt.getTime() < staleBefore) {
          if (!apiKeyResolved) {
            apiKey = await footballDataKey(ctx);
            apiKeyResolved = true;
          }
          if ((await refreshOneLadder(ctx, key, apiKey)) === "updated") refreshed = true;
        }
      }
      const rows = refreshed ? await db.select().from(schema.standings) : cached;
      const ladders = LADDER_KEYS.map((key) => {
        const row = rows.find((r) => r.sportKey === key);
        let parsed: StandingRow[] = [];
        if (row) {
          try {
            const raw: unknown = JSON.parse(row.rowsJson);
            if (Array.isArray(raw)) {
              /* Older cached rows predate the gd field and the
                 grouped-ladder fields (group / winPct / gb /
                 last10) — normalise so every row carries the full
                 shape. */
              parsed = (raw as StandingRow[]).map((r) => ({
                ...r,
                pct: r.pct ?? null,
                nrr: r.nrr ?? null,
                gd: r.gd ?? null,
                group: r.group ?? null,
                winPct: r.winPct ?? null,
                gb: r.gb ?? null,
                last10: r.last10 ?? null,
              }));
            }
          } catch {
            parsed = [];
          }
        }
        return {
          key,
          label: LADDER_META[key].label,
          officialUrl: LADDER_META[key].officialUrl,
          updatedAt: row ? row.fetchedAt.toISOString() : null,
          rows: parsed,
        };
      });
      return { ladders };
    },
  }),

  refreshStandings: defineAction({
    description:
      "Re-fetches all four ladders (AFL from Squiggle, AFLW from the AFL API, BBL from Cricket Australia, EPL from football-data.org or TheSportsDB) and updates the standings cache. Scheduled once a day at 6am Adelaide time (chipkickmedia-standings-daily) — EPL is the only ladder really moving right now, on weekly matchdays, not hourly; also available on demand. A ladder whose fetch fails keeps its last cached version and its older timestamp. Returns which ladders updated and which failed.",
    request: z.object({}),
    response: z.object({ updated: z.array(z.string()), failed: z.array(z.string()) }),
    privileged: [contracts.getFootballDataKey],
    async handler(ctx) {
      const updated: string[] = [];
      const failed: string[] = [];
      const apiKey = await footballDataKey(ctx);
      for (const key of LADDER_KEYS) {
        const result = await refreshOneLadder(ctx, key, apiKey);
        if (result === "updated") updated.push(key);
        else failed.push(key);
      }
      if (updated.length > 0) ctx.invalidateQueries();
      return { updated, failed };
    },
  }),

  getFixtures: defineAction({
    description:
      "Returns the four cached fixture sets (AFL 2027, AFLW, BBL 2026/27, EPL 2026/27) — each with its upcoming games and results — for the Fixtures view and the feed's Up Next cards. Fixtures are fetched server-side from Squiggle, the AFL API, Cricket Australia and — for the EPL — football-data.org when its API key is configured in the server environment, otherwise TheSportsDB's free public API, and cached on a twice-weekly Tuesday and Friday 6am Adelaide schedule; any set missing from the cache or older than 5 days is refreshed inline first as a fallback if a scheduled run missed. Each set returns its own fetchedAt as updatedAt, so last-updated shows when that fixtures cache was last refreshed. A set that has never been fetched successfully comes back with no games and a null updatedAt rather than failing the call.",
    request: z.object({}),
    response: z.object({ sets: z.array(fixtureSetShape) }),
    privileged: [contracts.getFootballDataKey],
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const cached = await db.select().from(schema.fixtures);
      const staleBefore = Date.now() - 5 * 24 * 3600 * 1000;
      let refreshed = false;
      let apiKey: string | null = null;
      let apiKeyResolved = false;
      for (const key of FIXTURE_KEYS) {
        const row = cached.find((r) => r.sportKey === key);
        if (!row || row.fetchedAt.getTime() < staleBefore) {
          if (!apiKeyResolved) {
            apiKey = await footballDataKey(ctx);
            apiKeyResolved = true;
          }
          if ((await refreshOneFixtureSet(ctx, key, apiKey)) === "updated") refreshed = true;
        }
      }
      const rows = refreshed ? await db.select().from(schema.fixtures) : cached;
      const sets = FIXTURE_KEYS.map((key) => {
        const row = rows.find((r) => r.sportKey === key);
        let parsed: FixtureData = { upcoming: [], results: [] };
        if (row) {
          try {
            const raw: unknown = JSON.parse(row.gamesJson);
            const rec = asRecord(raw);
            if (rec && Array.isArray(rec.upcoming) && Array.isArray(rec.results)) {
              parsed = rec as unknown as FixtureData;
            }
          } catch {
            parsed = { upcoming: [], results: [] };
          }
        }
        return {
          key,
          label: FIXTURE_META[key].label,
          updatedAt: row ? row.fetchedAt.toISOString() : null,
          upcoming: parsed.upcoming,
          results: parsed.results,
        };
      });
      return { sets };
    },
  }),

  refreshFixtures: defineAction({
    description:
      "Re-fetches all four fixture sets (AFL from Squiggle, AFLW from the AFL API, BBL from Cricket Australia, EPL from football-data.org or TheSportsDB) and updates the fixtures cache. Scheduled twice a week only — Tuesday and Friday at 6am Adelaide time (chipkickmedia-fixtures-tue-fri); also available on demand. No hourly fixtures refresh. A set whose fetch fails keeps its last cached version and its older timestamp. Returns which sets updated and which failed.",
    request: z.object({}),
    response: z.object({ updated: z.array(z.string()), failed: z.array(z.string()) }),
    privileged: [contracts.getFootballDataKey],
    async handler(ctx) {
      const updated: string[] = [];
      const failed: string[] = [];
      const apiKey = await footballDataKey(ctx);
      for (const key of FIXTURE_KEYS) {
        const result = await refreshOneFixtureSet(ctx, key, apiKey);
        if (result === "updated") updated.push(key);
        else failed.push(key);
      }
      if (updated.length > 0) ctx.invalidateQueries();
      return { updated, failed };
    },
  }),

  getNews: defineAction({
    description:
      "Returns the cached external news for the four feed sports (AFL, AFLW, BBL, EPL) — per sport, the latest free-to-read stories from the two allowlist tiers (Tier 1: ESPN, AFL.com.au, ESPNcricinfo, BBC Sport, The Guardian; Tier 2 independents: Footyology, The Footy Almanac, The Roar, Zero Hanger, Rookie Me Central, AFLRATINGS, Wisden, The Football Faithful, Football365, TEAMtalk, CaughtOffside, Planet Football, EPL Index, Football Whispers, Empire of the Kop, Arseblog, The Peoples Person, Spurs Web, Birmingham Live, Liverpool Echo, Manchester Evening News, plus The Mongrel Punt and The Cricketer while their bot walls drop them automatically), each with the publisher's headline and a snippet capped at 160 characters (cards are text-only — no thumbnails, headline + snippet + source + time + link only) and the link to the original article. Stories are fetched server-side on an hourly schedule and filtered for paywalls and readability, then deduped on normalised title and canonical URL against the last 6 hours (earliest version wins) before saving; any sport whose cache is missing or older than an hour is refreshed inline first. A sport with no cached stories comes back with an empty list rather than failing the call.",
    request: z.object({}),
    response: z.object({ sports: z.array(newsSportShape) }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      let all = await db.select().from(schema.newsItems);
      const staleBefore = Date.now() - 3600 * 1000;
      let refreshed = false;
      for (const key of NEWS_KEYS) {
        const items = all.filter((r) => r.sportKey === key);
        const newestFetch = items.reduce((m, r) => Math.max(m, r.fetchedAt.getTime()), 0);
        if (items.length === 0 || newestFetch < staleBefore) {
          if ((await refreshOneNewsSport(ctx, key)) === "updated") refreshed = true;
        }
      }
      if (refreshed) all = await db.select().from(schema.newsItems);
      const sports: z.infer<typeof newsSportShape>[] = [];
      for (const key of NEWS_KEYS) {
        const rows = all
          .filter((r) => r.sportKey === key)
          /* Read-time NFL guard: a story already sitting in the
             cache (saved before the classification fix, or slipped
             past a feed) never renders under any pill. The check
             covers the headline, excerpt, AI team tag and URL. */
          .filter((r) => !isNflNewsText(`${r.headline} ${r.excerpt}`, r.url))
          .sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());
        const items: z.infer<typeof newsItemShape>[] = [];
        for (const r of rows) {
          /* Text-only cards (2026-12-07): no blob URL is ever
             resolved or served for a news story — the stored
             publisher thumbnails were purged (purgeNewsThumbnails)
             and new stories are saved with no image key. */
          const imageUrl: string | null = null;
          items.push({
            id: r.id,
            tier: r.tier,
            headline: r.headline,
            excerpt: truncateSnippet(r.excerpt),
            imageUrl,
            sourceName: r.sourceName,
            url: r.url,
            publishedAt: r.publishedAt.toISOString(),
          });
        }
        sports.push({
          key,
          updatedAt:
            rows.length > 0
              ? new Date(Math.max(...rows.map((r) => r.fetchedAt.getTime()))).toISOString()
              : null,
          items,
        });
      }
      return { sports };
    },
  }),

  refreshNews: defineAction({
    description:
      "Re-fetches the external news for all four feed sports from both allowlist tiers (Tier 1: ESPN and AFL.com.au for AFL/AFLW, ESPNcricinfo and BBC Sport cricket for BBL, BBC Sport, The Guardian and ESPN for EPL; Tier 2 independents: The Mongrel Punt, Footyology, The Footy Almanac, The Roar, Zero Hanger, Rookie Me Central and AFLRATINGS for AFL/AFLW, Wisden, The Cricketer and The Roar cricket for BBL, The Football Faithful, Football365, TEAMtalk, CaughtOffside, Planet Football, EPL Index, Football Whispers, Empire of the Kop, Arseblog, The Peoples Person, Spurs Web, Birmingham Live, Liverpool Echo and Manchester Evening News for EPL), runs every candidate through the same allowlist, paywall and readability filters, dedupes on normalised title and canonical URL against the last 6 hours (earliest version wins), and replaces each sport's cached stories. Scheduled hourly (chipkickmedia-news-hourly); also available on demand. A sport whose refresh finds nothing keeps its last cached stories. Returns which sports updated and which failed.",
    request: z.object({}),
    response: z.object({ updated: z.array(z.string()), failed: z.array(z.string()) }),
    async handler(ctx) {
      const updated: string[] = [];
      const failed: string[] = [];
      for (const key of NEWS_KEYS) {
        const result = await refreshOneNewsSport(ctx, key);
        if (result === "updated") updated.push(key);
        else failed.push(key);
      }
      if (updated.length > 0) ctx.invalidateQueries();
      return { updated, failed };
    },
  }),

  purgeNewsThumbnails: defineAction({
    description:
      "Deletes the stored publisher news thumbnails from blob storage — the feed photos copied in before the 2026-12-07 text-only switch (AFL.com.au, Zero Hanger, cricket.com.au, CaughtOffside, TEAMtalk, Liverpool Echo, Manchester Evening News and others). A blob is deleted only if a cached news story references it or it is an image blob (news thumbnails are the only images this app ever stored); non-image blobs are never touched. The news_items rows themselves are kept intact — only their image_blob_key is cleared — so every cached story keeps its headline, excerpt, source name and article URL. With dryRun true it only reports what would be deleted. Idempotent: once purged it deletes nothing.",
    request: z.object({ dryRun: z.boolean().default(false) }),
    response: z.object({
      dryRun: z.boolean(),
      storiesKept: z.number(),
      referencedKeys: z.number(),
      blobsFound: z.number(),
      deleted: z.number(),
      deletedKeys: z.array(z.string()),
      keptBlobs: z.array(z.string()),
      rowsCleared: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.newsItems);
      const referenced = new Set<string>();
      for (const r of rows) if (r.imageBlobKey) referenced.add(r.imageBlobKey);
      const blobs = await ctx.blobs.list();
      /* News thumbnails are the only image blobs this app has ever
         stored (the app icon and the radio MP3s are build assets,
         not blobs), so the purge set is: every blob a cached story
         references, plus every image/* blob. Anything else is left
         exactly where it is and reported in keptBlobs. */
      const toDelete = blobs.filter(
        (b) => referenced.has(b.key) || b.contentType.startsWith("image/"),
      );
      const keptBlobs = blobs
        .filter((b) => !toDelete.includes(b))
        .map((b) => b.key);
      let rowsCleared = 0;
      if (!args.dryRun) {
        for (const b of toDelete) {
          await ctx.blobs.delete(b.key);
        }
        /* Referenced keys whose blob is already gone still get
           cleared from their rows, so no story points at a deleted
           (or never-served) thumbnail again. */
        const cleared = await db
          .update(schema.newsItems)
          .set({ imageBlobKey: null })
          .where(isNotNull(schema.newsItems.imageBlobKey))
          .returning({ id: schema.newsItems.id });
        rowsCleared = cleared.length;
        if (toDelete.length > 0 || rowsCleared > 0) ctx.invalidateQueries();
      }
      return {
        dryRun: args.dryRun,
        storiesKept: rows.length,
        referencedKeys: referenced.size,
        blobsFound: blobs.length,
        deleted: args.dryRun ? 0 : toDelete.length,
        deletedKeys: toDelete.map((b) => b.key),
        keptBlobs,
        rowsCleared,
      };
    },
  }),

  refreshAllCaches: defineAction({
    description:
      "Manual combined refresh only — no longer scheduled. Re-fetches every server-side cache in one pass — all four ladders (standings), all four fixture sets (fixtures) and the external news for all four sports — and stamps every row it writes with one shared time for that manual pass. The scheduled split is separate: fixtures Tue & Fri 6am (chipkickmedia-fixtures-tue-fri → refreshFixtures), ladder daily 6am (chipkickmedia-standings-daily → refreshStandings), news hourly (chipkickmedia-news-hourly → refreshNews), all Adelaide time, each cache keeping its own last-updated time. Also usable as a post-submit action so a newly published build populates every cache (including the EPL ladder and fixture list) in the production database, not just the sandbox. A fetch that fails keeps that cache's last good rows (and its older timestamp, so a partial failure is visible rather than hidden). Returns which caches updated and which failed, prefixed by cache (standings:afl, fixtures:epl, news:bbl, …).",
    request: z.object({}),
    response: z.object({ updated: z.array(z.string()), failed: z.array(z.string()) }),
    privileged: [contracts.getFootballDataKey],
    async handler(ctx) {
      const updated: string[] = [];
      const failed: string[] = [];
      /* One timestamp for a manual combined pass only: the
         scheduled split refreshes stamp each cache with its own
         time, so Home, Ladder and Fixtures each show when that
         specific cache was last refreshed. */
      const cycleAt = new Date();
      const apiKey = await footballDataKey(ctx);
      for (const key of LADDER_KEYS) {
        const result = await refreshOneLadder(ctx, key, apiKey, cycleAt);
        if (result === "updated") updated.push(`standings:${key}`);
        else failed.push(`standings:${key}`);
      }
      for (const key of FIXTURE_KEYS) {
        const result = await refreshOneFixtureSet(ctx, key, apiKey, cycleAt);
        if (result === "updated") updated.push(`fixtures:${key}`);
        else failed.push(`fixtures:${key}`);
      }
      for (const key of NEWS_KEYS) {
        const result = await refreshOneNewsSport(ctx, key, cycleAt);
        if (result === "updated") updated.push(`news:${key}`);
        else failed.push(`news:${key}`);
      }
      if (updated.length > 0) ctx.invalidateQueries();
      return { updated, failed };
    },
  }),
  requestInvoice: defineAction({
    description:
      "Sends a support invoice request to Heat Street Productions. A supporter who wants an invoice before paying via PayID submits their email (required, validated), an optional free-text amount and an optional message from the Support sheet; the request is emailed to the business contact (info@heatstreet.com.au) with the Melbourne date/time. No payment is taken, no payment details are collected or stored, and the requester's email is never stored in the database — only a one-way hash is kept, purely to enforce the one-request-per-email-per-hour limit. A filled honeypot field (bots only) is silently accepted without sending anything.",
    request: z.object({
      email: z.string().trim().email().max(254),
      amount: z.string().trim().max(60).optional(),
      message: z.string().trim().max(1000).optional(),
      /* Honeypot — a field only bots fill in. Humans never see it. */
      website: z.string().max(200).optional(),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      /* Honeypot tripped: pretend success, send nothing, record nothing. */
      if (args.website && args.website.trim() !== "") return { ok: true };
      const email = args.email.trim().toLowerCase();
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email));
      const emailHash = [...new Uint8Array(digest)]
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
      const db = ctx.db<typeof schema>();
      const hourAgo = new Date(Date.now() - 3600 * 1000);
      const recent = await db
        .select()
        .from(schema.invoiceRequests)
        .where(eq(schema.invoiceRequests.emailHash, emailHash));
      if (recent.some((r) => r.requestedAt.getTime() > hourAgo.getTime())) {
        throw new Error(
          "You've already sent an invoice request in the last hour — please wait a bit before sending another.",
        );
      }
      await db.insert(schema.invoiceRequests).values({ emailHash, requestedAt: new Date() });
      const melbourneWhen = new Intl.DateTimeFormat("en-AU", {
        timeZone: "Australia/Melbourne",
        weekday: "short",
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
      }).format(new Date());
      const amount = args.amount?.trim() ? args.amount.trim() : "(not given)";
      const message = args.message?.trim() ? args.message.trim() : "(none)";
      await ctx.agent.spawnTask(
        "Send one email for the ChipKickMedia app using the connected Gmail account. " +
          "To: info@heatstreet.com.au. Subject: ChipKickMedia — Support invoice request. " +
          "Body (exactly this information, plain and short):\n" +
          "A supporter has asked for an invoice via the ChipKickMedia Support sheet.\n\n" +
          `From (supporter's email): ${email}\n` +
          `Amount they want to support with: ${amount}\n` +
          `Message: ${message}\n` +
          `Requested: ${melbourneWhen} (Melbourne time)\n\n` +
          "They have not paid anything in the app. Reply to the supporter's email with an invoice; " +
          "payment is by PayID to info@heatstreet.com.au using the invoice number as the PayID reference. " +
          "Do not store the supporter's email anywhere else, and do not add them to any list.",
      );
      return { ok: true };
    },
  }),

  scrapLeagueData: defineAction({
    description:
      "One-off cleanup from the 2026-12-07 legal audit: deletes every cached row for the scrapped NBA league (standings, fixtures and news_items rows with sport_key 'nba') so no NBA data lingers in the caches now that the league — whose only source was ESPN's unofficial site API — has been removed from the app. Touches no other sport's rows. Idempotent: once the NBA rows are gone it deletes nothing.",
    request: z.object({}),
    response: z.object({
      standingsDeleted: z.number(),
      fixturesDeleted: z.number(),
      newsDeleted: z.number(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const s = await db
        .delete(schema.standings)
        .where(eq(schema.standings.sportKey, "nba"))
        .returning({ id: schema.standings.id });
      const f = await db
        .delete(schema.fixtures)
        .where(eq(schema.fixtures.sportKey, "nba"))
        .returning({ id: schema.fixtures.id });
      const n = await db
        .delete(schema.newsItems)
        .where(eq(schema.newsItems.sportKey, "nba"))
        .returning({ id: schema.newsItems.id });
      if (s.length + f.length + n.length > 0) ctx.invalidateQueries();
      return { standingsDeleted: s.length, fixturesDeleted: f.length, newsDeleted: n.length };
    },
  }),
} satisfies ActionsModule;
