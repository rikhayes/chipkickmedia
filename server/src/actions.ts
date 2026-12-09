// Actions for ChipKickMedia EPL — Layered Accuracy System.
//
// No single API is trusted on its own. Every refresh runs through five layers
// before anything the user sees is allowed to change:
//
//   Layer 1 — Primary source: football-data.org v4 (season-pinned 2026) when
//             a key is stored for this app; otherwise TheSportsDB
//             round-by-round feed as the working primary. The source that
//             actually supplied the data is always recorded and shown.
//   Layer 2 — Independent cross-check: the league table is recomputed from
//             the fixture results by a separate calculation and compared
//             row-by-row against the standings that will be published.
//             When an API-Football key is stored, API-Football is also
//             fetched and its team set / fixture count compared.
//   Layer 3 — Official arbiter: the team set must exactly match the
//             official 2026-27 Premier League twenty as published on
//             premierleague.com (Coventry City, Hull City and Ipswich Town
//             promoted; West Ham United, Burnley and Wolverhampton
//             Wanderers relegated and must not appear).
//   Layer 4 — Fail-closed guards: 380 fixtures, 10 per matchday, rounds
//             1-38, 20 teams, 20 standings rows, Pts = 3W + D,
//             P = W + D + L, GD = GF - GA. If ANY critical check fails the
//             cache is NOT overwritten — the last verified data stays live
//             and is flagged stale/blocked.
//   Layer 5 — Visible freshness: every read carries the last verified time,
//             the primary source and the cross-check source, and the full
//             check list is exposed via getAccuracyStatus for the
//             Accuracy tab.
//
// News remains RSS-only (BBC Sport, The Guardian, Sky Sports), spoiler-free.

import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { asc, desc, eq } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as schema from "./schema";

const TSDB = "https://www.thesportsdb.com/api/v1/json/123";
const DEFAULT_TEAM = "Aston Villa";
const SEASON_YEAR = 2026; // football-data.org / API-Football season pin: 2026 = 2026-27

// ---------------------------------------------------------------------------
// Leagues — the app is multi-league now. Every cache table carries a league
// column and every read / publish / accuracy run is scoped to one league, so
// adding a league means adding one config entry here (plus its news feeds
// and club list) and nothing else. Premier League stays first / default.
//   Premier League: TheSportsDB 4328, 20 clubs, 38 rounds x 10 = 380 fixtures
//   Championship:   TheSportsDB 4329, 24 clubs, 46 rounds x 12 = 552 fixtures
// ---------------------------------------------------------------------------

export type LeagueId = "premier-league";

interface LeagueConfig {
  id: LeagueId;
  label: string;
  tsdbId: string;
  rounds: number;
  perRound: number;
  teamCount: number;
  totalFixtures: number;
  newsFeeds: { source: string; url: string }[];
  clubTerms: string[];
  officialTeams: readonly string[];
  officialSource: string;
  zoneForRank: (rank: number) => string;
}

const PL_NEWS_FEEDS: { source: string; url: string }[] = [
  { source: "BBC Sport", url: "https://feeds.bbci.co.uk/sport/football/premier-league/rss.xml" },
  { source: "The Guardian", url: "https://www.theguardian.com/football/premierleague/rss" },
  { source: "Sky Sports", url: "https://www.skysports.com/rss/11661" },
];

// Premier League only — Championship removed 2026-12-09 per owner request.

// --- Official 2026-27 twenty (premierleague.com, verified) -----------------
export const OFFICIAL_TEAMS_DISPLAY = [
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
] as const;

const RELEGATED_DISPLAY = ["West Ham United", "Burnley", "Wolverhampton Wanderers"];

const PL_CLUB_TERMS = [
  "premier league", "arsenal", "aston villa", "bournemouth", "brentford",
  "brighton", "chelsea", "coventry", "crystal palace", "everton", "fulham",
  "hull", "ipswich", "leeds", "liverpool", "manchester city", "man city",
  "manchester united", "man utd", "newcastle", "nottingham forest",
  "sunderland", "tottenham", "spurs",
];

export const LEAGUES: LeagueConfig[] = [
  {
    id: "premier-league",
    label: "Premier League",
    tsdbId: "4328",
    rounds: 38,
    perRound: 10,
    teamCount: 20,
    totalFixtures: 380,
    newsFeeds: PL_NEWS_FEEDS,
    clubTerms: PL_CLUB_TERMS,
    officialTeams: OFFICIAL_TEAMS_DISPLAY,
    officialSource: "premierleague.com — official 2026-27 club list",
    zoneForRank: (rank) =>
      rank <= 4
        ? "Promotion - Champions League (League phase)"
        : rank === 5
          ? "Promotion - Europa League (League phase)"
          : rank >= 18
            ? "Relegation - Championship"
            : "",
  },
];

function leagueConfig(id: string): LeagueConfig {
  return LEAGUES.find((l) => l.id === id) ?? (LEAGUES[0] as LeagueConfig);
}

function normalizeTeam(name: string): string {
  let n = name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\b(fc|afc)\b/g, " ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const aliases: Record<string, string> = {
    "brighton and hove albion": "brighton",
    "tottenham hotspur": "tottenham",
    "wolverhampton wanderers": "wolves",
    "west ham united": "west ham",
    "afc bournemouth": "bournemouth",
    "bournemouth": "bournemouth",
  };
  if (aliases[n]) n = aliases[n] as string;
  return n;
}

const RELEGATED_KEYS = new Set(RELEGATED_DISPLAY.map((t) => normalizeTeam(t)));

// ---------------------------------------------------------------------------
// Fetch helpers
// ---------------------------------------------------------------------------

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, { headers: { "User-Agent": "ChipKickMedia EPL (news reader)" } });
  if (!res.ok) throw new Error(`Fetch failed (${res.status}) for ${url}`);
  return res.text();
}

async function fetchJson<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(url, {
    headers: { "User-Agent": "ChipKickMedia EPL (news reader)", ...headers },
  });
  if (!res.ok) throw new Error(`Fetch failed (${res.status}) for ${url}`);
  return (await res.json()) as T;
}

// API keys for the external layers are never read from the environment in
// action code (the runtime forbids it) and never live in source. They are
// looked up from the settings table, where a key can be placed out-of-band
// by the app owner; when no key is stored the layer is reported honestly as
// "not set" and the fallback path runs. See DATA-PLAN.md.
async function configuredKeys(db: Db): Promise<{ fd: string; af: string }> {
  const all = await getAllSettings(db);
  return {
    fd: (all.get("api_key_football_data") ?? "").trim(),
    af: (all.get("api_key_api_football") ?? "").trim(),
  };
}

// ---------------------------------------------------------------------------
// News (RSS, unchanged house rules)
// ---------------------------------------------------------------------------

function decodeEntities(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&");
}

