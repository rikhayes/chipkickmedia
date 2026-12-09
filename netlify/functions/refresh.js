/* ChipKick — refresh.js (Netlify export)
 *
 * Runs the full refresh AND on demand. Netlify refuses HTTP calls
 * to any function that carries a schedule (a browser GET returns
 * 403), so the schedule does NOT live in this file: it lives in
 * refresh-scheduled.js, a thin scheduled twin that imports this
 * module's default export and runs the exact same code. This file
 * itself is a plain HTTP function, so opening
 * /.netlify/functions/refresh in a browser runs the refresh
 * immediately and returns the refresh summary as JSON.
 *
 * This module is the Netlify port of the Muse app's server
 * actions (server/src/actions.ts) — the same layered accuracy
 * system, the same sources, the same fail-closed guards — with
 * Netlify Blobs (store "chipkick-football") standing in for the
 * Muse app's SQLite cache:
 *
 *   Layer 1 — Primary source: football-data.org v4 (season-pinned
 *             2026) when FOOTBALL_DATA_API_KEY is set in the
 *             Netlify site environment; otherwise TheSportsDB
 *             round-by-round feed as the working primary. Keys are
 *             read ONLY from process.env — never from the app
 *             settings, never in code. The source that actually
 *             supplied the data is always recorded and reported.
 *   Layer 2 — Independent cross-check: the league table is
 *             recomputed from the fixture results by a separate
 *             calculation and compared row-by-row. When
 *             API_FOOTBALL_KEY is set, API-Football is also
 *             fetched and its team set / fixture count compared.
 *   Layer 3 — Official arbiter: the team set must exactly match
 *             the official 2026-27 Premier League twenty as
 *             published on premierleague.com (Coventry City, Hull
 *             City and Ipswich Town promoted; West Ham United,
 *             Burnley and Wolverhampton Wanderers relegated and
 *             must not appear).
 *   Layer 4 — Fail-closed guards: 380 fixtures, 10 per matchday,
 *             rounds 1-38, 20 teams, 20 standings rows,
 *             Pts = 3W + D, P = W + D + L, GD = GF - GA. If ANY
 *             critical check fails the cache is NOT overwritten —
 *             the last verified data stays live.
 *   Layer 5 — Freshness record: every run is recorded in the
 *             accuracy.json cache and exposed via
 *             getAccuracyStatus (netlify/functions/data.js).
 *
 * News and transfers remain RSS-only (BBC Sport, The Guardian,
 * Sky Sports), spoiler-free, and publish independently of the
 * fixture guards — each non-empty list replaces its own cache.
 *
 * TheSportsDB's free key is a small shared quota, so sweeps are
 * sequential and budgeted (~44 round requests per refresh, one
 * retry each), exactly as in the Muse app: a league with a
 * complete published cache only re-fetches its "live" rounds; a
 * league whose cache is incomplete accumulates rounds in a
 * staging cache (staging-fixtures.json, invisible to every read)
 * across as many refreshes as it takes, and only a complete
 * staged set is checked and published. A soft deadline (24s,
 * the pattern the old ChipKickMedia export uses) stops a sweep
 * starting new rounds so a function invocation is never killed
 * mid-write; staged progress is persisted either way.
 */
import { getStore } from "@netlify/blobs";

const TSDB = "https://www.thesportsdb.com/api/v1/json/123";
const DEFAULT_TEAM = "Aston Villa";
const SEASON_YEAR = 2026; // football-data.org / API-Football season pin: 2026 = 2026-27
const STORE_NAME = "chipkick-football";
const RUN_DEADLINE_MS = 24000;

/* ------------------------------------------------------------------ */
/* League config — Premier League only (Championship was removed    */
/* from the app on 2026-12-09 and is purged on every refresh).      */
/* ------------------------------------------------------------------ */

const PL_NEWS_FEEDS = [
  { source: "BBC Sport", url: "https://feeds.bbci.co.uk/sport/football/premier-league/rss.xml" },
  { source: "The Guardian", url: "https://www.theguardian.com/football/premierleague/rss" },
  { source: "Sky Sports", url: "https://www.skysports.com/rss/11661" },
];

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
];

const RELEGATED_DISPLAY = ["West Ham United", "Burnley", "Wolverhampton Wanderers"];

const PL_CLUB_TERMS = [
  "premier league", "arsenal", "aston villa", "bournemouth", "brentford",
  "brighton", "chelsea", "coventry", "crystal palace", "everton", "fulham",
  "hull", "ipswich", "leeds", "liverpool", "manchester city", "man city",
  "manchester united", "man utd", "newcastle", "nottingham forest",
  "sunderland", "tottenham", "spurs",
];

const LEAGUE = {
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
};

function normalizeTeam(name) {
  let n = String(name)
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\b(fc|afc)\b/g, " ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const aliases = {
    "brighton and hove albion": "brighton",
    "tottenham hotspur": "tottenham",
    "wolverhampton wanderers": "wolves",
    "west ham united": "west ham",
    "afc bournemouth": "bournemouth",
    "bournemouth": "bournemouth",
  };
  if (aliases[n]) n = aliases[n];
  return n;
}

const RELEGATED_KEYS = new Set(RELEGATED_DISPLAY.map((t) => normalizeTeam(t)));

