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
 * the external news for the 15 leagues (AFL / AFLW / BBL / BBLW,
 * the eleven football leagues) from the allowlisted
 * free sources. News is never gated by the off-season rule: a
 * finished league's news keeps refreshing hourly as normal. Every story is tagged to exactly ONE league on
 * ingest — the AFL pool splits AFL vs AFLW, the cricket pool
 * splits BBL vs BBLW strictly, and the football pool is tagged
 * per league by classifyFootballLeague (league keywords, then
 * club names); a football story that cannot be confidently
 * tagged is dropped from every football feed. Runs every candidate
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
 *   feed fetched). BBL: Cricket Australia (cricket.com.au's
 *   official RSS — added 2026-12-08; it DOES publish RSS now and
 *   its pages are still never scraped), ESPNcricinfo, BBC Sport
 *   cricket. ESPNcricinfo's CDN 403s every article page for this
 *   fetcher (Akamai), so it is exempted from the readability scan
 *   only (skipReadabilityCheck) — the paywall check still applies
 *   and its feed description is the snippet shown. No other source
 *   is exempted.
 *   EPL: BBC Sport, Sky Sports, The Guardian, ESPN (Sky Sports' RSS
 *   is a general all-sports feed with no Premier League edition, so
 *   BBC Sport, The Guardian and ESPN are fetched).
 * TIER 2 — AFL/AFLW: The Mongrel Punt, Footyology, The Footy
 *   Almanac, Girls Play Footy, Siren Sport, SEN, The Roar. BBL:
 *   Wisden, local state cricket sites, fan blogs. (The Cricketer —
 *   403 bot wall at feed level — and The Roar's cricket feed —
 *   RSS frozen at January 2026 items — were removed from the BBL
 *   pool 2026-12-08 after re-verification: both served nothing.)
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
 * Survivors: at most 8 per league, newest first, published within
 * the last 3 days. A league whose refresh finds nothing keeps its
 * last cached stories — never blank. Feed pools are shared across
 * a family's leagues (one fetch per pool per pass, cached
 * in-process for five minutes).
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
const KEYS = [
  "afl", "aflw", "bbl", "bblw",
  "pl", "pd", "sa", "bl1", "fl1", "ppl", "elc", "cl",
  "alm", "alw", "scot",
];
const PER_SPORT = 8;
const SCAN_LIMIT = 16;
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
  /* Cricket Australia's official RSS (added 2026-12-08, verified
     live the same day: 35 items, fresh BBL stories daily in
     season, article pages pass the readability scan). Its item
     links are RELATIVE (/news/…) — fetchFeed resolves them
     against the feed URL. ESPNcricinfo is exempted from the
     readability scan only (see the header comment). The Cricketer
     and The Roar's cricket feed were removed 2026-12-08 (403 bot
     wall / frozen January 2026 RSS — both re-verified). */
  { sourceName: "cricket.com.au", feedUrl: "https://www.cricket.com.au/news/rss", hosts: ["cricket.com.au"], tier: 1 },
  { sourceName: "ESPNcricinfo", feedUrl: "https://www.espncricinfo.com/rss/content/story/feeds/0.xml", hosts: ["espncricinfo.com", "cricinfo.com"], tier: 1, skipReadabilityCheck: true },
  { sourceName: "BBC Sport", feedUrl: "https://feeds.bbci.co.uk/sport/cricket/rss.xml", hosts: ["bbc.co.uk", "bbc.com"], tier: 1 },
  { sourceName: "Wisden", feedUrl: "https://www.wisden.com/feed", hosts: ["wisden.com"], tier: 2 },
];
const FOOTBALL_FEEDS = [
  { sourceName: "BBC Sport", feedUrl: "https://feeds.bbci.co.uk/sport/football/rss.xml", hosts: ["bbc.co.uk", "bbc.com"], tier: 1 },
  { sourceName: "The Guardian", feedUrl: "https://www.theguardian.com/football/rss", hosts: ["theguardian.com"], tier: 1 },
  { sourceName: "ESPN", feedUrl: "https://www.espn.com/espn/rss/soccer/news", hosts: ["espn.com"], tier: 1 },
  /* The official A-Leagues site (added 2026-12-08, verified live
     the same day) — the only wired source that carries A-League
     Men / Women stories; the UK feeds above carry none, which is
     why alm / alw news was always empty. */
  { sourceName: "aleagues.com.au", feedUrl: "https://aleagues.com.au/feed", hosts: ["aleagues.com.au"], tier: 1 },
  /* Sky Sports' news feed (added 2026-12-08 for the restored
     European leagues; verified live the same day). A general
     sports feed: only items the league classifier tags to a
     covered football league survive, and its NFL items are
     dropped by the NFL guard like every other pool's. */
  { sourceName: "Sky Sports", feedUrl: "https://www.skysports.com/rss/12040", hosts: ["skysports.com"], tier: 1 },
  /* League-section feeds for the 2026-12-08 API-Sports leagues —
     verified live 2026-12-08 as real RSS: BBC Sport's Scottish
     Premiership feed and The Guardian's Scottish Premiership
     section feed. (The Guardian's Saudi Pro League and MLS
     section feeds went with those leagues in the 2026-12-08
     cut.) */
  { sourceName: "BBC Sport", feedUrl: "https://feeds.bbci.co.uk/sport/football/scottish-premiership/rss.xml", hosts: ["bbc.co.uk", "bbc.com"], tier: 1 },
  { sourceName: "The Guardian", feedUrl: "https://www.theguardian.com/football/scottish-premiership/rss", hosts: ["theguardian.com"], tier: 1 },
  /* Dedicated league feeds for Serie A and the Primeira Liga
     (added 2026-12-08, mirroring server/src/actions.ts). Neither
     league had a dedicated feed: both subsisted on the odd
     tagged item in the UK general feeds, so any run where those
     items rotated out — or their article fetches failed — left
     the league with zero stories (sa / ppl in the failed list).
     Both feeds verified live 2026-12-08 (fresh items the same
     day, article pages pass the readability scan): Football
     Italia, the English-language Serie A specialist (20 fresh
     items, 8+ classifying to Serie A on the day, articles
     ~1,200 words, no paywall), and Notícias ao Minuto's sports
     feed (one of Portugal's biggest news outlets, UTF-8 with
     clean titles; several fresh Primeira Liga items a day).
     Rejected after live testing the same day: Record (titles
     are double-escaped CDATA that would render with literal
     <![CDATA[ ]]> wrappers, and the feed is ISO-8859-1),
     Maisfutebol (article pages return 403 to this fetcher —
     every story would die at the readability scan), PortuGOAL
     (no working RSS), O Jogo (403), A Bola and SAPO Desporto
     (no feed found). */
  { sourceName: "Football Italia", feedUrl: "https://football-italia.net/feed/", hosts: ["football-italia.net"], tier: 2 },
  { sourceName: "Notícias ao Minuto", feedUrl: "https://www.noticiasaominuto.com/rss/desporto", hosts: ["noticiasaominuto.com"], tier: 1 },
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
    let link = tagText(block, "link");
    /* cricket.com.au's RSS serves RELATIVE item links
       (/news/4620411/…) — resolve them against the feed URL so
       they become the absolute article URLs the host check below
       and the card's link need. Any other relative link resolves
       the same standard way; an unresolvable one is dropped. */
    if (link && !link.startsWith("http")) {
      try { link = new URL(link, def.feedUrl).href; } catch { link = null; }
    }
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
    const categories = [...block.matchAll(/<category[^>]*>([\s\S]*?)<\/category>/g)]
      .map((m) => decodeEntities((m[1] ?? "").replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join(" ");
    const thumb = block.match(/<media:thumbnail[^>]*\burl="([^"]+)"/)
      ?? block.match(/<media:content[^>]*\burl="([^"]+)"/)
      ?? block.match(/<enclosure[^>]*\burl="([^"]+)"[^>]*\btype="image\//);
    const thumbUrl = thumb?.[1] ? decodeEntities(thumb[1]) : null;
    out.push({
      headline: title, excerpt, url: link, sourceName: def.sourceName, tier: def.tier,
      publishedAt: published, imageUrl: thumbUrl && thumbUrl.startsWith("http") ? thumbUrl : null,
      categories, skipReadabilityCheck: def.skipReadabilityCheck === true,
    });
  }
  return def.aflRelevantOnly ? out.filter(isAflRelevant) : out;
}