function stripHtml(s: string): string {
  return decodeEntities(s).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

function tagText(block: string, tag: string): string {
  const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`));
  return m?.[1] ? decodeEntities(m[1]).trim() : "";
}

const SCORELINE = /\b\d{1,2}\s*[-–—]\s*\d{1,2}\b/;
const RESULT_VERB =
  /\b(beats?|beaten|defeat(s|ed)?|thrash\w*|hammer\w*|edged?\s+(past|out)|victory\s+over|loss\s+to|sinks?|stuns?|crush\w*|rout\w*|comeback\s+win)\b/i;

function isSpoiler(headline: string): boolean {
  return SCORELINE.test(headline) || RESULT_VERB.test(headline);
}

const OTHER_COMPETITION =
  /\b(champions league|europa league|conference league|fa cup|carabao cup|league cup|efl cup|championship|league one|league two|women's super league|world cup|european championship)\b/i;

function cleanSnippet(raw: string): string {
  let s = stripHtml(raw);
  const m = s.match(SCORELINE);
  if (m?.index !== undefined) s = s.slice(0, m.index).trim();
  if (s.length > 160) {
    const cut = s.slice(0, 160);
    const lastSpace = cut.lastIndexOf(" ");
    s = `${(lastSpace > 80 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
  }
  return s;
}

interface RawArticle {
  headline: string;
  snippet: string;
  source: string;
  url: string;
  publishedAt: number;
}

function parseFeed(xml: string, source: string, league: LeagueConfig): RawArticle[] {
  const out: RawArticle[] = [];
  const blocks = xml.split(/<item[\s>]/).slice(1);
  for (const block of blocks) {
    const headline = stripHtml(tagText(block, "title"));
    const url = tagText(block, "link");
    const dateRaw = tagText(block, "pubDate") || tagText(block, "dc:date");
    const publishedAt = Date.parse(dateRaw);
    if (!headline || !url || Number.isNaN(publishedAt)) continue;
    if (isSpoiler(headline)) continue;
    const rawDescription = tagText(block, "description");
    if (
      league.id === "premier-league" &&
      (OTHER_COMPETITION.test(headline) || OTHER_COMPETITION.test(stripHtml(rawDescription)))
    ) {
      continue;
    }
    out.push({ headline, snippet: cleanSnippet(rawDescription), source, url, publishedAt });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Transfers — three lists that are never mixed.
//
//   Transfer News — confirmed / factual only: items from the allowlisted
//     feeds whose wording reports a done or agreed move (signs, joins,
//     completes, deal agreed…), plus BBC Sport's dedicated transfers feed.
//     Anything with rumour wording is excluded here, without exception.
//   Rumours — BBC Sport's Football Gossip roundup, Sky Sports' Paper Talk,
//     and allowlisted-feed items with explicit rumour wording. Every item
//     carries who reported it and is labelled RUMOUR in the client; it is
//     never presented as fact.
//   Completed Transfers — done deals parsed line by line from BBC Sport's
//     own done-deals articles: "Player [From - To] Fee" lines under a date
//     heading, Premier League section only. A line that doesn't parse is
//     dropped; a fee BBC didn't print stays blank and the client says so.
//     Nothing is invented — no deals, no fees, no dates.
// ---------------------------------------------------------------------------

const BBC_TRANSFERS_FEED = {
  source: "BBC Sport",
  url: "https://feeds.bbci.co.uk/sport/football/transfers/rss.xml",
};
const BBC_GOSSIP_FEED = {
  source: "BBC Sport",
  url: "https://feeds.bbci.co.uk/sport/football/gossip/rss.xml",
};
const SKY_GENERAL_FEED = { source: "Sky Sports", url: "https://www.skysports.com/rss/12040" };

function mentionsLeagueClub(text: string, league: LeagueConfig): boolean {
  const t = text.toLowerCase();
  return league.clubTerms.some((term) => t.includes(term));
}

// Search terms for the News team filter: the full club name plus the short
// forms fans and headlines actually use. Stripped suffix forms (United,
// City, Town…) are only added when what remains is distinctive —
// "Manchester" and "Sheffield" alone are shared by two clubs each, so
// those teams match on their full name (plus curated short forms) only.
const TEAM_TERM_SPECIALS: Record<string, string[]> = {
  "wolverhampton wanderers": ["wolves", "wolverhampton"],
  "west bromwich albion": ["west brom", "west bromwich"],
  "queens park rangers": ["qpr"],
  "manchester city": ["man city"],
  "manchester united": ["man utd", "man united"],
  "tottenham hotspur": ["spurs", "tottenham"],
  "brighton": ["brighton"],
  "brighton & hove albion": ["brighton"],
};
const AMBIGUOUS_STRIPPED = new Set(["manchester", "sheffield", "rangers"]);

export function teamSearchTerms(team: string): string[] {
  const base = team.toLowerCase().trim();
  const terms = new Set<string>([base]);
  for (const extra of TEAM_TERM_SPECIALS[base] ?? []) terms.add(extra);
  const stripped = base
    .replace(/\b(north end)\b/g, " ")
    .replace(/\b(united|city|town|rovers|wanderers|albion|athletic|county|hotspur)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (stripped.length >= 4 && stripped !== base && !AMBIGUOUS_STRIPPED.has(stripped)) {
    terms.add(stripped);
  }
  return [...terms];
}

export function mentionsTeam(text: string, team: string): boolean {
  const t = text.toLowerCase();
  return teamSearchTerms(team).some((term) => t.includes(term));
}

// Loose RSS parse for the transfer feeds: headline/url/date required, the
// News spoiler guard still applies, but the other-competition filter does
// not (a signing from a Champions League club is still a transfer story).
function parseFeedLoose(xml: string, source: string): RawArticle[] {
  const out: RawArticle[] = [];
  const blocks = xml.split(/<item[\s>]/).slice(1);
  for (const block of blocks) {
    const headline = stripHtml(tagText(block, "title"));
    const url = tagText(block, "link");
    const dateRaw = tagText(block, "pubDate") || tagText(block, "dc:date");
    const publishedAt = Date.parse(dateRaw);
    if (!headline || !url || Number.isNaN(publishedAt)) continue;
    if (isSpoiler(headline)) continue;
    out.push({
      headline,
      snippet: cleanSnippet(tagText(block, "description")),
      source,
      url,
      publishedAt,
    });
  }
  return out;
}

async function fetchFeedLoose(feed: { source: string; url: string }): Promise<RawArticle[]> {
  try {
    return parseFeedLoose(await fetchText(feed.url), feed.source);
  } catch {
    return [];
  }
}

const TRANSFER_CONTEXT =
  /\b(transfer|signing|loan|deal|bid|contract|move|release clause|window)\b/i;
const CONFIRMED_WORDING =
  /\b(signs|signed|joins|joined|completes|completed|deal (agreed|done|completed)|agrees (a )?(deal|move|transfer|terms)|announces|announced|confirms|confirmed|seals|sealed|snaps up|lands|recalls|recalled|new deal|new contract|extends (his|her|their)? ?(deal|contract)?)\b/i;
const RUMOUR_WORDING =
  /\b(gossip|rumours?|rumors?|paper talk|papers:|keen (on|to)|eyeing|eyes (a |the )?(move|deal|signing)|targets?|targeting|linked with|on (the|their|his|her) radar|interested in|interest in|wants? to (join|sign|leave)|could (join|move|sign|leave)|may (join|move|sign)|preparing (a )?bid|ready to (bid|move)|weighing up|monitoring|tracking|in talks|talks (over|for|under way)|race (for|to sign)|battle (for|to sign)|step up (their )?interest|future (uncertain|in doubt)|fight to keep|determined to keep|refuse to rule out)\b/i;

interface RumourItem extends RawArticle {
  reportedBy: string;
}

function dedupeArticles<T extends RawArticle>(items: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const key = item.headline.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (seen.has(item.url) || seen.has(key)) continue;
    seen.add(item.url);
    seen.add(key);
    out.push(item);
  }
  return out;
}

async function collectTransferNews(league: LeagueConfig): Promise<RawArticle[]> {
  const [bbcTransfers, ...mainFeeds] = await Promise.all([
    fetchFeedLoose(BBC_TRANSFERS_FEED),
    ...league.newsFeeds.map((f) => fetchFeedLoose(f)),
  ]);
  // BBC's dedicated transfers feed is factual transfer coverage by design.
  // For the Premier League it is taken as-is (minus rumour wording); for
  // any other league an item must actually mention one of that league's
  // clubs, because the feed covers all of football.
  const fromTransfersFeed = bbcTransfers.filter((a) => {
    if (RUMOUR_WORDING.test(a.headline)) return false;
    if (league.id === "premier-league") return true;
    return mentionsLeagueClub(`${a.headline} ${a.snippet}`, league);
  });
  // From the league's own news feeds, only stories whose own wording
  // reports a confirmed/agreed move — and never anything with rumour
  // wording. The Premier League additionally requires a PL club mention
  // (its Sky feed mixes topics); the dedicated Championship feeds are
  // league content by construction.
  const fromMainFeeds = mainFeeds.flat().filter((a) => {
    const text = `${a.headline} ${a.snippet}`;
    return (
      (league.id !== "premier-league" || mentionsLeagueClub(text, league)) &&
      TRANSFER_CONTEXT.test(text) &&
      CONFIRMED_WORDING.test(text) &&
      !RUMOUR_WORDING.test(text)
    );
  });
  const merged = dedupeArticles([...fromTransfersFeed, ...fromMainFeeds]);
  merged.sort((a, b) => b.publishedAt - a.publishedAt);
  return merged.slice(0, 20);
}

async function collectRumours(league: LeagueConfig): Promise<RumourItem[]> {
  const [gossip, skyGeneral, ...mainFeeds] = await Promise.all([
    fetchFeedLoose(BBC_GOSSIP_FEED),
    fetchFeedLoose(SKY_GENERAL_FEED),
    ...league.newsFeeds.map((f) => fetchFeedLoose(f)),
  ]);
  const items: RumourItem[] = [];
  // BBC's daily gossip column is a roundup of other outlets' reports —
  // unconfirmed by definition, and labelled that way in the app.
  for (const a of gossip) {
    if (!mentionsLeagueClub(`${a.headline} ${a.snippet}`, league)) continue;
    items.push({ ...a, reportedBy: "BBC Sport — Football Gossip" });
  }
  // Sky's Paper Talk is the same kind of newspaper roundup.
  for (const a of skyGeneral) {
    if (!/paper talk|papers:/i.test(a.headline)) continue;
    if (!mentionsLeagueClub(`${a.headline} ${a.snippet}`, league)) continue;
    items.push({ ...a, reportedBy: "Sky Sports — Paper Talk" });
  }
  // Allowlisted-feed stories whose own wording is explicitly speculative.
  for (const a of mainFeeds.flat()) {
    const text = `${a.headline} ${a.snippet}`;
    if (league.id === "premier-league" && !mentionsLeagueClub(text, league)) continue;
    if (!TRANSFER_CONTEXT.test(text)) continue;
    if (!RUMOUR_WORDING.test(text)) continue;
    if (CONFIRMED_WORDING.test(a.headline) && !/gossip|rumour|paper/i.test(a.headline)) continue;
    items.push({ ...a, reportedBy: a.source });
  }
  const merged = dedupeArticles(items);
  merged.sort((a, b) => b.publishedAt - a.publishedAt);
  return merged.slice(0, 20);
}

// --- Completed transfers: BBC done-deals articles ---------------------------

interface CompletedDeal {
  player: string;
  fromClub: string;
  toClub: string;
  fee: string;
  dealDate: string;
  dealDateIso: string;
  sourceUrl: string;
}

const MONTH_NUMBER: Record<string, number> = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
};

const BBC_LEAGUE_HEADINGS = new Set([
  "Premier League", "English Football League", "Scottish Premiership",
  "Women's Super League", "Championship", "International",
]);

// BBC article pages embed their content as double-escaped JSON text blocks;
// pull every "text" value out in page order, deduplicated consecutively.
function extractBbcTexts(html: string): string[] {
  const out: string[] = [];
  const re = /\\"text\\":\\"((?:[^"\\]|\\.)*?)\\"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const raw = (m[1] ?? "").replace(/\\"/g, '"');
    let s = raw;
    try {
      s = JSON.parse(`"${raw}"`) as string;
    } catch {
      s = raw;
    }
    s = decodeEntities(s).replace(/\s+/g, " ").trim();
    if (s && out[out.length - 1] !== s) out.push(s);
  }
  return out;
}

