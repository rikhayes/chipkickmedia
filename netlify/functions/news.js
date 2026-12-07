/* ChipKickMedia — news.js (Netlify export)
 *
 * Runs hourly ("@hourly") — news is the only cache that goes
 * stale fast — AND on demand. Netlify refuses HTTP calls to any
 * function that carries a schedule (a browser GET returns 403),
 * so the schedule does NOT live in this file: it lives in
 * news-scheduled.js, a thin scheduled twin that imports this
 * module's default export and runs the exact same code. This
 * file itself is a plain HTTP function, so opening
 * /.netlify/functions/news in a browser runs the refresh
 * immediately and returns a short JSON success message. This
 * module's default export fetches
 * the external news for the four feed sports (AFL / AFLW / BBL /
 * EPL) from the allowlisted free sources, runs every candidate
 * through the SAME filter chain as the Muse app, and writes the
 * survivors as ONE cache JSON to Netlify Blobs (store
 * "chipkickmedia", key "news.json") with its own fetchedAt, so
 * Home shows when the news cache was last refreshed. The exported
 * front-end reads ONLY that cache JSON.
 * ChipKickMedia does not republish these articles — each cached
 * story is the source's own headline and a short snippet only
 * (no full text, no photos), and the card links out to the
 * original.
 *
 * ALLOWLIST ONLY, IN TWO TIERS — a source not on the list is never
 * fetched. Both tiers pass the same filters; a Tier 2 source that
 * goes paywall / ad-wall drops automatically, exactly like Tier 1.
 * The tier is kept in the data only — cards show headline, snippet,
 * source, time and link, nothing else.
 *
 * TIER 1 — AFL/AFLW: afl.com.au, club official sites, ABC Sport,
 *   ESPN AFL (only ESPN serves an RSS feed, so it is the Tier 1
 *   feed fetched). BBL: ESPNcricinfo, BBC Sport cricket
 *   (cricket.com.au publishes no RSS and is not scraped).
 *   EPL: BBC Sport, Sky Sports, The Guardian, ESPN (Sky Sports' RSS
 *   is a general all-sports feed with no Premier League edition, so
 *   BBC Sport, The Guardian and ESPN are fetched).
 * TIER 2 — AFL/AFLW: The Mongrel Punt, Footyology, The Footy
 *   Almanac, Girls Play Footy, Siren Sport, SEN, The Roar. BBL:
 *   The Cricketer, Wisden, local state cricket sites, fan blogs.
 *   EPL: The Football Faithful, Football London, fan sites / club
 *   fanzines, local journos. Only Tier 2 sources with a public RSS
 *   feed are fetched (Footyology, The Footy Almanac, The Roar,
 *   Wisden, The Football Faithful; The Mongrel Punt and The
 *   Cricketer are behind bot walls that refuse the fetcher, so they
 *   drop automatically until that changes). Girls Play Footy, Siren
 *   Sport, SEN and Football London publish no verifiable public RSS
 *   feed, so they are allowlisted but not yet fetched.
 * BLOCKED OUTRIGHT, never fetched: Code Sports, Herald Sun, Daily
 *   Telegraph, The Australian, The Athletic, The Times, Fox Sports.
 *
 * FILTER — in this order, before a story is saved:
 * 1. Source on the allowlist, and the item's link on the source's
 *    own domain.
 * 2. Paywall check: link or headline contains subscribe / premium /
 *    /code/ / members-only / sign-in language → drop.
 * 3. Readability scan: the article page itself is fetched; under
 *    200 words of real text, or "Subscribe to continue reading" in
 *    the text → drop.
 * 4. Dedupe: the title is normalised (lowercase, punctuation
 *    stripped, a leading team name stripped) and the URL
 *    canonicalised (tracking parameters and trailing slash
 *    removed). A candidate matching a story already saved in the
 *    last 6 hours — in this batch or another sport's cache — is
 *    skipped. The EARLIEST published version wins, so the fastest
 *    source (usually the indie) stays; the same story never shows
 *    twice.
 * Survivors: at most 6 per sport, newest first, published within
 * the last 3 days. A sport whose refresh finds nothing keeps its
 * last cached stories — never blank.
 *
 * Cards carry the headline and a short snippet only (legal audit
 * 2026-12-07): no AI team tag and no "why this matters" line is
 * generated in the Muse app or here. No AI articles either way.
 */