const fetchAllFeeds = async (defs) =>
  (await Promise.all(defs.map((d) => fetchFeed(d).catch(() => [])))).flat();

/* cricket.com.au DOES publish an official RSS feed (in the pool
   since 2026-12-08 — the earlier "no RSS" note was out of date);
   its news pages are still NOT scraped (scraper removed in the
   2026-12-07 legal audit) — BBL news here is official RSS only. */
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
/* Everything the league classifiers may read: headline, excerpt
   and the feed item's own category tags. */
const tagTextAll = (c) => `${newsText(c)} ${c.categories ?? ""}`.trim();

function isAflRelevant(c) {
  const t = newsText(c);
  if (/\baflw?\b/i.test(t)) return true;
  const lower = t.toLowerCase();
  return AFL_CLUBS.some((club) => lower.includes(club.toLowerCase()));
}

/* Men's / women's separation — AFL vs AFLW, BBL vs BBLW and
   A-League Men vs A-League Women are DIFFERENT leagues; a story
   files under exactly one of each pair and the women's marker
   always wins. The old AFL rule (the letters "AFLW", or "aflw"
   in the URL) missed real AFLW stories naming only the people
   involved — e.g. Essendon's AFLW coaching announcement (head
   coach Cameron Joyce, with Emma Kearney and Alicia Eva as
   assistants) filed under AFL. The checks add the feed's own
   category tags, "women's" phrasing, and the AFLW people a story
   can name instead of the league. data.js runs the same checks
   at read time, so a story cached under the wrong half of a pair
   is re-filed on read. */