function parseDealLine(
  t: string,
): { player: string; fromClub: string; toClub: string; fee: string } | null {
  const m = t.match(/^(?:\d{1,2}:\d{2}:?\s+)?(.+?)\s*\[([^\]]+?)\s+-\s+([^\]]+?)\]\s*(.*)$/);
  if (!m) return null;
  const player = (m[1] ?? "").trim();
  const fromClub = (m[2] ?? "").trim();
  const toClub = (m[3] ?? "").trim();
  if (player.length < 3 || !/^[A-ZÀ-Þ]/.test(player)) return null;
  if (!fromClub || !toClub) return null;
  return { player, fromClub, toClub, fee: (m[4] ?? "").trim() };
}

// Club key for matching BBC done-deal lines, whose club names are often
// shortened ("Derby", "Leicester"). Built on normalizeTeam plus the
// short-form aliases BBC uses.
function dealClubKey(name: string): string {
  const n = normalizeTeam(name);
  const extra: Record<string, string> = {
    "derby": "derby county",
    "leicester": "leicester city",
    "stoke": "stoke city",
    "swansea": "swansea city",
    "norwich": "norwich city",
    "birmingham": "birmingham city",
    "bristol": "bristol city",
    "west brom": "west bromwich albion",
    "qpr": "queens park rangers",
  };
  return extra[n] ?? n;
}

async function collectCompletedTransfers(league: LeagueConfig): Promise<CompletedDeal[]> {
  const leagueClubKeys = new Set(league.officialTeams.map((t) => dealClubKey(t)));
  const feedItems = await fetchFeedLoose(BBC_TRANSFERS_FEED);
  const dealArticles = feedItems.filter((a) => /done deals/i.test(a.headline));
  const deals: CompletedDeal[] = [];
  const seen = new Set<string>();
  for (const art of dealArticles.slice(0, 2)) {
    let html = "";
    try {
      html = await fetchText(art.url);
    } catch {
      continue;
    }
    const yearMatch = art.headline.match(/(20\d{2})/);
    const year = yearMatch ? Number(yearMatch[1]) : new Date().getUTCFullYear();
    let section = "";
    let dateLabel = "";
    let dateIso = "";
    for (const t of extractBbcTexts(html)) {
      const dm = t.match(/^(\d{1,2}) ([A-Z][a-z]+)$/);
      const monthNum = dm?.[2] ? MONTH_NUMBER[dm[2].toLowerCase()] : undefined;
      if (dm && monthNum) {
        dateLabel = `${dm[1]} ${dm[2]} ${year}`;
        dateIso = `${year}-${String(monthNum).padStart(2, "0")}-${(dm[1] ?? "1").padStart(2, "0")}`;
        continue;
      }
      if (BBC_LEAGUE_HEADINGS.has(t)) {
        section = t;
        continue;
      }
      if (!dateLabel) continue;
      const deal = parseDealLine(t);
      if (!deal) continue;
      if (section !== "Premier League") continue;
      void leagueClubKeys;
      const key = `${deal.player}|${deal.fromClub}|${deal.toClub}|${dateLabel}`.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      deals.push({ ...deal, dealDate: dateLabel, dealDateIso: dateIso, sourceUrl: art.url });
    }
  }
  deals.sort((a, b) => b.dealDateIso.localeCompare(a.dealDateIso));
  return deals.slice(0, 80);
}

async function collectNews(league: LeagueConfig): Promise<RawArticle[]> {
  const perFeed = await Promise.all(
    league.newsFeeds.map(async (feed) => {
      try {
        return parseFeed(await fetchText(feed.url), feed.source, league);
      } catch {
        return [] as RawArticle[];
      }
    }),
  );
  const seen = new Set<string>();
  const merged: RawArticle[] = [];
  for (const item of perFeed.flat()) {
    const key = item.headline.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (seen.has(item.url) || seen.has(key)) continue;
    seen.add(item.url);
    seen.add(key);
    merged.push(item);
  }
  merged.sort((a, b) => b.publishedAt - a.publishedAt);
  return merged.slice(0, 20);
}

// ---------------------------------------------------------------------------
// Fixture shapes + standings computation
// ---------------------------------------------------------------------------

interface FixtureRow {
  homeTeam: string;
  awayTeam: string;
  homeBadge: string;
  awayBadge: string;
  kickoffUtc: string;
  homeScore: number | null;
  awayScore: number | null;
}

type FixtureInsert = typeof schema.fixtures.$inferInsert;
type StandingInsert = typeof schema.standings.$inferInsert;

function computeStandings(fixtures: FixtureRow[], league: LeagueConfig): StandingInsert[] {
  interface Acc {
    team: string;
    badge: string;
    played: number;
    won: number;
    drawn: number;
    lost: number;
    goalsFor: number;
    goalsAgainst: number;
    points: number;
    results: string[];
  }
  const map = new Map<string, Acc>();
  const acc = (team: string, badge: string): Acc => {
    let a = map.get(team);
    if (!a) {
      a = { team, badge, played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, points: 0, results: [] };
      map.set(team, a);
    }
    if (!a.badge && badge) a.badge = badge;
    return a;
  };
  // Seed every team that appears anywhere in the fixture list so the table
  // always has a row per club, even before that club has played.
  for (const f of fixtures) {
    acc(f.homeTeam, f.homeBadge);
    acc(f.awayTeam, f.awayBadge);
  }
  const played = fixtures
    .filter((f) => f.homeScore != null && f.awayScore != null)
    .sort((a, b) => a.kickoffUtc.localeCompare(b.kickoffUtc));
  for (const f of played) {
    const h = acc(f.homeTeam, f.homeBadge);
    const a = acc(f.awayTeam, f.awayBadge);
    const hs = f.homeScore as number;
    const as = f.awayScore as number;
    h.played += 1;
    a.played += 1;
    h.goalsFor += hs;
    h.goalsAgainst += as;
    a.goalsFor += as;
    a.goalsAgainst += hs;
    if (hs > as) {
      h.won += 1; a.lost += 1; h.points += 3; h.results.push("W"); a.results.push("L");
    } else if (hs < as) {
      a.won += 1; h.lost += 1; a.points += 3; a.results.push("W"); h.results.push("L");
    } else {
      h.drawn += 1; a.drawn += 1; h.points += 1; a.points += 1; h.results.push("D"); a.results.push("D");
    }
  }
  const rows = [...map.values()].sort(
    (x, y) =>
      y.points - x.points ||
      y.goalsFor - y.goalsAgainst - (x.goalsFor - x.goalsAgainst) ||
      y.goalsFor - x.goalsFor ||
      x.team.localeCompare(y.team),
  );
  return rows.map((r, i) => {
    const rank = i + 1;
    return {
      league: league.id,
      team: r.team,
      rank,
      badge: r.badge,
      played: r.played,
      won: r.won,
      drawn: r.drawn,
      lost: r.lost,
      goalsFor: r.goalsFor,
      goalsAgainst: r.goalsAgainst,
      goalDifference: r.goalsFor - r.goalsAgainst,
      points: r.points,
      form: r.results.slice(-5).join(""),
      zone: league.zoneForRank(rank),
    };
  });
}

function currentSeason(now = new Date()): string {
  const y = now.getUTCFullYear();
  return now.getUTCMonth() >= 6 ? `${y}-${y + 1}` : `${y - 1}-${y}`;
}

function toInt(v: string | number | null | undefined): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number.parseInt(v, 10);
  return Number.isNaN(n) ? null : n;
}

// --- Layer 1a: TheSportsDB ---------------------------------------------------

interface TsdbEvent {
  idEvent: string;
  intRound: string | null;
  strHomeTeam: string;
  strAwayTeam: string;
  strHomeTeamBadge: string | null;
  strAwayTeamBadge: string | null;
  strTimestamp: string | null;
  dateEvent: string | null;
  strTime: string | null;
  strVenue: string | null;
  intHomeScore: string | null;
  intAwayScore: string | null;
}