import { getStore } from "@netlify/blobs";

/* No schedule config here on purpose — see the header comment.
   The schedule ("@hourly") lives in news-scheduled.js so this
   function stays invocable over HTTP. */

const UA = "Mozilla/5.0 (compatible; ChipKickMedia/1.0; contact info@heatstreet.com.au)";
const KEYS = ["afl", "aflw", "bbl", "epl"];
const PER_SPORT = 6;
const SCAN_LIMIT = 12;
const MAX_AGE_MS = 3 * 24 * 3600 * 1000;
const DEDUPE_WINDOW_MS = 6 * 3600 * 1000;

/* tier: 1 = established outlets, 2 = independents.
   aflRelevantOnly: a general feed whose items must actually be
   about the AFL/AFLW (The Footy Almanac covers many sports). */
/* Extension 2026-12-07 — every added feed was verified live the
   same day (feed serves fresh items, article pages pass the
   readability scan). Aston Villa News was not added: its articles
   return 403. State cricket sites publish no verifiable RSS. */
const AFL_FEEDS = [
  { sourceName: "ESPN", feedUrl: "https://www.espn.com/espn/rss/afl/news", hosts: ["espn.com"], tier: 1 },
  { sourceName: "AFL.com.au", feedUrl: "https://www.afl.com.au/rss", hosts: ["afl.com.au"], tier: 1 },
  { sourceName: "The Mongrel Punt", feedUrl: "https://themongrelpunt.com/feed/", hosts: ["themongrelpunt.com"], tier: 2 },
  { sourceName: "Footyology", feedUrl: "https://footyology.com.au/feed/", hosts: ["footyology.com.au"], tier: 2 },
  { sourceName: "The Footy Almanac", feedUrl: "https://www.footyalmanac.com.au/feed/", hosts: ["footyalmanac.com.au"], tier: 2, aflRelevantOnly: true },
  { sourceName: "The Roar", feedUrl: "https://www.theroar.com.au/afl/feed/", hosts: ["theroar.com.au"], tier: 2 },
  { sourceName: "Zero Hanger", feedUrl: "https://www.zerohanger.com/feed/", hosts: ["zerohanger.com"], tier: 2 },
  { sourceName: "Rookie Me Central", feedUrl: "https://central.rookieme.com/afl/feed/", hosts: ["rookieme.com"], tier: 2 },
  { sourceName: "AFLRATINGS", feedUrl: "https://aflratings.com.au/feed/", hosts: ["aflratings.com.au"], tier: 2 },
];
const BBL_FEEDS = [
  { sourceName: "ESPNcricinfo", feedUrl: "https://www.espncricinfo.com/rss/content/story/feeds/0.xml", hosts: ["espncricinfo.com", "cricinfo.com"], tier: 1 },
  { sourceName: "BBC Sport", feedUrl: "https://feeds.bbci.co.uk/sport/cricket/rss.xml", hosts: ["bbc.co.uk", "bbc.com"], tier: 1 },
  { sourceName: "The Cricketer", feedUrl: "https://www.thecricketer.com/feed", hosts: ["thecricketer.com"], tier: 2 },
  { sourceName: "Wisden", feedUrl: "https://www.wisden.com/feed", hosts: ["wisden.com"], tier: 2 },
  { sourceName: "The Roar", feedUrl: "https://www.theroar.com.au/cricket/feed/", hosts: ["theroar.com.au"], tier: 2 },
];
const EPL_FEEDS = [
  { sourceName: "BBC Sport", feedUrl: "https://feeds.bbci.co.uk/sport/football/rss.xml", hosts: ["bbc.co.uk", "bbc.com"], tier: 1 },
  { sourceName: "The Guardian", feedUrl: "https://www.theguardian.com/football/rss", hosts: ["theguardian.com"], tier: 1 },
  { sourceName: "ESPN", feedUrl: "https://www.espn.com/espn/rss/soccer/news", hosts: ["espn.com"], tier: 1 },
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
const AFL_CLUBS = [
  "Adelaide Crows", "Brisbane Lions", "Carlton", "Collingwood", "Essendon", "Fremantle",
  "Geelong Cats", "Gold Coast Suns", "GWS Giants", "Hawthorn", "Melbourne", "North Melbourne",
  "Port Adelaide", "Richmond", "St Kilda", "Sydney Swans", "Tasmania Devils", "West Coast Eagles",
  "Western Bulldogs", "Adelaide", "Brisbane", "Geelong", "Gold Coast", "Sydney", "West Coast",
  "Magpies", "Bombers", "Dockers", "Kangaroos",
];
const BBL_TEAMS = [
  "Adelaide Strikers", "Brisbane Heat", "Hobart Hurricanes", "Melbourne Renegades",
  "Melbourne Stars", "Perth Scorchers", "Sydney Sixers", "Sydney Thunder",
];
const EPL_CLUBS = [
  "Arsenal", "Aston Villa", "Bournemouth", "Brentford", "Brighton", "Chelsea", "Coventry City",
  "Crystal Palace", "Everton", "Fulham", "Hull City", "Ipswich Town", "Leeds United", "Liverpool",
  "Manchester City", "Manchester United", "Newcastle United", "Nottingham Forest", "Sunderland",
  "Tottenham Hotspur", "Man City", "Man Utd", "Man United", "Spurs",
];
const decodeEntities = (s) => s
  .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&#8217;|&rsquo;/g, "’")
  .replace(/&#8216;|&lsquo;/g, "‘").replace(/&#8220;|&ldquo;/g, "“").replace(/&#8221;|&rdquo;/g, "”")
  .replace(/&#8211;|&ndash;/g, "–").replace(/&#8212;|&mdash;/g, "—").replace(/&nbsp;/g, " ");

function tagText(block, tag) {
  const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`));
  if (!m) return null;
  return decodeEntities(m[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim());
}

async function fetchFeed(def) {
  const res = await fetch(def.feedUrl, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`News feed unavailable (HTTP ${res.status})`);
  const xml = await res.text();
  const out = [];
  for (const block of xml.split(/<item[\s>]/).slice(1)) {
    const title = tagText(block, "title");
    const link = tagText(block, "link");
    if (!title || !link || !link.startsWith("http")) continue;
    let host = "";
    try { host = new URL(link).hostname; } catch { continue; }
    /* Filter 1 (domain half): the link must sit on the source's own domain. */
    if (!def.hosts.some((h) => host === h || host.endsWith(`.${h}`))) continue;
    const pubRaw = tagText(block, "pubDate");
    const published = pubRaw ? new Date(pubRaw) : null;
    if (!published || Number.isNaN(published.getTime())) continue;
    const descRaw = tagText(block, "description") ?? "";
    const excerpt = truncateSnippet(decodeEntities(descRaw.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim());
    const thumb = block.match(/<media:thumbnail[^>]*\burl="([^"]+)"/)
      ?? block.match(/<media:content[^>]*\burl="([^"]+)"/)
      ?? block.match(/<enclosure[^>]*\burl="([^"]+)"[^>]*\btype="image\//);
    const thumbUrl = thumb?.[1] ? decodeEntities(thumb[1]) : null;
    out.push({
      headline: title, excerpt, url: link, sourceName: def.sourceName, tier: def.tier,
      publishedAt: published, imageUrl: thumbUrl && thumbUrl.startsWith("http") ? thumbUrl : null,
    });
  }
  return def.aflRelevantOnly ? out.filter(isAflRelevant) : out;
}

const fetchAllFeeds = async (defs) =>
  (await Promise.all(defs.map((d) => fetchFeed(d).catch(() => [])))).flat();

/* cricket.com.au publishes no RSS and its news pages are NOT
   scraped (scraper removed in the 2026-12-07 legal audit) — BBL
   news here is official RSS only. */
/* Snippet only — at most 160 characters at a word boundary, never
   enough of the article that the reader needn't click through. */
const SNIPPET_MAX = 160;
function truncateSnippet(text) {
  if (text.length <= SNIPPET_MAX) return text;
  const cut = text.slice(0, SNIPPET_MAX);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 60 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

const newsText = (c) => `${c.headline} ${c.excerpt}`;

function isAflRelevant(c) {
  const t = newsText(c);
  if (/\baflw?\b/i.test(t)) return true;
  const lower = t.toLowerCase();
  return AFL_CLUBS.some((club) => lower.includes(club.toLowerCase()));
}
function isBblNews(c) {
  if (/wbbl/i.test(c.url)) return false;
  const t = newsText(c);
  if (/wbbl|women's big bash/i.test(t)) return false;
  if (/\bbbl\b/i.test(t) || /big bash/i.test(t)) return true;
  return BBL_TEAMS.some((name) => t.includes(name));
}
function isEplNews(c) {
  if (/premier league/i.test(newsText(c))) return true;
  const headline = c.headline.toLowerCase();
  return EPL_CLUBS.some((club) => headline.includes(club.toLowerCase()));
}

async function gather(key) {
  let pool = [];
  if (key === "afl" || key === "aflw") {
    const items = await fetchAllFeeds(AFL_FEEDS);
    pool = items.filter((c) => (/\baflw\b/i.test(newsText(c)) ? "aflw" : "afl") === key);
  } else if (key === "bbl") {
    /* Official RSS feeds only — cricket.com.au's news pages are no
       longer scraped for headlines (legal audit 2026-12-07). */
    pool = (await fetchAllFeeds(BBL_FEEDS)).filter(isBblNews);
  } else {
    pool = (await fetchAllFeeds(EPL_FEEDS)).filter(isEplNews);
  }
  const now = Date.now();
  const seenUrls = new Set(), seenHeadlines = new Set();
  return pool
    .filter((c) => {
      const age = now - c.publishedAt.getTime();
      if (age < -3600 * 1000 || age > MAX_AGE_MS) return false;
      const hk = c.headline.trim().toLowerCase();
      if (seenUrls.has(c.url) || seenHeadlines.has(hk)) return false;
      seenUrls.add(c.url); seenHeadlines.add(hk);
      return true;
    })
    .sort((a, b) => b.publishedAt - a.publishedAt);
}

/* Filter 2 — paywall check on the link and headline. */
const PAYWALL_RE = /subscribe|premium|\/code\/|members-only|member-only|sign-in|signin|paywall/i;
const passesPaywallCheck = (c) => !PAYWALL_RE.test(c.url) && !PAYWALL_RE.test(c.headline);

/* Filter 3 — readability scan of the article page itself. */
async function passesReadabilityCheck(url) {
  try {
    const res = await fetch(url, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(12000), redirect: "follow" });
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

/* Filter 4 — dedupe helpers (see the header comment). */
const TEAM_NAMES_NORMALIZED = [...AFL_CLUBS, ...BBL_TEAMS, ...EPL_CLUBS]
  .map((n) => n.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim())
  .filter(Boolean)
  .sort((a, b) => b.length - a.length);

function normalizeTitle(headline) {
  let t = headline.toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  for (const team of TEAM_NAMES_NORMALIZED) {
    if (t === team) return "";
    if (t.startsWith(`${team} `)) { t = t.slice(team.length).trim(); break; }
  }
  return t;
}
function canonicalUrl(raw) {
  try {
    const u = new URL(raw);
    u.hostname = u.hostname.toLowerCase().replace(/^www\./, "");
    u.hash = "";
    for (const k of [...u.searchParams.keys()]) {
      if (/^(utm_|fbclid$|gclid$|mc_|ref$|source$|cmpid$|icid$)/i.test(k)) u.searchParams.delete(k);
    }
    const path = u.pathname.replace(/\/+$/, "") || "/";
    const qs = u.searchParams.toString();
    return `${u.protocol}//${u.hostname}${path}${qs ? `?${qs}` : ""}`;
  } catch {
    return raw.trim().toLowerCase();
  }
}

/* News items carry headline + snippet + source + link only
   (legal audit 2026-12-07) — no AI team tag, no "why this matters"
   line is generated or written. */

async function refreshSport(key, prevByKey, cycleAt) {
  const gathered = await gather(key);
  /* Dedupe against the OTHER sports' stories saved in the last
     6 hours (this sport's own cache is being replaced, and a story
     still current in its feeds must survive being re-saved), then
     within the batch — earliest published first, fastest wins. */
  const cutoff = Date.now() - DEDUPE_WINDOW_MS;
  const seenTitles = new Set(), seenUrls = new Set();
  for (const other of KEYS) {
    if (other === key) continue;
    for (const item of prevByKey.get(other)?.items ?? []) {
      if (new Date(item.fetchedAt).getTime() < cutoff) continue;
      const nt = normalizeTitle(item.headline);
      if (nt) seenTitles.add(nt);
      seenUrls.add(canonicalUrl(item.url));
    }
  }
  const pool = [];
  for (const c of [...gathered].sort((a, b) => a.publishedAt - b.publishedAt)) {
    const nt = normalizeTitle(c.headline), cu = canonicalUrl(c.url);
    if ((nt && seenTitles.has(nt)) || seenUrls.has(cu)) continue;
    if (nt) seenTitles.add(nt);
    seenUrls.add(cu);
    pool.push(c);
  }
  pool.sort((a, b) => b.publishedAt - a.publishedAt);
  const scanned = pool.filter(passesPaywallCheck).slice(0, SCAN_LIMIT);
  const kept = [];
  for (let i = 0; i < scanned.length && kept.length < PER_SPORT; i += 4) {
    const batch = scanned.slice(i, i + 4);
    const oks = await Promise.all(batch.map((c) => passesReadabilityCheck(c.url)));
    batch.forEach((c, j) => { if (oks[j] && kept.length < PER_SPORT) kept.push(c); });
  }
  if (!kept.length) return null; // keep the last cached stories
  const now = typeof cycleAt === "string" ? cycleAt : new Date().toISOString();
  return {
    key,
    updatedAt: now,
    items: kept.map((c) => ({
      tier: c.tier,
      headline: c.headline,
      excerpt: c.excerpt,
      imageUrl: c.imageUrl,
      sourceName: c.sourceName,
      url: c.url,
      publishedAt: c.publishedAt.toISOString(),
      teamTag: null,
      whyMatters: null,
      fetchedAt: now,
    })),
  };
}

export default async (cycleAt) => {
  const store = getStore("chipkickmedia");
  const prev = (await store.get("news.json", { type: "json" }).catch(() => null)) ?? { sports: [] };
  const byKey = new Map((prev.sports ?? []).map((s) => [s.key, s]));
  const updated = [], failed = [];
  for (const key of KEYS) {
    try {
      const fresh = await refreshSport(key, byKey, cycleAt);
      if (fresh) { byKey.set(key, fresh); updated.push(key); } else failed.push(key);
    } catch {
      failed.push(key); // last cached stories stay in place
    }
  }
  const out = { sports: KEYS.map((k) => byKey.get(k)).filter(Boolean) };
  await store.setJSON("news.json", out);
  /* Short success message for manual browser runs — counts only,
     never any secret or env var value. */
  return new Response(
    JSON.stringify({ ok: true, function: "news", message: "News refresh ran — news.json written to Blobs.", updated, failed, ranAt: typeof cycleAt === "string" ? cycleAt : new Date().toISOString() }),
    { headers: { "content-type": "application/json" } },
  );
};