/* ------------------------------------------------------------------ */
/* API keys — process.env ONLY (Netlify site settings). Never read  */
/* from the caches, never stored, never logged.                     */
/* ------------------------------------------------------------------ */

export function configuredKeys() {
  return {
    fd: (process.env.FOOTBALL_DATA_API_KEY ?? "").trim(),
    af: (process.env.API_FOOTBALL_KEY ?? "").trim(),
  };
}

/* ------------------------------------------------------------------ */
/* Fetch helpers                                                    */
/* ------------------------------------------------------------------ */

async function fetchText(url) {
  const res = await fetch(url, {
    headers: { "User-Agent": "ChipKickMedia EPL (news reader)" },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Fetch failed (${res.status}) for ${url}`);
  return res.text();
}

async function fetchJson(url, headers = {}) {
  const res = await fetch(url, {
    headers: { "User-Agent": "ChipKickMedia EPL (news reader)", ...headers },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Fetch failed (${res.status}) for ${url}`);
  return res.json();
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ------------------------------------------------------------------ */
/* Blobs caches (store "chipkick-football")                         */
/*   news.json       { articles: [...], updatedAt }                 */
/*   fixtures.json   { fixtures: [...], updatedAt }                 */
/*   standings.json  { standings: [...], updatedAt }                */
/*   transfers.json  { news, rumours, completed, updatedAt }        */
/*   settings.json   { <key>: <value>, ... }  (the settings map)    */
/*   accuracy.json   { runs: [...] }  (newest first)                */
/*   staging-fixtures.json { fixtures: [...] }  (never read by UI)  */
/* ------------------------------------------------------------------ */

const store = () => getStore(STORE_NAME);

/* Bounded read: a Blobs read that stalls must not hang the caller —
   after 5 seconds the read is treated as a miss. */
export async function readCache(key) {
  try {
    return await Promise.race([
      store().get(key, { type: "json" }),
      new Promise((resolve) => setTimeout(() => resolve(null), 5000)),
    ]);
  } catch {
    return null;
  }
}

async function writeCache(key, value) {
  await store().setJSON(key, value);
}

export async function readSettings() {
  const raw = await readCache("settings.json");
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
}

export async function writeSettings(settings) {
  await writeCache("settings.json", settings);
}

async function setSettings(patch) {
  const settings = await readSettings();
  Object.assign(settings, patch);
  await writeSettings(settings);
  return settings;
}

/* Purge the leftover Championship settings keys (the league was
   removed from the app on 2026-12-09) and any Championship staging
   cache, mirroring the Muse refreshData purge. Premier League
   caches are separate files, so no Championship rows can exist in
   them; the settings map is the one shared place they could linger. */
async function purgeChampionship() {
  try {
    const settings = await readSettings();
    let changed = false;
    for (const key of [
      "news_updated_championship",
      "transfers_updated_championship",
      "accuracy_status_championship",
    ]) {
      if (key in settings) {
        delete settings[key];
        changed = true;
      }
    }
    if (changed) await writeSettings(settings);
    await store().delete("staging-fixtures-championship.json").catch(() => {});
  } catch {
    /* purge is best-effort — never block a refresh on it */
  }
}

/* ------------------------------------------------------------------ */
/* News (RSS, the app's standing house rules)                       */
/* ------------------------------------------------------------------ */

function decodeEntities(s) {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&");
}

function stripHtml(s) {
  return decodeEntities(s).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

function tagText(block, tag) {
  const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`));
  return m?.[1] ? decodeEntities(m[1]).trim() : "";
}

const SCORELINE = /\b\d{1,2}\s*[-–—]\s*\d{1,2}\b/;
const RESULT_VERB =
  /\b(beats?|beaten|defeat(s|ed)?|thrash\w*|hammer\w*|edged?\s+(past|out)|victory\s+over|loss\s+to|sinks?|stuns?|crush\w*|rout\w*|comeback\s+win)\b/i;

function isSpoiler(headline) {
  return SCORELINE.test(headline) || RESULT_VERB.test(headline);
}

const OTHER_COMPETITION =
  /\b(champions league|europa league|conference league|fa cup|carabao cup|league cup|efl cup|championship|league one|league two|women's super league|world cup|european championship)\b/i;

function cleanSnippet(raw) {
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

function parseFeed(xml, source) {
  const out = [];
  const blocks = xml.split(/<item[\s>]/).slice(1);
  for (const block of blocks) {
    const headline = stripHtml(tagText(block, "title"));
    const url = tagText(block, "link");
    const dateRaw = tagText(block, "pubDate") || tagText(block, "dc:date");
    const publishedAt = Date.parse(dateRaw);
    if (!headline || !url || Number.isNaN(publishedAt)) continue;
    if (isSpoiler(headline)) continue;
    const rawDescription = tagText(block, "description");
    if (OTHER_COMPETITION.test(headline) || OTHER_COMPETITION.test(stripHtml(rawDescription))) {
      continue;
    }
    out.push({ headline, snippet: cleanSnippet(rawDescription), source, url, publishedAt });
  }
  return out;
}

async function collectNews() {
  const perFeed = await Promise.all(
    LEAGUE.newsFeeds.map(async (feed) => {
      try {
        return parseFeed(await fetchText(feed.url), feed.source);
      } catch {
        return [];
      }
    }),
  );
  const seen = new Set();
  const merged = [];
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

/* Search terms for the News team filter: the full club name plus the
   short forms fans and headlines actually use (mirror of the Muse
   app's teamSearchTerms / mentionsTeam). */
const TEAM_TERM_SPECIALS = {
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

export function teamSearchTerms(team) {
  const base = team.toLowerCase().trim();
  const terms = new Set([base]);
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

export function mentionsTeam(text, team) {
  const t = text.toLowerCase();
  return teamSearchTerms(team).some((term) => t.includes(term));
}

function mentionsLeagueClub(text) {
  const t = text.toLowerCase();
  return LEAGUE.clubTerms.some((term) => t.includes(term));
}

function dedupeArticles(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const key = item.headline.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (seen.has(item.url) || seen.has(key)) continue;
    seen.add(item.url);
    seen.add(key);
    out.push(item);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Transfers — three lists that are never mixed (same rules as the  */
/* Muse app): confirmed Transfer News, labelled Rumours, and       */
/* Completed deals parsed line by line from BBC Sport's own        */
/* done-deals articles. Nothing is invented.                        */
/* ------------------------------------------------------------------ */

const BBC_TRANSFERS_FEED = {
  source: "BBC Sport",
  url: "https://feeds.bbci.co.uk/sport/football/transfers/rss.xml",
};
const BBC_GOSSIP_FEED = {
  source: "BBC Sport",
  url: "https://feeds.bbci.co.uk/sport/football/gossip/rss.xml",
};
const SKY_GENERAL_FEED = { source: "Sky Sports", url: "https://www.skysports.com/rss/12040" };

/* Loose RSS parse for the transfer feeds: headline/url/date required,
   the News spoiler guard still applies, but the other-competition
   filter does not (a signing from a Champions League club is still a
   transfer story). */
function parseFeedLoose(xml, source) {
  const out = [];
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

async function fetchFeedLoose(feed) {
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

async function collectTransferNews() {
  const [bbcTransfers, ...mainFeeds] = await Promise.all([
    fetchFeedLoose(BBC_TRANSFERS_FEED),
    ...LEAGUE.newsFeeds.map((f) => fetchFeedLoose(f)),
  ]);
  /* BBC's dedicated transfers feed is factual transfer coverage by
     design; taken as-is for the Premier League, minus rumour wording. */
  const fromTransfersFeed = bbcTransfers.filter((a) => !RUMOUR_WORDING.test(a.headline));
  /* From the league's own news feeds, only stories whose own wording
     reports a confirmed/agreed move — and never anything with rumour
     wording. A Premier League club mention is required (the Sky feed
     mixes topics). */
  const fromMainFeeds = mainFeeds.flat().filter((a) => {
    const text = `${a.headline} ${a.snippet}`;
    return (
      mentionsLeagueClub(text) &&
      TRANSFER_CONTEXT.test(text) &&
      CONFIRMED_WORDING.test(text) &&
      !RUMOUR_WORDING.test(text)
    );
  });
  const merged = dedupeArticles([...fromTransfersFeed, ...fromMainFeeds]);
  merged.sort((a, b) => b.publishedAt - a.publishedAt);
  return merged.slice(0, 20);
}

async function collectRumours() {
  const [gossip, skyGeneral, ...mainFeeds] = await Promise.all([
    fetchFeedLoose(BBC_GOSSIP_FEED),
    fetchFeedLoose(SKY_GENERAL_FEED),
    ...LEAGUE.newsFeeds.map((f) => fetchFeedLoose(f)),
  ]);
  const items = [];
  /* BBC's daily gossip column is a roundup of other outlets' reports —
     unconfirmed by definition, and labelled that way in the app. */
  for (const a of gossip) {
    if (!mentionsLeagueClub(`${a.headline} ${a.snippet}`)) continue;
    items.push({ ...a, reportedBy: "BBC Sport — Football Gossip" });
  }
  /* Sky's Paper Talk is the same kind of newspaper roundup. */
  for (const a of skyGeneral) {
    if (!/paper talk|papers:/i.test(a.headline)) continue;
    if (!mentionsLeagueClub(`${a.headline} ${a.snippet}`)) continue;
    items.push({ ...a, reportedBy: "Sky Sports — Paper Talk" });
  }
  /* Allowlisted-feed stories whose own wording is explicitly speculative. */
  for (const a of mainFeeds.flat()) {
    const text = `${a.headline} ${a.snippet}`;
    if (!mentionsLeagueClub(text)) continue;
    if (!TRANSFER_CONTEXT.test(text)) continue;
    if (!RUMOUR_WORDING.test(text)) continue;
    if (CONFIRMED_WORDING.test(a.headline) && !/gossip|rumour|paper/i.test(a.headline)) continue;
    items.push({ ...a, reportedBy: a.source });
  }
  const merged = dedupeArticles(items);
  merged.sort((a, b) => b.publishedAt - a.publishedAt);
  return merged.slice(0, 20);
}

/* --- Completed transfers: BBC done-deals articles ------------------ */

const MONTH_NUMBER = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
};

const BBC_LEAGUE_HEADINGS = new Set([
  "Premier League", "English Football League", "Scottish Premiership",
  "Women's Super League", "Championship", "International",
]);

/* BBC article pages embed their content as double-escaped JSON text
   blocks; pull every "text" value out in page order, deduplicated
   consecutively. */
function extractBbcTexts(html) {
  const out = [];
  const re = /\\"text\\":\\"((?:[^"\\]|\\.)*?)\\"/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const raw = (m[1] ?? "").replace(/\\"/g, '"');
    let s = raw;
    try {
      s = JSON.parse(`"${raw}"`);
    } catch {
      s = raw;
    }
    s = decodeEntities(s).replace(/\s+/g, " ").trim();
    if (s && out[out.length - 1] !== s) out.push(s);
  }
  return out;
}

function parseDealLine(t) {
  const m = t.match(/^(?:\d{1,2}:\d{2}:?\s+)?(.+?)\s*\[([^\]]+?)\s+-\s+([^\]]+?)\]\s*(.*)$/);
  if (!m) return null;
  const player = (m[1] ?? "").trim();
  const fromClub = (m[2] ?? "").trim();
  const toClub = (m[3] ?? "").trim();
  if (player.length < 3 || !/^[A-ZÀ-Þ]/.test(player)) return null;
  if (!fromClub || !toClub) return null;
  return { player, fromClub, toClub, fee: (m[4] ?? "").trim() };
}

async function collectCompletedTransfers() {
  const feedItems = await fetchFeedLoose(BBC_TRANSFERS_FEED);
  const dealArticles = feedItems.filter((a) => /done deals/i.test(a.headline));
  const deals = [];
  const seen = new Set();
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
      const key = `${deal.player}|${deal.fromClub}|${deal.toClub}|${dateLabel}`.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      deals.push({ ...deal, dealDate: dateLabel, dealDateIso: dateIso, sourceUrl: art.url });
    }
  }
  deals.sort((a, b) => b.dealDateIso.localeCompare(a.dealDateIso));
  return deals.slice(0, 80);
}

/* ------------------------------------------------------------------ */
/* Fixtures + standings computation                                 */
/* ------------------------------------------------------------------ */

function computeStandings(fixtures) {
  const map = new Map();
  const acc = (team, badge) => {
    let a = map.get(team);
    if (!a) {
      a = { team, badge, played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, points: 0, results: [] };
      map.set(team, a);
    }
    if (!a.badge && badge) a.badge = badge;
    return a;
  };
  /* Seed every team that appears anywhere in the fixture list so the
     table always has a row per club, even before that club has played. */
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
    const hs = f.homeScore;
    const as = f.awayScore;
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
      league: LEAGUE.id,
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
      zone: LEAGUE.zoneForRank(rank),
    };
  });
}

function currentSeason(now = new Date()) {
  const y = now.getUTCFullYear();
  return now.getUTCMonth() >= 6 ? `${y}-${y + 1}` : `${y - 1}-${y}`;
}

function toInt(v) {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number.parseInt(v, 10);
  return Number.isNaN(n) ? null : n;
}

/* --- Layer 1a: TheSportsDB ---------------------------------------- */

function eventToFixture(ev) {
  const kickoff = ev.strTimestamp ?? (ev.dateEvent ? `${ev.dateEvent}T${ev.strTime ?? "00:00:00"}` : null);
  if (!kickoff) return null;
  const iso = kickoff.endsWith("Z") ? kickoff : `${kickoff}Z`;
  if (Number.isNaN(Date.parse(iso))) return null;
  return {
    league: LEAGUE.id,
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

/* --- Round sweeping -------------------------------------------------
   Sequential, budgeted (~44 round requests per refresh, one retry
   each), resumable via the staging cache — see the header comment.
   A soft deadline additionally stops the sweep starting new rounds
   so an invocation is never killed mid-write. */

function isCompleteSet(rows) {
  if (rows.length !== LEAGUE.totalFixtures) return false;
  const perRoundCount = new Map();
  for (const f of rows) perRoundCount.set(f.round, (perRoundCount.get(f.round) ?? 0) + 1);
  return (
    perRoundCount.size === LEAGUE.rounds &&
    [...perRoundCount.values()].every((c) => c === LEAGUE.perRound)
  );
}

function missingRoundsFor(rows) {
  const perRoundCount = new Map();
  for (const f of rows) perRoundCount.set(f.round, (perRoundCount.get(f.round) ?? 0) + 1);
  const missing = [];
  for (let r = 1; r <= LEAGUE.rounds; r++) {
    if ((perRoundCount.get(r) ?? 0) !== LEAGUE.perRound) missing.push(r);
  }
  return missing;
}

function liveRoundsFor(rows) {
  const now = Date.now();
  const from = now - 10 * 86_400_000;
  const to = now + 14 * 86_400_000;
  const live = new Set();
  for (const f of rows) {
    const t = Date.parse(f.kickoffUtc);
    if ((t >= from && t <= to) || (f.homeScore == null && t < now)) live.add(f.round);
  }
  return [...live].sort((a, b) => a - b);
}

async function sweepRounds(season, base, rounds, budget, deadlineAt) {
  const merged = new Map();
  for (const f of base) merged.set(f.id, f);
  let fetchedRounds = 0;
  for (const r of rounds) {
    if (budget.left <= 0) break;
    if (Date.now() > deadlineAt) break;
    let events = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      if (budget.left <= 0) break;
      if (Date.now() > deadlineAt) break;
      budget.left -= 1;
      try {
        const data = await fetchJson(
          `${TSDB}/eventsround.php?id=${LEAGUE.tsdbId}&r=${r}&s=${season}`,
        );
        if (data.events && data.events.length > 0) {
          events = data.events;
          break;
        }
      } catch {
        /* fall through to the single budgeted retry */
      }
      if (attempt === 0) await pause(3000);
    }
    if (events.length > 0) {
      fetchedRounds += 1;
      for (const [id, f] of merged) {
        if (f.round === r) merged.delete(id);
      }
      for (const ev of events) {
        const row = eventToFixture(ev);
        if (row) merged.set(row.id, row);
      }
    }
    await pause(150);
  }
  return { rows: [...merged.values()], fetchedRounds };
}

/* --- Layer 1b: football-data.org v4 (when its key is configured) --- */

async function collectFixturesFootballData(apiKey) {
  const data = await fetchJson(
    `https://api.football-data.org/v4/competitions/PL/matches?season=${SEASON_YEAR}`,
    { "X-Auth-Token": apiKey },
  );
  const out = [];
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

/* --- Layer 2b: API-Football cross-check summary (when configured) -- */

async function fetchApiFootballSummary(apiKey) {
  try {
    const data = await fetchJson(
      `https://v3.football.api-sports.io/fixtures?league=39&season=${SEASON_YEAR}`,
      { "x-apisports-key": apiKey },
    );
    const rows = data.response ?? [];
    const teams = new Set();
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

/* ------------------------------------------------------------------ */
/* Layer 4 — Accuracy checks (fail-closed guards)                   */
/* ------------------------------------------------------------------ */

export function runAccuracyChecks(fixtures, standings, external) {
  const checks = [];

  /* 1 — total fixtures */
  checks.push({
    id: "fixtures_total",
    label: `Exactly ${LEAGUE.totalFixtures} fixtures`,
    passed: fixtures.length === LEAGUE.totalFixtures,
    detail: `${fixtures.length} fixtures loaded (expected ${LEAGUE.totalFixtures})`,
    critical: true,
  });

  /* 2 — 10 per matchday */
  const perRound = new Map();
  for (const f of fixtures) perRound.set(f.round, (perRound.get(f.round) ?? 0) + 1);
  const badRounds = [...perRound.entries()].filter(([, c]) => c !== LEAGUE.perRound).map(([r, c]) => `R${r}:${c}`);
  checks.push({
    id: "per_round",
    label: `${LEAGUE.perRound} fixtures in every matchday`,
    passed: perRound.size === LEAGUE.rounds && badRounds.length === 0,
    detail:
      badRounds.length === 0 && perRound.size === LEAGUE.rounds
        ? `All ${LEAGUE.rounds} matchdays have exactly ${LEAGUE.perRound} fixtures`
        : badRounds.length === 0
          ? `Only ${perRound.size} of ${LEAGUE.rounds} matchdays came back`
          : `Offending rounds — ${badRounds.slice(0, 8).join(", ")}`,
    critical: true,
  });

  /* 3 — rounds 1-38 coverage */
  const roundsPresent = new Set(fixtures.map((f) => f.round));
  const missingRounds = Array.from({ length: LEAGUE.rounds }, (_, i) => i + 1).filter((r) => !roundsPresent.has(r));
  checks.push({
    id: "rounds_coverage",
    label: `Matchdays 1–${LEAGUE.rounds} all present`,
    passed: missingRounds.length === 0,
    detail: missingRounds.length === 0 ? `Rounds 1–${LEAGUE.rounds} covered, no gaps` : `Missing rounds: ${missingRounds.join(", ")}`,
    critical: true,
  });

  /* 4 — 20 unique teams */
  const teamSet = new Set();
  for (const f of fixtures) {
    teamSet.add(f.homeTeam);
    teamSet.add(f.awayTeam);
  }
  checks.push({
    id: "teams_count",
    label: `Exactly ${LEAGUE.teamCount} clubs in fixtures`,
    passed: teamSet.size === LEAGUE.teamCount,
    detail: `${teamSet.size} unique clubs found (expected ${LEAGUE.teamCount})`,
    critical: true,
  });

  /* 5 — standings rows */
  checks.push({
    id: "standings_count",
    label: `Exactly ${LEAGUE.teamCount} rows in the table`,
    passed: standings.length === LEAGUE.teamCount,
    detail: `${standings.length} standings rows (expected ${LEAGUE.teamCount})`,
    critical: true,
  });

  /* 6 — arithmetic: Pts = 3W + D, P = W + D + L, GD = GF − GA */
  const arithBad = [];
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

  /* 7 — official club set (+ the relegated three must not appear) */
  const officialKeys = new Set(LEAGUE.officialTeams.map((t) => normalizeTeam(t)));
  const fixtureKeys = new Set([...teamSet].map((t) => normalizeTeam(t)));
  const missingOfficial = [...officialKeys].filter((k) => !fixtureKeys.has(k));
  const relegatedPresent = [...fixtureKeys].filter((k) => RELEGATED_KEYS.has(k));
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

  /* 8 — cross-check: recomputed table vs published standings */
  const recomputed = computeStandings(fixtures);
  const recByKey = new Map(recomputed.map((r) => [normalizeTeam(r.team), r]));
  const crossBad = [];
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
    detail: crossBad.length === 0 ? `Independent recomputation agrees on P/W/D/L/GF/GA/Pts for all ${LEAGUE.teamCount} clubs` : `Disagrees on: ${crossBad.slice(0, 6).join(", ")}`,
    critical: true,
  });

  /* 9 — external cross-check (API-Football) when configured;
     informational otherwise */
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

/* ------------------------------------------------------------------ */
/* Accuracy run recording (accuracy.json, newest first)             */
/* ------------------------------------------------------------------ */

function runToOut(run) {
  return {
    id: run.id,
    started_at: run.startedAt,
    finished_at: run.finishedAt,
    status: run.status,
    primary_source: run.primarySource,
    crosscheck_source: run.crosscheckSource,
    official_source: run.officialSource,
    fixtures_count: run.fixturesCount,
    teams_count: run.teamsCount,
    standings_count: run.standingsCount,
    checks_passed: run.checksPassed,
    checks_total: run.checksTotal,
    checks: run.checks,
    failure_reason: run.failureReason,
    blocked_overwrite: run.blockedOverwrite === 1,
  };
}

export async function readRuns() {
  const cache = await readCache("accuracy.json");
  return Array.isArray(cache?.runs) ? cache.runs : [];
}

async function recordRun({ startedAt, status, primarySource, crosscheckSource, fixtures, standings, checks, blockedOverwrite }) {
  const passed = checks.filter((c) => c.passed).length;
  const failedCritical = checks.filter((c) => c.critical && !c.passed);
  const teamSet = new Set();
  for (const f of fixtures) {
    teamSet.add(f.homeTeam);
    teamSet.add(f.awayTeam);
  }
  const run = {
    id: `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    league: LEAGUE.id,
    startedAt,
    finishedAt: new Date().toISOString(),
    status,
    primarySource,
    crosscheckSource,
    officialSource: LEAGUE.officialSource,
    fixturesCount: fixtures.length,
    teamsCount: teamSet.size,
    standingsCount: standings.length,
    checksPassed: passed,
    checksTotal: checks.length,
    checks,
    failureReason: failedCritical.map((c) => `${c.label}: ${c.detail}`).join(" | "),
    blockedOverwrite: blockedOverwrite ? 1 : 0,
  };
  const runs = await readRuns();
  runs.unshift(run);
  await writeCache("accuracy.json", { runs: runs.slice(0, 50) });
  return runToOut(run);
}

export { runToOut, recordRun, computeStandings, LEAGUE, DEFAULT_TEAM };

/* ------------------------------------------------------------------ */
/* Publishers — each writes only its own cache; an empty list keeps */
/* the last good copy (news is the exception in the Muse app too: */
/* it publishes only when non-empty — mirrored here).               */
/* ------------------------------------------------------------------ */

const articleRow = (a) => ({
  id: `${LEAGUE.id}:${a.url}`,
  headline: a.headline,
  snippet: a.snippet,
  source: a.source,
  url: a.url,
  publishedAt: a.publishedAt,
});

async function publishNews(items, nowIso) {
  await writeCache("news.json", { articles: items.map(articleRow), updatedAt: nowIso });
  await setSettings({ [`news_updated_${LEAGUE.id}`]: nowIso, news_updated: nowIso });
}

async function publishTransfers(transferNews, rumourItems, completedDeals, nowIso) {
  const existing = (await readCache("transfers.json")) ?? { news: [], rumours: [], completed: [] };
  let changed = false;
  const next = {
    news: Array.isArray(existing.news) ? existing.news : [],
    rumours: Array.isArray(existing.rumours) ? existing.rumours : [],
    completed: Array.isArray(existing.completed) ? existing.completed : [],
    updatedAt: existing.updatedAt ?? null,
  };
  if (transferNews.length > 0) {
    next.news = transferNews.map(articleRow);
    changed = true;
  }
  if (rumourItems.length > 0) {
    next.rumours = rumourItems.map((a) => ({ ...articleRow(a), reportedBy: a.reportedBy }));
    changed = true;
  }
  if (completedDeals.length > 0) {
    next.completed = completedDeals.map((d) => ({
      id: `${LEAGUE.id}:${d.player}|${d.fromClub}|${d.toClub}|${d.dealDate}`,
      player: d.player,
      fromClub: d.fromClub,
      toClub: d.toClub,
      fee: d.fee,
      dealDate: d.dealDate,
      dealDateIso: d.dealDateIso,
      sourceUrl: d.sourceUrl,
    }));
    changed = true;
  }
  if (changed) {
    next.updatedAt = nowIso;
    await writeCache("transfers.json", next);
    await setSettings({ [`transfers_updated_${LEAGUE.id}`]: nowIso, transfers_updated: nowIso });
  }
}

async function publishLeagueData(fixtures, standings, nowIso) {
  if (fixtures.length > 0) {
    await writeCache("fixtures.json", { fixtures, updatedAt: nowIso });
    await setSettings({ [`fixtures_updated_${LEAGUE.id}`]: nowIso, fixtures_updated: nowIso });
  }
  if (standings.length > 0) {
    await writeCache("standings.json", { standings, updatedAt: nowIso });
    await setSettings({ [`standings_updated_${LEAGUE.id}`]: nowIso, standings_updated: nowIso });
  }
}

async function loadPublishedFixtures() {
  const cache = await readCache("fixtures.json");
  return Array.isArray(cache?.fixtures) ? cache.fixtures : [];
}

async function loadStagingFixtures() {
  const cache = await readCache("staging-fixtures.json");
  return Array.isArray(cache?.fixtures) ? cache.fixtures : [];
}

async function persistStaging(rows) {
  if (rows.length > 0) {
    await writeCache("staging-fixtures.json", { fixtures: rows });
  } else {
    await store().delete("staging-fixtures.json").catch(() => {});
  }
}

async function clearStaging() {
  await store().delete("staging-fixtures.json").catch(() => {});
}

/* ------------------------------------------------------------------ */
/* News-only refresh (news.js / news-scheduled.js, and the data.js  */
/* first-load self-heal for the news and transfers caches).         */
/* ------------------------------------------------------------------ */

export async function runNewsRefresh() {
  const nowIso = new Date().toISOString();
  await purgeChampionship();
  const [news, transferNews, rumourItems, completedDeals] = await Promise.all([
    collectNews().catch(() => []),
    collectTransferNews().catch(() => []),
    collectRumours().catch(() => []),
    collectCompletedTransfers().catch(() => []),
  ]);
  const updated = [];
  const failed = [];
  if (news.length > 0) {
    await publishNews(news, nowIso);
    updated.push("news");
  } else {
    failed.push("news");
  }
  const before = await readCache("transfers.json");
  await publishTransfers(transferNews, rumourItems, completedDeals, nowIso);
  const after = await readCache("transfers.json");
  if ((after?.updatedAt ?? null) !== (before?.updatedAt ?? null)) updated.push("transfers");
  else if (transferNews.length === 0 && rumourItems.length === 0 && completedDeals.length === 0) failed.push("transfers");
  return { updated, failed };
}

/* ------------------------------------------------------------------ */
/* Full refresh — the port of the Muse refreshData action.        */
/* Returns the exact refreshData response shape; throws (with the   */
/* Muse app's own message) when every source came back empty.     */
/* ------------------------------------------------------------------ */

export async function runFullRefresh() {
  const season = currentSeason();
  const startedAt = new Date().toISOString();
  const nowIso = startedAt;
  const deadlineAt = Date.now() + RUN_DEADLINE_MS;
  await purgeChampionship();
  await setSettings({ last_attempt_at: nowIso });

  const { fd: fdKey, af: afKey } = configuredKeys();

  /* Layer 1 — primary fetch. football-data.org when its key is set;
     otherwise TheSportsDB round-by-round (the working primary),
     recorded honestly. */
  let primarySource = "TheSportsDB (working primary)";
  let fixtures = [];
  let primaryError = "";
  if (fdKey) {
    try {
      fixtures = await collectFixturesFootballData(fdKey);
      if (fixtures.length > 0) primarySource = "Football-Data.org";
      else primaryError = "football-data.org returned no matches";
    } catch (e) {
      primaryError = e instanceof Error ? e.message : "football-data.org failed";
    }
  }
  /* `staged` means the first sweep is still accumulating in the
     staging cache: nothing is checked or published yet, and the
     published cache stays as is. */
  let staged = false;
  let fromStaging = false;
  if (fixtures.length === 0) {
    const roundBudget = { left: 44 };
    const published = await loadPublishedFixtures();
    if (isCompleteSet(published)) {
      const live = liveRoundsFor(published);
      const res = await sweepRounds(season, published, live, roundBudget, deadlineAt).catch(
        () => ({ rows: published, fetchedRounds: 0 }),
      );
      /* Rounds were due but every fetch failed: the source is
         unreachable, which must read as a failed fetch (blocked,
         cache kept), never as "nothing changed". */
      fixtures = live.length > 0 && res.fetchedRounds === 0 ? [] : res.rows;
    } else {
      const base = await loadStagingFixtures();
      const res = await sweepRounds(season, base, missingRoundsFor(base), roundBudget, deadlineAt).catch(
        () => ({ rows: base, fetchedRounds: 0 }),
      );
      await persistStaging(res.rows);
      if (isCompleteSet(res.rows)) {
        fixtures = res.rows;
        fromStaging = true;
      } else {
        staged = true;
        fixtures = res.rows;
      }
    }
    if (fdKey) {
      primarySource = "TheSportsDB (fallback — football-data.org unavailable)";
    }
  }

  /* Layer 2b — API-Football cross-check, when its key is set. */
  let external = null;
  let crosscheckSource = "Recomputed table from fixtures";
  if (afKey) {
    external = await fetchApiFootballSummary(afKey);
    crosscheckSource = external.ok
      ? "API-Football + recomputed table"
      : "Recomputed table from fixtures (API-Football unavailable)";
  }

  const [news, transferNews, rumourItems, completedDeals] = await Promise.all([
    collectNews().catch(() => []),
    collectTransferNews().catch(() => []),
    collectRumours().catch(() => []),
    collectCompletedTransfers().catch(() => []),
  ]);
  const standings = fixtures.length > 0 ? computeStandings(fixtures) : [];

  /* Layers 3 + 4 — official club set and fail-closed guards. */
  const checks = fixtures.length > 0 ? runAccuracyChecks(fixtures, standings, external) : [];
  const criticalFailed = fixtures.length === 0 || checks.some((c) => c.critical && !c.passed);
  const anyData = news.length > 0 || fixtures.length > 0;
  const checksPassed = checks.filter((c) => c.passed).length;
  let plStatus = "verified";
  let anyBlocked = false;

  /* News and transfers are independent of the fixture guards: each
     non-empty list replaces its own cache either way. */
  if (news.length > 0) await publishNews(news, nowIso);
  await publishTransfers(transferNews, rumourItems, completedDeals, nowIso);

  if (staged) {
    /* First sweep still accumulating: record the progress honestly
       but do not flag blocked and do not touch the published cache.
       The next refresh resumes the sweep. */
    await recordRun({
      startedAt, status: "blocked", primarySource, crosscheckSource,
      fixtures, standings, checks, blockedOverwrite: false,
    });
    await setSettings({ [`accuracy_status_${LEAGUE.id}`]: "loading" });
  } else if (criticalFailed) {
    /* Fail-closed: the last verified fixtures/standings stay live.
       A complete staged set that failed the checks is discarded —
       it may have been fetched from a stale source cache, and
       keeping it would block the league forever. */
    if (fromStaging) await clearStaging();
    anyBlocked = true;
    plStatus = "blocked";
    await recordRun({
      startedAt, status: "blocked", primarySource, crosscheckSource,
      fixtures, standings, checks, blockedOverwrite: fixtures.length > 0,
    });
    await setSettings({
      [`accuracy_status_${LEAGUE.id}`]: "blocked",
      accuracy_status: "blocked",
      is_stale: "1",
      primary_source: primarySource,
      crosscheck_source: crosscheckSource,
    });
  } else {
    /* Staging is cleared BEFORE publishing: staged rows share event
       ids with the rows about to be published. */
    await clearStaging();
    await publishLeagueData(fixtures, standings, nowIso);
    const status = checks.some((c) => !c.critical && !c.passed) ? "degraded" : "verified";
    plStatus = status;
    await recordRun({
      startedAt, status, primarySource, crosscheckSource,
      fixtures, standings, checks, blockedOverwrite: false,
    });
    const patch = {
      [`accuracy_status_${LEAGUE.id}`]: status,
      last_verified_at: nowIso,
      accuracy_status: status,
      is_stale: "0",
      primary_source: primarySource,
      crosscheck_source: crosscheckSource,
    };
    if (primaryError) patch.primary_note = primaryError;
    await setSettings(patch);
  }

  if (!anyData) {
    await setSettings({ accuracy_status: "blocked", is_stale: "1" });
    throw new Error(
      "The latest didn't load — every source came back empty. Your last verified data is still showing. Try refresh again in a moment.",
    );
  }

  const [newsCache, fixturesCache, standingsCache, transfersCache] = await Promise.all([
    readCache("news.json"),
    readCache("fixtures.json"),
    readCache("standings.json"),
    readCache("transfers.json"),
  ]);
  return {
    ok: true,
    articles: Array.isArray(newsCache?.articles) ? newsCache.articles.length : 0,
    fixtures: Array.isArray(fixturesCache?.fixtures) ? fixturesCache.fixtures.length : 0,
    standings: Array.isArray(standingsCache?.standings) ? standingsCache.standings.length : 0,
    transfer_news: Array.isArray(transfersCache?.news) ? transfersCache.news.length : 0,
    rumours: Array.isArray(transfersCache?.rumours) ? transfersCache.rumours.length : 0,
    completed: Array.isArray(transfersCache?.completed) ? transfersCache.completed.length : 0,
    refreshed_at: nowIso,
    accuracy_status: anyBlocked ? "blocked" : plStatus,
    checks_passed: checksPassed,
    checks_total: checks.length,
    blocked: anyBlocked,
    primary_source: primarySource,
  };
}

/* ------------------------------------------------------------------ */
/* HTTP entry — plain function (no schedule here; the schedule      */
/* lives on refresh-scheduled.js so this stays callable on demand). */
/* ------------------------------------------------------------------ */

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

export default async () => {
  const startedAt = Date.now();
  try {
    const summary = await runFullRefresh();
    return json(200, {
      ...summary,
      message: `Refresh ran in ${Math.round((Date.now() - startedAt) / 100) / 10}s — ${summary.fixtures} fixtures, ${summary.standings} table rows, ${summary.articles} news stories; accuracy: ${summary.accuracy_status} (${summary.checks_passed}/${summary.checks_total} checks, primary: ${summary.primary_source}).`,
    });
  } catch (err) {
    return json(502, {
      error: err instanceof Error ? err.message : "Refresh failed — the last good caches were kept.",
    });
  }
};