function eventToFixture(ev: TsdbEvent, league: LeagueConfig): FixtureInsert | null {
  const kickoff = ev.strTimestamp ?? (ev.dateEvent ? `${ev.dateEvent}T${ev.strTime ?? "00:00:00"}` : null);
  if (!kickoff) return null;
  const iso = kickoff.endsWith("Z") ? kickoff : `${kickoff}Z`;
  if (Number.isNaN(Date.parse(iso))) return null;
  return {
    league: league.id,
    id: ev.idEvent,
    round: toInt(ev.intRound) ?? 0,
    homeTeam: ev.strHomeTeam,
    awayTeam: ev.strAwayTeam,
    homeBadge: ev.strHomeTeamBadge ?? "",
    awayBadge: ev.strAwayTeamBadge ?? "",
    kickoffUtc: iso,
    venue: ev.strVenue ?? "",
    homeScore: toInt(ev.intHomeScore),
    awayScore: toInt(ev.intAwayScore),
  };
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// --- Round sweeping -------------------------------------------------------
//
// TheSportsDB's free key (the public 123 key) is a small shared quota:
// parallel bursts lose tail rounds, and the worker's budget for the host
// is finite per window, so a 46-round first sweep for a new league
// cannot be guaranteed inside one refresh. Sweeps are therefore:
//   - sequential (one round at a time, light pacing), and
//   - budgeted: one refresh spends at most ~44 round requests across
//     all leagues, each attempt (including the single retry) counting
//     against the budget, and
//   - resumable: rounds fetched for a league whose published cache is
//     not yet complete accumulate in a staging area (fixtures rows with
//     league "staging:<id>", invisible to every read, which all filter
//     by exact league id). Only a complete staged set goes through the
//     accuracy checks, and only a passing set is published — the
//     fail-closed rule is unchanged, partial data is never shown.
// A league whose published cache IS complete only re-fetches its "live"
// rounds (kickoffs within the last 10 days or the next 14, plus rounds
// with an unplayed fixture in the past) and merges them over the cache;
// the checks still run on the full merged set.

export interface RoundBudget {
  left: number;
}

function isCompleteSet(rows: FixtureInsert[], league: LeagueConfig): boolean {
  if (rows.length !== league.totalFixtures) return false;
  const perRoundCount = new Map<number, number>();
  for (const f of rows) perRoundCount.set(f.round, (perRoundCount.get(f.round) ?? 0) + 1);
  return (
    perRoundCount.size === league.rounds &&
    [...perRoundCount.values()].every((c) => c === league.perRound)
  );
}

function missingRoundsFor(rows: FixtureInsert[], league: LeagueConfig): number[] {
  const perRoundCount = new Map<number, number>();
  for (const f of rows) perRoundCount.set(f.round, (perRoundCount.get(f.round) ?? 0) + 1);
  const missing: number[] = [];
  for (let r = 1; r <= league.rounds; r++) {
    if ((perRoundCount.get(r) ?? 0) !== league.perRound) missing.push(r);
  }
  return missing;
}

function liveRoundsFor(rows: FixtureInsert[]): number[] {
  const now = Date.now();
  const from = now - 10 * 86_400_000;
  const to = now + 14 * 86_400_000;
  const live = new Set<number>();
  for (const f of rows) {
    const t = Date.parse(f.kickoffUtc);
    if ((t >= from && t <= to) || (f.homeScore == null && t < now)) live.add(f.round);
  }
  return [...live].sort((a, b) => a - b);
}

async function sweepRounds(
  league: LeagueConfig,
  season: string,
  base: FixtureInsert[],
  rounds: number[],
  budget: RoundBudget,
): Promise<{ rows: FixtureInsert[]; fetchedRounds: number }> {
  const merged = new Map<string, FixtureInsert>();
  for (const f of base) merged.set(f.id, f);
  let fetchedRounds = 0;
  for (const r of rounds) {
    if (budget.left <= 0) break;
    let events: TsdbEvent[] = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      if (budget.left <= 0) break;
      budget.left -= 1;
      try {
        const data = await fetchJson<{ events: TsdbEvent[] | null }>(
          `${TSDB}/eventsround.php?id=${league.tsdbId}&r=${r}&s=${season}`,
        );
        if (data.events && data.events.length > 0) {
          events = data.events;
          break;
        }
      } catch {
        // fall through to the single budgeted retry
      }
      if (attempt === 0) await pause(3000);
    }
    if (events.length > 0) {
      fetchedRounds += 1;
      for (const [id, f] of merged) {
        if (f.round === r) merged.delete(id);
      }
      for (const ev of events) {
        const row = eventToFixture(ev, league);
        if (row) merged.set(row.id, row);
      }
    }
    await pause(150);
  }
  return { rows: [...merged.values()], fetchedRounds };
}

// --- Layer 1b: football-data.org v4 (used when a key is configured) ---------

interface FdMatch {
  id: number;
  utcDate: string;
  matchday: number | null;
  status: string;
  homeTeam: { name: string; crest?: string };
  awayTeam: { name: string; crest?: string };
  score: { fullTime: { home: number | null; away: number | null } };
}

async function collectFixturesFootballData(apiKey: string): Promise<FixtureInsert[]> {
  const data = await fetchJson<{ matches: FdMatch[] }>(
    `https://api.football-data.org/v4/competitions/PL/matches?season=${SEASON_YEAR}`,
    { "X-Auth-Token": apiKey },
  );
  const out: FixtureInsert[] = [];
  for (const m of data.matches ?? []) {
    const finished = m.status === "FINISHED";
    out.push({
      league: "premier-league",
      id: `fd-${m.id}`,
      round: m.matchday ?? 0,
      homeTeam: m.homeTeam.name.replace(/\s+FC$/i, ""),
      awayTeam: m.awayTeam.name.replace(/\s+FC$/i, ""),
      homeBadge: m.homeTeam.crest ?? "",
      awayBadge: m.awayTeam.crest ?? "",
      kickoffUtc: m.utcDate,
      venue: "",
      homeScore: finished ? m.score.fullTime.home : null,
      awayScore: finished ? m.score.fullTime.away : null,
    });
  }
  return out;
}

// --- Layer 2b: API-Football cross-check summary (when key configured) -------

interface CrossSummary {
  source: string;
  fixturesCount: number | null;
  teams: string[] | null;
  ok: boolean;
  note: string;
}

async function fetchApiFootballSummary(apiKey: string): Promise<CrossSummary> {
  try {
    const data = await fetchJson<{
      response: { fixture: { id: number }; teams: { home: { name: string }; away: { name: string } } }[];
    }>(`https://v3.football.api-sports.io/fixtures?league=39&season=${SEASON_YEAR}`, {
      "x-apisports-key": apiKey,
    });
    const rows = data.response ?? [];
    const teams = new Set<string>();
    for (const r of rows) {
      teams.add(r.teams.home.name);
      teams.add(r.teams.away.name);
    }
    return {
      source: "API-Football",
      fixturesCount: rows.length,
      teams: [...teams],
      ok: rows.length > 0,
      note: `${rows.length} fixtures · ${teams.size} teams returned`,
    };
  } catch (e) {
    return {
      source: "API-Football",
      fixturesCount: null,
      teams: null,
      ok: false,
      note: e instanceof Error ? e.message : "API-Football unreachable",
    };
  }
}

// ---------------------------------------------------------------------------
// Layer 4 — Accuracy checks
// ---------------------------------------------------------------------------

export interface AccuracyCheck {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
  critical: boolean;
}

function runAccuracyChecks(
  fixtures: FixtureInsert[],
  standings: StandingInsert[],
  league: LeagueConfig,
  external?: CrossSummary | null,
): AccuracyCheck[] {
  const checks: AccuracyCheck[] = [];

  // 1 — total fixtures
  checks.push({
    id: "fixtures_total",
    label: `Exactly ${league.totalFixtures} fixtures`,
    passed: fixtures.length === league.totalFixtures,
    detail: `${fixtures.length} fixtures loaded (expected ${league.totalFixtures})`,
    critical: true,
  });

  // 2 — 10 per matchday
  const perRound = new Map<number, number>();
  for (const f of fixtures) perRound.set(f.round, (perRound.get(f.round) ?? 0) + 1);
  const badRounds = [...perRound.entries()].filter(([, c]) => c !== league.perRound).map(([r, c]) => `R${r}:${c}`);
  checks.push({
    id: "per_round",
    label: `${league.perRound} fixtures in every matchday`,
    passed: perRound.size === league.rounds && badRounds.length === 0,
    detail:
      badRounds.length === 0 && perRound.size === league.rounds
        ? `All ${league.rounds} matchdays have exactly ${league.perRound} fixtures`
        : badRounds.length === 0
          ? `Only ${perRound.size} of ${league.rounds} matchdays came back`
          : `Offending rounds — ${badRounds.slice(0, 8).join(", ")}`,
    critical: true,
  });

  // 3 — rounds 1-38 coverage
  const roundsPresent = new Set(fixtures.map((f) => f.round));
  const missingRounds = Array.from({ length: league.rounds }, (_, i) => i + 1).filter((r) => !roundsPresent.has(r));
  checks.push({
    id: "rounds_coverage",
    label: `Matchdays 1–${league.rounds} all present`,
    passed: missingRounds.length === 0,
    detail: missingRounds.length === 0 ? `Rounds 1–${league.rounds} covered, no gaps` : `Missing rounds: ${missingRounds.join(", ")}`,
    critical: true,
  });

  // 4 — 20 unique teams
  const teamSet = new Set<string>();
  for (const f of fixtures) {
    teamSet.add(f.homeTeam);
    teamSet.add(f.awayTeam);
  }
  checks.push({
    id: "teams_count",
    label: `Exactly ${league.teamCount} clubs in fixtures`,
    passed: teamSet.size === league.teamCount,
    detail: `${teamSet.size} unique clubs found (expected ${league.teamCount})`,
    critical: true,
  });

  // 5 — standings rows
  checks.push({
    id: "standings_count",
    label: `Exactly ${league.teamCount} rows in the table`,
    passed: standings.length === league.teamCount,
    detail: `${standings.length} standings rows (expected ${league.teamCount})`,
    critical: true,
  });

  // 6 — arithmetic: Pts = 3W + D, P = W + D + L, GD = GF − GA
  const arithBad: string[] = [];
  for (const s of standings) {
    if (s.points !== 3 * s.won + s.drawn) arithBad.push(`${s.team} pts`);
    if (s.played !== s.won + s.drawn + s.lost) arithBad.push(`${s.team} played`);
    if (s.goalDifference !== s.goalsFor - s.goalsAgainst) arithBad.push(`${s.team} GD`);
  }
  checks.push({
    id: "points_formula",
    label: "Table maths — Pts = 3W + D, P = W + D + L, GD = GF − GA",
    passed: arithBad.length === 0,
    detail: arithBad.length === 0 ? "Every row passes all three formulas" : `Failing: ${arithBad.slice(0, 6).join(", ")}`,
    critical: true,
  });

  // 7 — official club set for this league (+, for the Premier League, the
  // relegated three must not appear — they are Championship clubs now,
  // which the set-equality check also enforces).
  const officialKeys = new Set(league.officialTeams.map((t) => normalizeTeam(t)));
  const fixtureKeys = new Set([...teamSet].map((t) => normalizeTeam(t)));
  const missingOfficial = [...officialKeys].filter((k) => !fixtureKeys.has(k));
  const relegatedPresent =
    league.id === "premier-league"
      ? [...fixtureKeys].filter((k) => RELEGATED_KEYS.has(k))
      : [];
  const extra = [...fixtureKeys].filter((k) => !officialKeys.has(k));
  const officialPassed = missingOfficial.length === 0 && relegatedPresent.length === 0 && extra.length === 0;
  checks.push({
    id: "official_set",
    label: "Official 2026-27 twenty — premierleague.com list",
    passed: officialPassed,
    detail: officialPassed
      ? "Set matches premierleague.com exactly — Coventry, Hull & Ipswich in; West Ham, Burnley & Wolves out"
      : [
          missingOfficial.length ? `Missing: ${missingOfficial.join(", ")}` : "",
          relegatedPresent.length ? `Relegated present: ${relegatedPresent.join(", ")}` : "",
          extra.length ? `Unexpected: ${extra.join(", ")}` : "",
        ].filter(Boolean).join(" · "),
    critical: true,
  });

  // 8 — cross-check: recomputed table vs published standings
  const recomputed = computeStandings(
    fixtures.map((f) => ({
      homeTeam: f.homeTeam,
      awayTeam: f.awayTeam,
      homeBadge: f.homeBadge ?? "",
      awayBadge: f.awayBadge ?? "",
      kickoffUtc: f.kickoffUtc,
      homeScore: f.homeScore ?? null,
      awayScore: f.awayScore ?? null,
    })),
    league,
  );
  const recByKey = new Map(recomputed.map((r) => [normalizeTeam(r.team), r]));
  const crossBad: string[] = [];
  for (const s of standings) {
    const r = recByKey.get(normalizeTeam(s.team));
    if (!r) {
      crossBad.push(`${s.team} missing in recomputed`);
      continue;
    }
    if (
      r.played !== s.played || r.won !== s.won || r.drawn !== s.drawn || r.lost !== s.lost ||
      r.goalsFor !== s.goalsFor || r.goalsAgainst !== s.goalsAgainst || r.points !== s.points
    ) {
      crossBad.push(s.team);
    }
  }
  checks.push({
    id: "crosscheck_table",
    label: "Cross-check — table recomputed from results matches",
    passed: crossBad.length === 0 && recomputed.length === standings.length,
    detail: crossBad.length === 0 ? `Independent recomputation agrees on P/W/D/L/GF/GA/Pts for all ${league.teamCount} clubs` : `Disagrees on: ${crossBad.slice(0, 6).join(", ")}`,
    critical: true,
  });

  // 9 — external cross-check (API-Football) when configured; informational otherwise
  if (external && external.ok && external.fixturesCount != null) {
    const extTeams = new Set((external.teams ?? []).map((t) => normalizeTeam(t)));
    const extAgree = external.fixturesCount === fixtures.length && extTeams.size === teamSet.size;
    checks.push({
      id: "external_crosscheck",
      label: "External cross-check — API-Football agrees",
      passed: extAgree,
      detail: extAgree ? `API-Football: ${external.note} — agrees with primary` : `API-Football: ${external.note} — differs from primary (${fixtures.length} fixtures, ${teamSet.size} teams)`,
      critical: false,
    });
  } else if (external) {
    checks.push({
      id: "external_crosscheck",
      label: "External cross-check — API-Football",
      passed: false,
      detail: `Not available this run: ${external.note}. Internal recomputation cross-check above still applies.`,
      critical: false,
    });
  }

  return checks;
}