const AFLW_PERSONNEL = ["Cameron Joyce", "Emma Kearney", "Alicia Eva"];
export function isAflwText(text, url) {
  if (/aflw/i.test(url)) return true;
  if (/\baflw\b/i.test(text)) return true;
  if (/afl women|women'?s afl/i.test(text)) return true;
  if (/women'?s/i.test(text)) return true;
  const lower = text.toLowerCase();
  return AFLW_PERSONNEL.some((name) => lower.includes(name.toLowerCase()));
}
export function isAflwNews(c) {
  return isAflwText(tagTextAll(c), c.url);
}
export function isWbblText(text, url) {
  if (/wbbl/i.test(url)) return true;
  return /\bwbbl\b|women'?s big bash|\bbbl women/i.test(text);
}
export function isWbblNews(c) {
  return isWbblText(tagTextAll(c), c.url);
}
export function isBblNews(c) {
  if (isWbblNews(c)) return false;
  const t = tagTextAll(c);
  if (/\bbbl\b/i.test(t) || /big bash/i.test(t)) return true;
  return BBL_TEAMS.some((name) => t.includes(name));
}

/* Football tagging — every football story is filed under exactly
   ONE league: league keywords (headline + excerpt) first, then
   club names (headline only). A story that matches nothing
   confidently returns null and is dropped from every football
   feed — it never leaks into a league it doesn't belong to. */
const FOOTBALL_TEAM_LEAGUES = [
  { key: "pl", clubs: EPL_CLUBS },
  { key: "pd", clubs: ["Real Madrid", "Barcelona", "Atlético Madrid", "Atletico Madrid", "Sevilla", "Valencia", "Villarreal", "Real Sociedad", "Athletic Club", "Athletic Bilbao", "Real Betis", "Celta Vigo", "Getafe", "Espanyol", "Girona", "Mallorca", "Osasuna", "Rayo Vallecano", "Alavés", "Alaves", "Elche", "Levante", "Real Oviedo"] },
  { key: "sa", clubs: ["Inter Milan", "AC Milan", "Juventus", "Napoli", "Roma", "Lazio", "Atalanta", "Fiorentina", "Bologna", "Torino", "Udinese", "Genoa", "Como", "Sassuolo", "Cagliari", "Lecce", "Parma", "Pisa", "Cremonese", "Hellas Verona"] },
  { key: "bl1", clubs: ["Bayern Munich", "Borussia Dortmund", "Bayer Leverkusen", "RB Leipzig", "Stuttgart", "Eintracht Frankfurt", "Wolfsburg", "Borussia Mönchengladbach", "Borussia Monchengladbach", "Freiburg", "Hoffenheim", "Mainz", "Augsburg", "Werder Bremen", "Union Berlin", "St. Pauli", "Hamburg", "Heidenheim", "Köln", "Koln"] },
  /* "Nice", "Angers", "Lens" and "Brest" are ordinary English
     words too — as bare substring matches they would tag
     unrelated headlines, so they are left to the Ligue 1
     keyword below. */
  { key: "fl1", clubs: ["Paris Saint-Germain", "Marseille", "Monaco", "Lille", "Lyon", "Strasbourg", "Rennes", "Toulouse", "Auxerre", "Le Havre", "Nantes", "Lorient", "Metz", "Paris FC"] },
  { key: "ppl", clubs: ["Sporting CP", "Benfica", "Porto", "Braga", "Vitória Guimarães", "Vitoria Guimaraes", "Santa Clara", "Gil Vicente", "Moreirense", "Rio Ave", "Famalicão", "Famalicao", "Estoril", "Arouca", "Casa Pia", "Nacional", "Estrela Amadora", "Tondela", "Alverca"] },
  { key: "elc", clubs: ["Birmingham City", "Blackburn Rovers", "Bristol City", "Charlton Athletic", "Derby County", "Leicester City", "Middlesbrough", "Millwall", "Norwich City", "Oxford United", "Portsmouth", "Preston North End", "Queens Park Rangers", "Sheffield United", "Sheffield Wednesday", "Stoke City", "Swansea City", "Watford", "West Bromwich Albion", "Wrexham"] },
  { key: "alm", clubs: ["Sydney FC", "Melbourne Victory", "Melbourne City", "Western Sydney Wanderers", "Brisbane Roar", "Adelaide United", "Perth Glory", "Wellington Phoenix", "Central Coast Mariners", "Newcastle Jets", "Macarthur FC", "Western United", "Auckland FC"] },
  { key: "scot", clubs: ["Celtic", "Rangers", "Heart of Midlothian", "Hibernian", "Aberdeen", "Dundee United", "Dundee", "Motherwell", "Kilmarnock", "St Mirren", "St Johnstone", "Falkirk", "Livingston"] },
];

export function classifyFootballLeague(c) {
  const t = tagTextAll(c).replace(/[\u2018\u2019]/g, "'");
  if (/club world cup/i.test(t)) return null;
  if (/women'?s champions league/i.test(t)) return null;
  if (/women'?s world cup/i.test(t)) return null;
  if (/women'?s|lionesses|matildas/i.test(t) && /world cup/i.test(t)) return null;
  if (/women'?s (european championship|euros?\b)|lionesses/i.test(t) && /\beuro/i.test(t)) return null;
  if (/women'?s super league|\bwsl\b/i.test(t)) return null;
  /* League keywords, most specific first. A-League Women is
     checked before A-League Men — different leagues, and a
     women's story never files under the men: its name in either
     word order, its naming-rights name (the women's comp is the
     Ninja A-League; the men's is the Isuzu UTE A-League), or an
     A-League Women URL all file it under alw. */
  if (/scottish premiership|\bspfl\b/i.test(t)) return "scot";
  if (/a-?league women|women'?s a-?league|ninja a-?league/i.test(t)) return "alw";
  if (/a-?league[-/ ]women/i.test(c.url)) return "alw";
  if (/isuzu ute a-?league/i.test(t)) return "alm";
  if (/champions league/i.test(t)) return "cl";
  if (/la ?liga/i.test(t)) return "pd";
  if (/serie a/i.test(t)) return "sa";
  if (/bundesliga/i.test(t)) return "bl1";
  if (/ligue 1/i.test(t)) return "fl1";
  if (/primeira liga|liga portugal/i.test(t)) return "ppl";
  if (/efl championship|english championship|championship play-?offs?/i.test(t)) return "elc";
  if (/premier league/i.test(t)) return "pl";
  if (/\ba-?league\b/i.test(t)) return "alm";
  const headline = c.headline.toLowerCase();
  /* A women's club story belongs to no covered men's league —
     dropped, unless it names an A-League club, in which case it
     is an A-League Women story (the two A-Leagues share clubs). */
  const almEntry = FOOTBALL_TEAM_LEAGUES.find((e) => e.key === "alm");
  if (/women/i.test(c.headline)) {
    return almEntry && almEntry.clubs.some((club) => headline.includes(club.toLowerCase()))
      ? "alw"
      : null;
  }
  for (const entry of FOOTBALL_TEAM_LEAGUES) {
    if (entry.clubs.some((club) => headline.includes(club.toLowerCase()))) {
      if (entry.key === "alm" && /women|matildas/i.test(t)) return "alw";
      return entry.key;
    }
  }
  return null;
}

/* NFL / American football — never in this app, under any pill.
   Full franchise names only for the clubs (bare nicknames collide
   with Australian clubs); "Bills" and "Patriots" are matched bare
   because no covered club carries either name. */
const NFL_TEAM_NAMES = [
  "Arizona Cardinals", "Atlanta Falcons", "Baltimore Ravens", "Buffalo Bills",
  "Carolina Panthers", "Chicago Bears", "Cincinnati Bengals", "Cleveland Browns",
  "Dallas Cowboys", "Denver Broncos", "Detroit Lions", "Green Bay Packers",
  "Houston Texans", "Indianapolis Colts", "Jacksonville Jaguars", "Kansas City Chiefs",
  "Las Vegas Raiders", "Los Angeles Chargers", "Los Angeles Rams", "Miami Dolphins",
  "Minnesota Vikings", "New England Patriots", "New Orleans Saints", "New York Giants",
  "New York Jets", "Philadelphia Eagles", "Pittsburgh Steelers", "San Francisco 49ers",
  "Seattle Seahawks", "Tampa Bay Buccaneers", "Tennessee Titans", "Washington Commanders",
];
const NFL_TEXT_RE = /\bnfl\b|national football league|super bowl|american football|\bquarterback\b|\bbills\b|\bpatriots\b/i;
function isNflNews(c) {
  if (/\/nfl\//i.test(c.url)) return true;
  const t = newsText(c);
  if (NFL_TEXT_RE.test(t)) return true;
  const lower = t.toLowerCase();
  return NFL_TEAM_NAMES.some((name) => lower.includes(name));
}

/* Feed pools are shared across a family's keys, so one refresh
   pass fetches each pool once, not once per key. */
const feedPoolCache = new Map();
async function fetchPoolCached(name, defs) {
  const hit = feedPoolCache.get(name);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.data;
  const data = await fetchAllFeeds(defs);
  feedPoolCache.set(name, { at: Date.now(), data });
  return data;
}

async function gather(key) {
  let pool = [];
  if (key === "afl" || key === "aflw") {
    const items = await fetchPoolCached("afl", AFL_FEEDS);
    pool = items
      .filter((c) => c.sourceName !== "ESPN" || isAflRelevant(c))
      .filter((c) => (isAflwNews(c) ? "aflw" : "afl") === key);
  } else if (key === "bbl" || key === "bblw") {
    /* Official RSS feeds only — cricket.com.au's own RSS is in the
       pool; its news pages are never scraped for headlines (legal
       audit 2026-12-07). The men's and women's Big Bash split
       strictly. */
    const items = await fetchPoolCached("cricket", BBL_FEEDS);
    pool = items.filter(key === "bbl" ? isBblNews : isWbblNews);
  } else {
    /* Football: the shared pool, tagged per league; an untaggable
       story is dropped from every football feed. */
    const items = await fetchPoolCached("football", FOOTBALL_FEEDS);
    pool = items.filter((c) => classifyFootballLeague(c) === key);
  }
  pool = pool.filter((c) => !isNflNews(c));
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

/* Filter 3 — readability scan of the article page itself. A feed
   def flagged skipReadabilityCheck (ESPNcricinfo only — its CDN
   403s every article page for this fetcher) skips this scan; the
   paywall check above still applies to it in full. */
async function passesReadabilityCheck(url) {
  /* One retry on a failed fetch (network error or a non-OK
     response) after a short pause — mirroring server/src/
     actions.ts. A scan run fetches every pool feed and then
     dozens of article pages back to back, and a transient
     failure window used to kill EVERY candidate of a thin-pool
     league at once (Serie A, Primeira Liga and the Scottish
     Premiership all failed this way on 2026-12-08 while their
     feeds and article pages passed every direct test). The
     retry changes no criterion: the subscribe-wall scan and the
     200-word bar apply in full to whichever response succeeds,
     and a page that fails twice drops exactly as before. */
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 1500));
    try {
      const res = await fetch(url, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(12000), redirect: "follow" });
      if (!res.ok) continue;
      const html = await res.text();
      const text = html
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ");
      if (/subscribe to continue reading/i.test(text)) return false;
      return text.split(" ").filter(Boolean).length >= 200;
    } catch {
      continue;
    }
  }
  return false;
}

/* Filter 4 — dedupe helpers (see the header comment). */
const TEAM_NAMES_NORMALIZED = [...AFL_CLUBS, ...BBL_TEAMS, ...EPL_CLUBS, ...FOOTBALL_TEAM_LEAGUES.flatMap((e) => e.clubs)]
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
    const oks = await Promise.all(batch.map((c) => (c.skipReadabilityCheck ? Promise.resolve(true) : passesReadabilityCheck(c.url))));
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
  /* Why each failed sport failed — mirrors the Muse actions'
     refreshNews errors record (added 2026-12-08). */
  const errors = {};
  for (const key of KEYS) {
    try {
      const fresh = await refreshSport(key, byKey, cycleAt);
      if (fresh) {
        byKey.set(key, fresh);
        /* Move semantics (fixed 2026-12-08, mirroring
           server/src/actions.ts): a story lives under exactly
           one league. When this sport saves a story whose URL
           still sits in another sport's cached list (filed
           there earlier, before its headline / snippet changed
           and re-classified it here), strip it from that list —
           in the Muse actions the same situation hit the
           news_items.url unique constraint and failed the whole
           league (this is what kept Serie A and the Scottish
           Premiership failing); here it would have left the
           story duplicated under two leagues. */
        const savedUrls = new Set(fresh.items.map((i) => i.url));
        for (const other of KEYS) {
          if (other === key) continue;
          const entry = byKey.get(other);
          if (entry?.items?.some((i) => savedUrls.has(i.url))) {
            byKey.set(other, { ...entry, items: entry.items.filter((i) => !savedUrls.has(i.url)) });
          }
        }
        updated.push(key);
      } else {
        failed.push(key);
        errors[key] = "No stories survived the filters (paywall / readability / dedupe)";
      }
    } catch (e) {
      failed.push(key); // last cached stories stay in place
      errors[key] = String(e?.message ?? e).slice(0, 300);
    }
  }
  const out = { sports: KEYS.map((k) => byKey.get(k)).filter(Boolean) };
  await store.setJSON("news.json", out);
  /* Short success message for manual browser runs — counts only,
     never any secret or env var value. */
  return new Response(
    JSON.stringify({ ok: true, function: "news", message: "News refresh ran — news.json written to Blobs.", updated, failed, errors, ranAt: typeof cycleAt === "string" ? cycleAt : new Date().toISOString() }),
    { headers: { "content-type": "application/json" } },
  );
};