// ---------------------------------------------------------------------------
// DB helpers
// ---------------------------------------------------------------------------

function getDb(ctx: Ctx) {
  return ctx.db<typeof schema>();
}
type Db = ReturnType<typeof getDb>;

async function setSetting(db: Db, key: string, value: string) {
  await db.insert(schema.settings).values({ key, value }).onConflictDoUpdate({ target: schema.settings.key, set: { value } });
}

async function getSetting(db: Db, key: string): Promise<string | null> {
  const rows = await db.select().from(schema.settings);
  return rows.find((r) => r.key === key)?.value ?? null;
}

async function getAllSettings(db: Db): Promise<Map<string, string>> {
  const rows = await db.select().from(schema.settings);
  return new Map(rows.map((r) => [r.key, r.value]));
}

async function replaceAll(db: Db, statements: BatchItem<"sqlite">[]) {
  for (let i = 0; i < statements.length; i += 40) {
    const chunk = statements.slice(i, i + 40);
    const [first, ...rest] = chunk;
    if (first) await db.batch([first, ...rest]);
  }
}

async function recordRun(
  db: Db,
  args: {
    startedAt: string;
    status: string;
    primarySource: string;
    crosscheckSource: string;
    fixtures: FixtureInsert[];
    standings: StandingInsert[];
    checks: AccuracyCheck[];
    blockedOverwrite: boolean;
    league: LeagueConfig;
  },
) {
  const passed = args.checks.filter((c) => c.passed).length;
  const failedCritical = args.checks.filter((c) => c.critical && !c.passed);
  const teamSet = new Set<string>();
  for (const f of args.fixtures) {
    teamSet.add(f.homeTeam);
    teamSet.add(f.awayTeam);
  }
  const id = `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  await db.insert(schema.accuracyRuns).values({
    id,
    league: args.league.id,
    startedAt: args.startedAt,
    finishedAt: new Date().toISOString(),
    status: args.status,
    primarySource: args.primarySource,
    crosscheckSource: args.crosscheckSource,
    officialSource: args.league.officialSource,
    fixturesCount: args.fixtures.length,
    teamsCount: teamSet.size,
    standingsCount: args.standings.length,
    checksPassed: passed,
    checksTotal: args.checks.length,
    checksJson: JSON.stringify(args.checks),
    failureReason: failedCritical.map((c) => `${c.label}: ${c.detail}`).join(" | "),
    blockedOverwrite: args.blockedOverwrite ? 1 : 0,
  });
  return id;
}

// ---------------------------------------------------------------------------
// Response schemas
// ---------------------------------------------------------------------------

const articleOut = z.object({
  id: z.string(),
  headline: z.string(),
  snippet: z.string(),
  source: z.string(),
  url: z.string(),
  published_at: z.string(),
});

const rumourOut = z.object({
  id: z.string(),
  headline: z.string(),
  snippet: z.string(),
  source: z.string(),
  reported_by: z.string(),
  url: z.string(),
  published_at: z.string(),
});

const completedOut = z.object({
  id: z.string(),
  player: z.string(),
  from_club: z.string(),
  to_club: z.string(),
  fee: z.string(),
  deal_date: z.string(),
  source_url: z.string(),
});

const fixtureOut = z.object({
  id: z.string(),
  round: z.number(),
  home_team: z.string(),
  away_team: z.string(),
  home_badge: z.string(),
  away_badge: z.string(),
  kickoff_utc: z.string(),
  venue: z.string(),
  home_score: z.number().nullable(),
  away_score: z.number().nullable(),
});

const standingOut = z.object({
  rank: z.number(),
  team: z.string(),
  badge: z.string(),
  played: z.number(),
  won: z.number(),
  drawn: z.number(),
  lost: z.number(),
  goals_for: z.number(),
  goals_against: z.number(),
  goal_difference: z.number(),
  points: z.number(),
  form: z.string(),
  zone: z.string(),
});

const checkOut = z.object({
  id: z.string(),
  label: z.string(),
  passed: z.boolean(),
  detail: z.string(),
  critical: z.boolean(),
});

const runOut = z.object({
  id: z.string(),
  started_at: z.string(),
  finished_at: z.string(),
  status: z.string(),
  primary_source: z.string(),
  crosscheck_source: z.string(),
  official_source: z.string(),
  fixtures_count: z.number(),
  teams_count: z.number(),
  standings_count: z.number(),
  checks_passed: z.number(),
  checks_total: z.number(),
  checks: z.array(checkOut),
  failure_reason: z.string(),
  blocked_overwrite: z.boolean(),
});

const refreshResponse = z.object({
  ok: z.literal(true),
  articles: z.number(),
  fixtures: z.number(),
  standings: z.number(),
  transfer_news: z.number(),
  rumours: z.number(),
  completed: z.number(),
  refreshed_at: z.string(),
  accuracy_status: z.string(),
  checks_passed: z.number(),
  checks_total: z.number(),
  blocked: z.boolean(),
  primary_source: z.string(),
});

const accuracyResponse = z.object({
  status: z.string(),
  is_stale: z.boolean(),
  last_verified_at: z.string().nullable(),
  last_attempt_at: z.string().nullable(),
  primary_source: z.string(),
  crosscheck_source: z.string(),
  official_source: z.string(),
  football_data_configured: z.boolean(),
  api_football_configured: z.boolean(),
  latest_run: runOut.nullable(),
  history: z.array(runOut),
  official_teams: z.array(z.string()),
});

function rowToRun(r: typeof schema.accuracyRuns.$inferSelect): z.infer<typeof runOut> {
  let checks: AccuracyCheck[] = [];
  try {
    checks = JSON.parse(r.checksJson) as AccuracyCheck[];
  } catch {
    checks = [];
  }
  return {
    id: r.id,
    started_at: r.startedAt,
    finished_at: r.finishedAt,
    status: r.status,
    primary_source: r.primarySource,
    crosscheck_source: r.crosscheckSource,
    official_source: r.officialSource,
    fixtures_count: r.fixturesCount,
    teams_count: r.teamsCount,
    standings_count: r.standingsCount,
    checks_passed: r.checksPassed,
    checks_total: r.checksTotal,
    checks,
    failure_reason: r.failureReason,
    blocked_overwrite: r.blockedOverwrite === 1,
  };
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

const leagueArg = z.enum(["premier-league"]).optional();



export const Actions = {
  getNews: defineAction({
    description: "Returns cached spoiler-free Premier League news, newest first, and only stories mentioning the chosen club when `team` is given (the tailored team feed).",
    request: z.object({
      league: leagueArg,
      team: z.string().trim().min(1).max(60).optional(),
    }),
    response: z.object({ articles: z.array(articleOut), updated_at: z.string().nullable() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = (
        await db.select().from(schema.articles).where(eq(schema.articles.league, "premier-league"))
      ).sort((a, b) => b.publishedAt - a.publishedAt);
      const filtered = args.team
        ? rows.filter((r) => mentionsTeam(`${r.headline} ${r.snippet}`, args.team as string))
        : rows;
      return {
        articles: filtered.slice(0, 20).map((r) => ({
          id: r.id,
          headline: r.headline,
          snippet: r.snippet,
          source: r.source,
          url: r.url,
          published_at: new Date(r.publishedAt).toISOString(),
        })),
        updated_at: (await getSetting(db, "news_updated")) ?? (await getSetting(db, "news_updated_premier-league")),
      };
    },
  }),

  getTeams: defineAction({
    description: "Returns the Premier League club list (from the cached table, falling back to the official 20), for the searchable News team picker.",
    request: z.object({}),
    response: z.object({
      leagues: z.array(
        z.object({
          id: z.string(),
          label: z.string(),
          teams: z.array(z.string()),
        }),
      ),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.standings).orderBy(asc(schema.standings.team));
      return {
        leagues: LEAGUES.map((league) => {
          const cached = rows.filter((r) => r.league === league.id).map((r) => r.team);
          return {
            id: league.id,
            label: league.label,
            teams: cached.length > 0 ? cached : [...league.officialTeams].sort(),
          };
        }),
      };
    },
  }),

  getFixtures: defineAction({
    description: "Returns every cached Premier League fixture and result for the current season.",
    request: z.object({ league: leagueArg }),
    response: z.object({ fixtures: z.array(fixtureOut), updated_at: z.string().nullable() }),
    async handler(ctx, _args) {
      const db = ctx.db<typeof schema>();
      const league = "premier-league";
      const rows = await db
        .select()
        .from(schema.fixtures)
        .where(eq(schema.fixtures.league, league))
        .orderBy(asc(schema.fixtures.round), asc(schema.fixtures.kickoffUtc));
      return {
        fixtures: rows.map((r) => ({
          id: r.id,
          round: r.round,
          home_team: r.homeTeam,
          away_team: r.awayTeam,
          home_badge: r.homeBadge,
          away_badge: r.awayBadge,
          kickoff_utc: r.kickoffUtc,
          venue: r.venue,
          home_score: r.homeScore,
          away_score: r.awayScore,
        })),
        updated_at:
          (await getSetting(db, `fixtures_updated_${league}`)) ??
          (await getSetting(db, "fixtures_updated")),
      };
    },
  }),

  getStandings: defineAction({
    description: "Returns the Premier League table in position order, computed from all played fixtures in the cache.",
    request: z.object({ league: leagueArg }),
    response: z.object({ standings: z.array(standingOut), updated_at: z.string().nullable() }),
    async handler(ctx, _args) {
      const db = ctx.db<typeof schema>();
      const league = "premier-league";
      const rows = await db
        .select()
        .from(schema.standings)
        .where(eq(schema.standings.league, league))
        .orderBy(asc(schema.standings.rank));
      return {
        standings: rows.map((r) => ({
          rank: r.rank,
          team: r.team,
          badge: r.badge,
          played: r.played,
          won: r.won,
          drawn: r.drawn,
          lost: r.lost,
          goals_for: r.goalsFor,
          goals_against: r.goalsAgainst,
          goal_difference: r.goalDifference,
          points: r.points,
          form: r.form,
          zone: r.zone,
        })),
        updated_at:
          (await getSetting(db, `standings_updated_${league}`)) ??
          (await getSetting(db, "standings_updated")),
      };
    },
  }),

  getTransfers: defineAction({
    description: "Returns Premier League Transfers data as three separate lists: confirmed transfer news, rumours (each with who reported it), and completed deals — one merged Premier League list, no league filter.",
    request: z.object({ league: leagueArg }),
    response: z.object({
      news: z.array(articleOut),
      rumours: z.array(rumourOut),
      completed: z.array(completedOut),
      updated_at: z.string().nullable(),
    }),
    async handler(ctx, _args) {
      const db = ctx.db<typeof schema>();
      const league = "premier-league";
      const [newsRows, rumourRows, dealRows] = await Promise.all([
        db.select().from(schema.transferNews).where(eq(schema.transferNews.league, league)).orderBy(desc(schema.transferNews.publishedAt)).limit(20),
        db.select().from(schema.rumours).where(eq(schema.rumours.league, league)).orderBy(desc(schema.rumours.publishedAt)).limit(20),
        db.select().from(schema.completedTransfers).where(eq(schema.completedTransfers.league, league)).orderBy(desc(schema.completedTransfers.dealDateIso)).limit(80),
      ]);
      return {
        news: newsRows.map((r) => ({
          id: r.id,
          headline: r.headline,
          snippet: r.snippet,
          source: r.source,
          url: r.url,
          published_at: new Date(r.publishedAt).toISOString(),
        })),
        rumours: rumourRows.map((r) => ({
          id: r.id,
          headline: r.headline,
          snippet: r.snippet,
          source: r.source,
          reported_by: r.reportedBy,
          url: r.url,
          published_at: new Date(r.publishedAt).toISOString(),
        })),
        completed: dealRows.map((r) => ({
          id: r.id,
          player: r.player,
          from_club: r.fromClub,
          to_club: r.toClub,
          fee: r.fee,
          deal_date: r.dealDate,
          source_url: r.sourceUrl,
        })),
        updated_at:
          (await getSetting(db, `transfers_updated_${league}`)) ??
          (await getSetting(db, "transfers_updated")),
      };
    },
  }),

  getFollowedTeam: defineAction({
    description: "Returns the team the user follows (defaults to Aston Villa) and the list of Premier League teams to pick from.",
    request: z.object({}),
    response: z.object({ team: z.string(), teams: z.array(z.string()) }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.standings)
        .where(eq(schema.standings.league, "premier-league"))
        .orderBy(asc(schema.standings.team));
      const saved = await getSetting(db, "followed_team");
      return { team: saved ?? DEFAULT_TEAM, teams: rows.map((r) => r.team) };
    },
  }),

  setFollowedTeam: defineAction({
    description: "Saves the Premier League team the user follows, used for the next-match strip and fixture highlighting.",
    request: z.object({ team: z.string().trim().min(1).max(60) }),
    response: z.object({ ok: z.literal(true), team: z.string() }),
    async handler(ctx, args): Promise<z.infer<typeof setFollowedResponse>> {
      const db = ctx.db<typeof schema>();
      await setSetting(db, "followed_team", args.team);
      ctx.invalidateQueries();
      return { ok: true, team: args.team };
    },
  }),

  getAccuracyStatus: defineAction({
    description: "Returns the layered accuracy status: latest verification run, check-by-check results, run history, freshness and which sources are configured.",
    request: z.object({}),
    response: accuracyResponse,
    async handler(ctx): Promise<z.infer<typeof accuracyResponse>> {
      const db = getDb(ctx);
      let runs = await db.select().from(schema.accuracyRuns).orderBy(desc(schema.accuracyRuns.startedAt)).limit(8);

      // First open after the accuracy system ships: audit the existing
      // Premier League cache so there is a real verdict on the data
      // already live. (refreshData validates every league on each run.)
      if (runs.length === 0) {
        const pl = leagueConfig("premier-league");
        const fixtureRows = await db.select().from(schema.fixtures).where(eq(schema.fixtures.league, pl.id));
        const standingRows = await db.select().from(schema.standings).where(eq(schema.standings.league, pl.id)).orderBy(asc(schema.standings.rank));
        if (fixtureRows.length > 0) {
          const fixtures: FixtureInsert[] = fixtureRows.map((r) => ({
            league: r.league, id: r.id, round: r.round, homeTeam: r.homeTeam, awayTeam: r.awayTeam,
            homeBadge: r.homeBadge, awayBadge: r.awayBadge, kickoffUtc: r.kickoffUtc,
            venue: r.venue, homeScore: r.homeScore, awayScore: r.awayScore,
          }));
          const standings: StandingInsert[] = standingRows.map((r) => ({
            league: r.league, team: r.team, rank: r.rank, badge: r.badge, played: r.played, won: r.won,
            drawn: r.drawn, lost: r.lost, goalsFor: r.goalsFor, goalsAgainst: r.goalsAgainst,
            goalDifference: r.goalDifference, points: r.points, form: r.form, zone: r.zone,
          }));
          const checks = runAccuracyChecks(fixtures, standings, pl, null);
          const criticalFailed = checks.some((c) => c.critical && !c.passed);
          const primary = (await getSetting(db, "primary_source")) ?? "TheSportsDB (working primary)";
          await recordRun(db, {
            startedAt: new Date().toISOString(),
            status: criticalFailed ? "blocked" : "verified",
            primarySource: primary,
            crosscheckSource: "Recomputed table from fixtures",
            fixtures, standings, checks, blockedOverwrite: false,
            league: pl,
          });
          if (!criticalFailed) {
            await setSetting(db, "accuracy_status", "verified");
            await setSetting(db, "last_verified_at", new Date().toISOString());
          }
          runs = await db.select().from(schema.accuracyRuns).orderBy(desc(schema.accuracyRuns.startedAt)).limit(8);
        }
      }

      const settings = await getAllSettings(db);
      const latest = runs[0] ? rowToRun(runs[0]) : null;
      const status = settings.get("accuracy_status") ?? (latest ? latest.status : "unknown");
      const lastVerified = settings.get("last_verified_at") ?? settings.get("fixtures_updated") ?? null;
      return {
        status,
        is_stale: status === "blocked" || settings.get("is_stale") === "1",
        last_verified_at: lastVerified,
        last_attempt_at: settings.get("last_attempt_at") ?? (latest ? latest.started_at : null),
        primary_source: settings.get("primary_source") ?? (latest ? latest.primary_source : "TheSportsDB (working primary)"),
        crosscheck_source: settings.get("crosscheck_source") ?? (latest ? latest.crosscheck_source : "Recomputed table from fixtures"),
        official_source: "premierleague.com — official 2026-27 club list",
        football_data_configured: (settings.get("api_key_football_data") ?? "").trim().length > 0,
        api_football_configured: (settings.get("api_key_api_football") ?? "").trim().length > 0,
        latest_run: latest,
        history: runs.map(rowToRun),
        official_teams: [...OFFICIAL_TEAMS_DISPLAY],
      };
    },
  }),

  runValidation: defineAction({
    description: "Runs all accuracy checks against the currently cached fixtures and standings for every league without fetching anything, records one run per league, and returns the Premier League verdict.",
    request: z.object({}),
    response: z.object({ run: runOut, status: z.string() }),
    async handler(ctx) {
      const db = getDb(ctx);
      const primary = (await getSetting(db, "primary_source")) ?? "TheSportsDB (working primary)";
      let plRun: z.infer<typeof runOut> | null = null;
      let plStatus = "verified";
      let plChecks: AccuracyCheck[] = [];
      let plFixturesCount = 0;
      let plStandingsCount = 0;
      for (const league of LEAGUES) {
        const fixtureRows = await db.select().from(schema.fixtures).where(eq(schema.fixtures.league, league.id));
        const standingRows = await db.select().from(schema.standings).where(eq(schema.standings.league, league.id)).orderBy(asc(schema.standings.rank));
        const fixtures: FixtureInsert[] = fixtureRows.map((r) => ({
          league: r.league, id: r.id, round: r.round, homeTeam: r.homeTeam, awayTeam: r.awayTeam,
          homeBadge: r.homeBadge, awayBadge: r.awayBadge, kickoffUtc: r.kickoffUtc,
          venue: r.venue, homeScore: r.homeScore, awayScore: r.awayScore,
        }));
        const standings: StandingInsert[] = standingRows.map((r) => ({
          league: r.league, team: r.team, rank: r.rank, badge: r.badge, played: r.played, won: r.won,
          drawn: r.drawn, lost: r.lost, goalsFor: r.goalsFor, goalsAgainst: r.goalsAgainst,
          goalDifference: r.goalDifference, points: r.points, form: r.form, zone: r.zone,
        }));
        const checks = runAccuracyChecks(fixtures, standings, league, null);
        const criticalFailed = checks.some((c) => c.critical && !c.passed);
        const status = criticalFailed ? "blocked" : "verified";
        await recordRun(db, {
          startedAt: new Date().toISOString(),
          status,
          primarySource: primary,
          crosscheckSource: "Recomputed table from fixtures",
          fixtures, standings, checks, blockedOverwrite: false,
          league,
        });
        await setSetting(db, `accuracy_status_${league.id}`, status);
        if (league.id === "premier-league") {
          plStatus = status;
          plChecks = checks;
          plFixturesCount = fixtures.length;
          plStandingsCount = standings.length;
          if (!criticalFailed) {
            await setSetting(db, "accuracy_status", "verified");
            await setSetting(db, "last_verified_at", new Date().toISOString());
            await setSetting(db, "is_stale", "0");
          } else {
            await setSetting(db, "accuracy_status", "blocked");
            await setSetting(db, "is_stale", "1");
          }
          const runs = await db.select().from(schema.accuracyRuns).where(eq(schema.accuracyRuns.league, league.id)).orderBy(desc(schema.accuracyRuns.startedAt)).limit(1);
          plRun = runs[0] ? rowToRun(runs[0]) : null;
        }
      }
      ctx.invalidateQueries();
      return {
        run: plRun ?? {
          id: "none", started_at: new Date().toISOString(), finished_at: new Date().toISOString(),
          status: plStatus, primary_source: primary, crosscheck_source: "Recomputed table from fixtures",
          official_source: "premierleague.com — official 2026-27 club list",
          fixtures_count: plFixturesCount, teams_count: 0, standings_count: plStandingsCount,
          checks_passed: plChecks.filter((c) => c.passed).length, checks_total: plChecks.length,
          checks: plChecks, failure_reason: "", blocked_overwrite: false,
        },
        status: plStatus,
      };
    },
  }),

  refreshData: defineAction({
    description: "Re-fetches Premier League news, fixtures, standings and transfers through the layered accuracy system; a failed check blocks the overwrite and keeps the last verified cache. Also purges any leftover Championship rows and staging data.",
    request: z.object({}),
    response: refreshResponse,
    async handler(ctx): Promise<z.infer<typeof refreshResponse>> {
      const db = getDb(ctx);
      const season = currentSeason();
      const startedAt = new Date().toISOString();
      const nowIso = startedAt;
      await setSetting(db, "last_attempt_at", nowIso);
      // Purge any Championship data — league removed, nothing of it should remain.
      try {
        await db.delete(schema.articles).where(eq(schema.articles.league, "championship"));
        await db.delete(schema.fixtures).where(eq(schema.fixtures.league, "championship"));
        await db.delete(schema.fixtures).where(eq(schema.fixtures.league, "staging:championship"));
        await db.delete(schema.standings).where(eq(schema.standings.league, "championship"));
        await db.delete(schema.transferNews).where(eq(schema.transferNews.league, "championship"));
        await db.delete(schema.rumours).where(eq(schema.rumours.league, "championship"));
        await db.delete(schema.completedTransfers).where(eq(schema.completedTransfers.league, "championship"));
        await db.delete(schema.accuracyRuns).where(eq(schema.accuracyRuns.league, "championship"));
      } catch { /* tables may be empty on first run */ }

      const { fd: fdKey, af: afKey } = await configuredKeys(db);

      // League-scoped publishers: a publish only ever replaces its own
      // league's rows, and (for transfers and news) an empty list keeps
      // the last good copy.
      const publishNewsFor = async (league: LeagueConfig, items: RawArticle[]) => {
        const stmts: BatchItem<"sqlite">[] = [
          db.delete(schema.articles).where(eq(schema.articles.league, league.id)),
        ];
        for (const a of items) {
          stmts.push(
            db.insert(schema.articles).values({
              league: league.id, id: `${league.id}:${a.url}`, headline: a.headline,
              snippet: a.snippet, source: a.source, url: a.url, publishedAt: a.publishedAt,
            }),
          );
        }
        await replaceAll(db, stmts);
        await setSetting(db, `news_updated_${league.id}`, nowIso);
        await setSetting(db, "news_updated", nowIso);
      };
      const publishTransfersFor = async (
        league: LeagueConfig,
        transferNews: RawArticle[],
        rumourItems: RumourItem[],
        completedDeals: CompletedDeal[],
      ) => {
        const stmts: BatchItem<"sqlite">[] = [];
        if (transferNews.length > 0) {
          stmts.push(db.delete(schema.transferNews).where(eq(schema.transferNews.league, league.id)));
          for (const a of transferNews) {
            stmts.push(db.insert(schema.transferNews).values({
              league: league.id, id: `${league.id}:${a.url}`, headline: a.headline, snippet: a.snippet,
              source: a.source, url: a.url, publishedAt: a.publishedAt,
            }));
          }
        }
        if (rumourItems.length > 0) {
          stmts.push(db.delete(schema.rumours).where(eq(schema.rumours.league, league.id)));
          for (const a of rumourItems) {
            stmts.push(db.insert(schema.rumours).values({
              league: league.id, id: `${league.id}:${a.url}`, headline: a.headline, snippet: a.snippet,
              source: a.source, reportedBy: a.reportedBy, url: a.url, publishedAt: a.publishedAt,
            }));
          }
        }
        if (completedDeals.length > 0) {
          stmts.push(db.delete(schema.completedTransfers).where(eq(schema.completedTransfers.league, league.id)));
          for (const d of completedDeals) {
            stmts.push(db.insert(schema.completedTransfers).values({
              league: league.id,
              id: `${league.id}:${d.player}|${d.fromClub}|${d.toClub}|${d.dealDate}`,
              player: d.player, fromClub: d.fromClub, toClub: d.toClub, fee: d.fee,
              dealDate: d.dealDate, dealDateIso: d.dealDateIso, sourceUrl: d.sourceUrl,
            }));
          }
        }
        if (stmts.length > 0) {
          await replaceAll(db, stmts);
          await setSetting(db, `transfers_updated_${league.id}`, nowIso);
          await setSetting(db, "transfers_updated", nowIso);
        }
      };
      const publishLeagueData = async (league: LeagueConfig, fixtures: FixtureInsert[], standings: StandingInsert[]) => {
        const stmts: BatchItem<"sqlite">[] = [];
        if (fixtures.length > 0) {
          stmts.push(db.delete(schema.fixtures).where(eq(schema.fixtures.league, league.id)));
          for (const f of fixtures) stmts.push(db.insert(schema.fixtures).values(f));
        }
        if (standings.length > 0) {
          stmts.push(db.delete(schema.standings).where(eq(schema.standings.league, league.id)));
          for (const st of standings) stmts.push(db.insert(schema.standings).values(st));
        }
        if (stmts.length > 0) await replaceAll(db, stmts);
        if (fixtures.length > 0) {
          await setSetting(db, `fixtures_updated_${league.id}`, nowIso);
          if (league.id === "premier-league") await setSetting(db, "fixtures_updated", nowIso);
        }
        if (standings.length > 0) {
          await setSetting(db, `standings_updated_${league.id}`, nowIso);
          if (league.id === "premier-league") await setSetting(db, "standings_updated", nowIso);
        }
      };

      // One shared budget of TheSportsDB round requests for the whole
      // refresh (see the sweeping notes above collectFixtures helpers).
      const roundBudget: RoundBudget = { left: 44 };
      const loadFixturesFor = async (key: string): Promise<FixtureInsert[]> => {
        const rows = await db.select().from(schema.fixtures).where(eq(schema.fixtures.league, key));
        return rows.map((r) => ({
          league: r.league, id: r.id, round: r.round, homeTeam: r.homeTeam, awayTeam: r.awayTeam,
          homeBadge: r.homeBadge, awayBadge: r.awayBadge, kickoffUtc: r.kickoffUtc,
          venue: r.venue, homeScore: r.homeScore, awayScore: r.awayScore,
        }));
      };
      const persistStaging = async (league: LeagueConfig, rows: FixtureInsert[]) => {
        const key = `staging:${league.id}`;
        const stmts: BatchItem<"sqlite">[] = [
          db.delete(schema.fixtures).where(eq(schema.fixtures.league, key)),
        ];
        for (const f of rows) {
          stmts.push(db.insert(schema.fixtures).values({ ...f, league: key }));
        }
        if (stmts.length > 1) await replaceAll(db, stmts);
        else await db.delete(schema.fixtures).where(eq(schema.fixtures.league, key));
      };
      const clearStaging = async (league: LeagueConfig) => {
        await db.delete(schema.fixtures).where(eq(schema.fixtures.league, `staging:${league.id}`));
      };

      let anyBlocked = false;
      let anyData = false;
      let plStatus = "verified";
      let plChecksPassed = 0;
      let plChecksTotal = 0;
      let plPrimary = "TheSportsDB (working primary)";

      for (const league of LEAGUES) {
        // Layer 1 — primary fetch. football-data.org covers the Premier
        // League only; every league otherwise runs on TheSportsDB
        // round-by-round (the working primary), recorded honestly.
        let primarySource = "TheSportsDB (working primary)";
        let fixtures: FixtureInsert[] = [];
        let primaryError = "";
        if (league.id === "premier-league" && fdKey) {
          try {
            fixtures = await collectFixturesFootballData(fdKey);
            if (fixtures.length > 0) primarySource = "Football-Data.org";
            else primaryError = "football-data.org returned no matches";
          } catch (e) {
            primaryError = e instanceof Error ? e.message : "football-data.org failed";
          }
        }
        // `staged` means this league's first sweep is still accumulating
        // in the staging area: nothing is checked or published for it
        // yet, and its (empty or previous) published cache stays as is.
        let staged = false;
        let fromStaging = false;
        if (fixtures.length === 0) {
          const published = await loadFixturesFor(league.id);
          if (isCompleteSet(published, league)) {
            const live = liveRoundsFor(published);
            const res = await sweepRounds(league, season, published, live, roundBudget).catch(
              () => ({ rows: published, fetchedRounds: 0 }),
            );
            // Rounds were due but every fetch failed: the source is
            // unreachable, which must read as a failed fetch (blocked,
            // cache kept), never as "nothing changed".
            fixtures = live.length > 0 && res.fetchedRounds === 0 ? [] : res.rows;
          } else {
            const stagingRows = await loadFixturesFor(`staging:${league.id}`);
            const base = stagingRows.map((f) => ({ ...f, league: league.id }));
            const res = await sweepRounds(
              league, season, base, missingRoundsFor(base, league), roundBudget,
            ).catch(() => ({ rows: base, fetchedRounds: 0 }));
            await persistStaging(league, res.rows);
            if (isCompleteSet(res.rows, league)) {
              fixtures = res.rows;
              fromStaging = true;
            } else {
              staged = true;
              fixtures = res.rows;
            }
          }
          if (league.id === "premier-league" && fdKey) {
            primarySource = "TheSportsDB (fallback — football-data.org unavailable)";
          }
        }

        // Layer 2b — API-Football cross-check, Premier League only.
        let external: CrossSummary | null = null;
        let crosscheckSource = "Recomputed table from fixtures";
        if (league.id === "premier-league" && afKey) {
          external = await fetchApiFootballSummary(afKey);
          crosscheckSource = external.ok
            ? "API-Football + recomputed table"
            : "Recomputed table from fixtures (API-Football unavailable)";
        }

        const [news, transferNews, rumourItems, completedDeals] = await Promise.all([
          collectNews(league).catch(() => [] as RawArticle[]),
          collectTransferNews(league).catch(() => [] as RawArticle[]),
          collectRumours(league).catch(() => [] as RumourItem[]),
          collectCompletedTransfers(league).catch(() => [] as CompletedDeal[]),
        ]);
        const standings: StandingInsert[] =
          fixtures.length > 0
            ? computeStandings(
                fixtures.map((f) => ({
                  homeTeam: f.homeTeam, awayTeam: f.awayTeam,
                  homeBadge: f.homeBadge ?? "", awayBadge: f.awayBadge ?? "",
                  kickoffUtc: f.kickoffUtc, homeScore: f.homeScore ?? null, awayScore: f.awayScore ?? null,
                })),
                league,
              )
            : [];

        // Layers 3 + 4 — official club set and fail-closed guards, per league.
        const checks = fixtures.length > 0 ? runAccuracyChecks(fixtures, standings, league, external) : [];
        const criticalFailed = fixtures.length === 0 || checks.some((c) => c.critical && !c.passed);
        if (news.length > 0 || fixtures.length > 0) anyData = true;
        if (league.id === "premier-league") {
          plPrimary = primarySource;
          plChecksPassed = checks.filter((c) => c.passed).length;
          plChecksTotal = checks.length;
        }

        // News and transfers are independent of the fixture guards: each
        // non-empty list replaces its own league's cache either way.
        if (news.length > 0) await publishNewsFor(league, news);
        await publishTransfersFor(league, transferNews, rumourItems, completedDeals);

        if (staged) {
          // First sweep still accumulating: record the progress honestly
          // (the check details show how many rounds are still missing)
          // but do not flag the league blocked and do not touch its
          // published cache. The next refresh resumes the sweep.
          await recordRun(db, {
            startedAt, status: "blocked", primarySource, crosscheckSource,
            fixtures, standings, checks, blockedOverwrite: false, league,
          });
          await setSetting(db, `accuracy_status_${league.id}`, "loading");
          continue;
        }

        if (criticalFailed) {
          // Fail-closed for this league only: its last verified
          // fixtures/standings stay live; the other league is unaffected.
          // A complete staged set that failed the checks is discarded —
          // it may have been fetched from a stale source cache, and
          // keeping it would block the league forever.
          if (fromStaging) await clearStaging(league);
          anyBlocked = true;
          await recordRun(db, {
            startedAt, status: "blocked", primarySource, crosscheckSource,
            fixtures, standings, checks, blockedOverwrite: fixtures.length > 0, league,
          });
          await setSetting(db, `accuracy_status_${league.id}`, "blocked");
          if (league.id === "premier-league") {
            plStatus = "blocked";
            await setSetting(db, "accuracy_status", "blocked");
            await setSetting(db, "is_stale", "1");
            await setSetting(db, "primary_source", primarySource);
            await setSetting(db, "crosscheck_source", crosscheckSource);
          }
          continue;
        }

        // Staging is cleared BEFORE publishing: staged rows share event
        // ids with the rows about to be published (same table, id is the
        // primary key), so publishing first would collide with them.
        await clearStaging(league);
        await publishLeagueData(league, fixtures, standings);
        const status = checks.some((c) => !c.critical && !c.passed) ? "degraded" : "verified";
        await recordRun(db, {
          startedAt, status, primarySource, crosscheckSource,
          fixtures, standings, checks, blockedOverwrite: false, league,
        });
        await setSetting(db, `accuracy_status_${league.id}`, status);
        if (league.id === "premier-league") {
          plStatus = status;
          await setSetting(db, "last_verified_at", nowIso);
          await setSetting(db, "accuracy_status", status);
          await setSetting(db, "is_stale", "0");
          await setSetting(db, "primary_source", primarySource);
          await setSetting(db, "crosscheck_source", crosscheckSource);
          if (primaryError) await setSetting(db, "primary_note", primaryError);
        }
      }

      if (!anyData) {
        await setSetting(db, "accuracy_status", "blocked");
        await setSetting(db, "is_stale", "1");
        throw new Error(
          "The latest didn't load — every source came back empty. Your last verified data is still showing. Try refresh again in a moment.",
        );
      }

      const [articleRows, allFixtureRows, standingRows, tnRows, ruRows, coRows] = await Promise.all([
        db.select().from(schema.articles),
        db.select().from(schema.fixtures),
        db.select().from(schema.standings),
        db.select().from(schema.transferNews),
        db.select().from(schema.rumours),
        db.select().from(schema.completedTransfers),
      ]);
      const fixtureRows = allFixtureRows.filter((r) => r.league === "premier-league");
      ctx.invalidateQueries();
      return {
        ok: true,
        articles: articleRows.length,
        fixtures: fixtureRows.length,
        standings: standingRows.length,
        transfer_news: tnRows.length,
        rumours: ruRows.length,
        completed: coRows.length,
        refreshed_at: nowIso,
        accuracy_status: anyBlocked ? "blocked" : plStatus,
        checks_passed: plChecksPassed,
        checks_total: plChecksTotal,
        blocked: anyBlocked,
        primary_source: plPrimary,
      };
    },
  }),
} satisfies ActionsModule;

const setFollowedResponse = z.object({ ok: z.literal(true), team: z.string() });
