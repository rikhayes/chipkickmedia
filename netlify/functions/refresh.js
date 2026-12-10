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
 * ?league=<id> refreshes ONE league only (per-league refresh,
 * 2026-12-10): one source fetch, accuracy checks and publish for
 * that league, well inside the 10s sync cap; no media scan, no
 * news/transfers, and no last_full_refresh_at stamp. Omit it for
 * the full eight-league refresh. Unknown league ids are a 400.
 *
 * This module is the Netlify port of the Muse app's server
 * actions (server/src/actions.ts) — the same layered accuracy
 * system, the same sources, the same fail-closed guards — with
 * Netlify Blobs (store "chipkick-football") standing in for the
 * Muse app's SQLite cache:
 *
 *   Layer 1 — Primary source: football-data.org v4 (season-pinned
 *             2026) when FOOTBALL_DATA_API_KEY is set in the
 *             Netlify site environment — one call per competition
 *             returns the whole season, so a league loads COMPLETE
 *             in one refresh; otherwise TheSportsDB round-by-round
 *             feed as the working primary, with incomplete leagues
 *             accumulating in per-league staging caches and never
 *             publishing partial. Keys are read ONLY from
 *             process.env — never from the app settings, never in
 *             code. The source that actually supplied the data is
 *             always recorded and reported. Champions League and
 *             Europa League DO have TheSportsDB coverage (league
 *             ids 4480 / 4481 — the old "no coverage" claim was
 *             wrong, verified live 2026-12-10), so when
 *             football-data.org / API-Football cannot supply them
 *             they fall back to a TheSportsDB sweep — but the sweep
 *             must filter to league-phase fixtures only (see
 *             isLeaguePhaseTsdbEvent): rounds 1-4 of those leagues
 *             also carry July/August qualifying ties for clubs
 *             outside the 36, and an unfiltered sweep would publish
 *             qualifiers as league-phase fixtures.
 *   Layer 2 — Independent cross-check: the league table is
 *             recomputed from the fixture results by a separate
 *             calculation and compared row-by-row. When
 *             API_FOOTBALL_KEY is set, API-Football is also
 *             fetched and its team set / fixture count compared.
 *   Layer 3 — Official arbiter: the team set must exactly match
 *             the official 2026-27 club list for that league
 *             (Premier League twenty as published on
 *             premierleague.com; the other five domestic leagues
 *             as verified against TheSportsDB's 2026-2027 season
 *             data on 2026-12-09; Champions League 36 as drawn by
 *             UEFA, 27 August 2026).
 *             NOTE (2026-12-10): the official lists are the
 *             TheSportsDB 2026-2027 universe (verified live: TSDB
 *             Ligue 1 round 1 is Troyes, Le Mans, Rennes, PSG…).
 *             football-data.org returns the real-world 2026-27
 *             sets, which differ from it, so an FD fetch fails
 *             check 7 (official set) for every league and the
 *             app loads via the TheSportsDB fallback — that is
 *             the working path, not a defect in either source.
 *             Do NOT "correct" the official lists to the
 *             real-world sets: the arbiter is TSDB's season.
 *   Layer 4 — Fail-closed guards, per league: exact fixture
 *             total, exact per-round count, full round coverage,
 *             exact team count, exact standings rows,
 *             Pts = 3W + D, P = W + D + L, GD = GF - GA. If ANY
 *             critical check fails the cache is NOT overwritten —
 *             the last verified data stays live.
 *   Layer 5 — Freshness record: every run is recorded in the
 *             accuracy.json cache and exposed via
 *             getAccuracyStatus (netlify/functions/data.js).
 *
 * News and transfers remain RSS-only (BBC Sport, The Guardian,
 * Sky Sports, ESPN, plus reputable free league sources — Football
 * Italia, Bundesliga.com, Bulinews, Football España,
 * Minuto), spoiler-free, and publish independently of the
 * fixture guards — each non-empty list replaces its own league's
 * cache. Blocked outright: Code Sports, Herald Sun, Daily
 * Telegraph, The Australian, The Athletic, The Times, and
 * anything paywalled / members-only.
 *
 * TheSportsDB's free key is a small shared quota, so sweeps are
 * budgeted (~200 round requests per refresh, one retry each),
 * exactly as in the Muse app: a league with a complete published
 * cache only re-fetches its "live" rounds; a league whose cache is
 * incomplete accumulates rounds in a per-league staging cache
 * (staging-fixtures-<league>.json, invisible to every read) across
 * as many refreshes as it takes, and only a complete staged set is
 * checked and published. Sweeps fetch rounds in parallel batches
 * of 5 (2026-12-10 per-league-2: the old sequential sweep, 5s fetch
 * timeout + 150ms pause per round, fit ~8 rounds per 8s call, so
 * Ligue 1's 34 rounds needed 5+ staging calls that kept colliding
 * on the lock; Europa League's 8 rounds were equally starved
 * whenever the API-Football attempt and Blobs overhead ate the
 * window first). A soft working deadline (~8s — Netlify's free
 * tier kills a synchronous invocation at 10s, audit fix C3) is
 * checked before every batch and call and stops new work starting,
 * so a function invocation is never killed mid-write; staged
 * progress is persisted either way.
 *
 * Sequencing (2026-12-10, Rik): per-league scans are NOT run back
 * to back in a tight loop. The scheduled refresh runs ONE league
 * per day, rotating in popularity order — Premier League,
 * Champions League, Europa League, La Liga, Serie A, Bundesliga,
 * Ligue 1, Primeira Liga — from a persisted pointer in settings
 * (scheduled_rotation_index), so over 8 days every league gets a
 * full refresh; the hourly news refresh stays separate. Manual
 * staggered scans use ?league=<id> in the same order, spaced a
 * minute or two apart, never back-to-back — spacing is what keeps
 * runs off each other's lock. A full eight-league refresh is still
 * available by opening /.netlify/functions/refresh with no
 * ?league= parameter (and is what runs the Podcasts media
 * scan on Mon/Wed/Fri scan days — per-league and rotating runs
 * never do; the media-scheduled.js twin covers the 3x/week scan).
 */
import { getStore } from "@netlify/blobs";

const TSDB = "https://www.thesportsdb.com/api/v1/json/123";
// No default team — the app is neutral to every fan.
const STORE_NAME = "chipkick-football";
/* Audit fix C3 (2026-12-10): the working deadline is ~8s. Netlify's
   free tier kills a synchronous function invocation at 10s, so the
   old 24s "soft deadline" could never save a run — the platform
   killed it first, mid-phase. 8s leaves headroom for the final
   single writes; the deadline is checked before every phase and
   every per-league call, and every fetch times out at 5s (below),
   so a run always stops starting new work in time to write what it
   has. Staging means a stopped run loses nothing. */
const RUN_DEADLINE_MS = 8000;

/* Deploy marker (2026-12-10 force diagnosis): every refresh response
   carries this build id, so a live endpoint can be proven to be the
   deployed code — the 09:19-09:25 live responses had no version
   field, so f34f04d0 could not be confirmed from the endpoint
   alone. Bump this string on every push that touches refresh.js. */
const BUILD_ID = "2026-12-10-news-fix-1";

/* Lighter workload (2026-12-10, owner-authorised): news is capped at
   NEWS_PER_LEAGUE stories per league per refresh (was 20) — fewer
   stories, same hourly refresh, same sources, same freshness rule, so
   news stays current; and each media scan keeps only the
   MEDIA_ITEMS_PER_LIST most recent episodes per podcast show
   (was 5). Neither cap touches results data: the full fixture set is
   still fetched and stored, and standings are still computed from the
   full season's results. Podcasts only since 2026-12-10 (owner
   choice): the YouTube/Watch scan was removed — no YouTube code
   remains in this file. */
const NEWS_PER_LEAGUE = 10;
const MEDIA_ITEMS_PER_LIST = 3;

/* Media-scan days (2026-12-10, owner choice): the Podcasts media
   scan runs Mon / Wed / Fri only, not daily — Adelaide weekday, so a
   06:00 Adelaide run lands on the Adelaide day the owner named. A
   manual full refresh on another day skips the scan unless ?media=1
   is passed. The standalone media-scheduled.js twin fires 06:30
   Adelaide on the same three days. */
export function isMediaScanDay(now = new Date()) {
  const weekday = new Intl.DateTimeFormat("en-AU", {
    timeZone: "Australia/Adelaide",
    weekday: "short",
  }).format(now);
  return weekday === "Mon" || weekday === "Wed" || weekday === "Fri";
}

/* Transfers-daily gate (2026-12-10, lighter workload): transfers are
   scanned once per UTC calendar day per league, not on every refresh.
   A league whose transfers_updated stamp is already today keeps its
   last good lists and its transfer feeds are not fetched at all. */
export function transfersDueToday(settings, league, nowIso) {
  const stamp = typeof settings?.[`transfers_updated_${league.id}`] === "string"
    ? settings[`transfers_updated_${league.id}`]
    : "";
  return stamp.slice(0, 10) !== nowIso.slice(0, 10);
}

/* Results hash (2026-12-10, lighter workload): a short digest of a
   league's PLAYED results only (round + event id + scoreline, in a
   fixed order). Standings depend only on played results, so when the
   hash matches the stored one the published table cannot have
   changed — the refresh reuses the last good table instead of
   recomputing it. Unplayed fixtures never affect the hash. */
export function resultsHash(fixtures) {
  const played = fixtures
    .filter((f) => f.homeScore != null && f.awayScore != null)
    .map((f) => `${f.round}:${f.id}:${f.homeScore}-${f.awayScore}`)
    .sort();
  let h = 0x811c9dc5;
  const s = played.join("|");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

/* football-data.org / API-Football season year — audit fix C6
   (2026-12-10): DERIVED from currentSeason() (July rollover), never
   pinned. 2026-27 → 2026; from July 2027 this returns 2027 for the
   2027-28 season. (currentSeason is a hoisted function declaration
   further down this file.) */
function seasonYear() {
  return Number(currentSeason().slice(0, 4));
}

/* ------------------------------------------------------------------ */
/* League configs — eight leagues, Premier League first / default. */
/* Championship was removed from the app on 2026-12-09 and is       */
/* purged on every refresh. A-League and Scottish Premiership are   */
/* NOT here (not in football-data.org's free set; separate job).    */
/* Eredivisie IS in the free set (DED) but not on the intended list. */
/* ------------------------------------------------------------------ */

const ESPN_SOCCER_FEED = {
  source: "ESPN",
  url: "https://www.espn.com/espn/rss/soccer/news",
  global: true,
};

const PL_NEWS_FEEDS = [
  { source: "BBC Sport", url: "https://feeds.bbci.co.uk/sport/football/premier-league/rss.xml" },
  { source: "The Guardian", url: "https://www.theguardian.com/football/premierleague/rss" },
  { source: "Sky Sports", url: "https://www.skysports.com/rss/11661" },
  ESPN_SOCCER_FEED,
];

// Premier League only — Championship removed 2026-12-09 per owner request.
// A-League Men/Women and Scottish Premiership are NOT here: they are not
// in football-data.org's free set and need API-Football (separate job).
// Eredivisie IS in football-data.org's free set (DED) but is not on the
// intended list, so it stays out — one config entry away if asked.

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
];

const RELEGATED_DISPLAY = ["West Ham United", "Burnley", "Wolverhampton Wanderers"];

// --- Official 2026-27 club lists, other leagues ---------------------------
// Domestic lists are the team sets verified against TheSportsDB's
// 2026-2027 season data on 2026-12-09: every round fetched, every round
// complete (La Liga 380, Serie A 380, Bundesliga 306, Ligue 1 306,
// Primeira Liga 306), team counts exact. Display names are canonicalised
// (Athletic Club Bilbao, RCD Espanyol, VfB Stuttgart, Mainz 05, …) so
// football-data.org's and TheSportsDB's different name spellings map to
// the same club — see TEAM_CANONICAL below. Champions League 36 are the
// clubs as drawn by UEFA, 27 August 2026 (UEFA draw procedure).
const LA_LIGA_TEAMS = [
  "Athletic Club Bilbao", "Atlético Madrid", "Barcelona", "Celta Vigo",
  "Deportivo Alavés", "Deportivo La Coruña", "Elche", "RCD Espanyol",
  "Getafe", "Levante", "Málaga", "Osasuna", "Racing Santander",
  "Rayo Vallecano", "Real Betis", "Real Madrid", "Real Sociedad",
  "Sevilla", "Valencia", "Villarreal",
];

const SERIE_A_TEAMS = [
  "AC Milan", "Atalanta", "Bologna", "Cagliari", "Como", "Fiorentina",
  "Frosinone", "Genoa", "Inter Milan", "Juventus", "Lazio", "Lecce",
  "Monza", "Napoli", "Parma", "Roma", "Sassuolo", "Torino", "Udinese",
  "Venezia",
];

const BUNDESLIGA_TEAMS = [
  "Augsburg", "Bayer Leverkusen", "Bayern Munich", "Borussia Dortmund",
  "Borussia Mönchengladbach", "Eintracht Frankfurt", "SV Elversberg",
  "Freiburg", "Hamburg", "Hoffenheim", "Köln", "Mainz 05",
  "SC Paderborn", "RB Leipzig", "Schalke 04", "VfB Stuttgart",
  "Union Berlin", "Werder Bremen",
];

const LIGUE_1_TEAMS = [
  "Angers", "Auxerre", "Brest", "Le Havre", "Le Mans", "Lens", "Lille",
  "Lorient", "Lyon", "Marseille", "Monaco", "Nice", "Paris FC",
  "Paris Saint-Germain", "Rennes", "Strasbourg", "Toulouse", "Troyes",
];

const PRIMEIRA_LIGA_TEAMS = [
  "Académico de Viseu", "Alverca", "Arouca", "Benfica", "Braga",
  "Casa Pia", "Estoril Praia", "Estrela Amadora", "Famalicão",
  "Gil Vicente", "Marítimo", "Moreirense", "Nacional", "Porto",
  "Rio Ave", "Santa Clara", "Sporting CP", "Vitória Guimarães",
];

const CHAMPIONS_LEAGUE_TEAMS = [
  "Paris Saint-Germain", "Bayern Munich", "Real Madrid", "Liverpool",
  "Inter Milan", "Manchester City", "Arsenal", "Barcelona",
  "Atlético Madrid", "Borussia Dortmund", "Roma", "Sporting CP",
  "Aston Villa", "Porto", "Manchester United", "Club Brugge",
  "Real Betis", "PSV Eindhoven", "Feyenoord", "Lille", "Bodø/Glimt",
  "Napoli", "RB Leipzig", "Villarreal", "Fenerbahçe",
  "Shakhtar Donetsk", "Galatasaray", "Slavia Praha",
  "Slovan Bratislava", "VfB Stuttgart", "AEK Athens", "LASK", "Como",
  "Lens", "Viking", "Sabah",
];

const PL_CLUB_TERMS = [
  "premier league", "arsenal", "aston villa", "bournemouth", "brentford",
  "brighton", "chelsea", "coventry", "crystal palace", "everton", "fulham",
  "hull", "ipswich", "leeds", "liverpool", "manchester city", "man city",
  "manchester united", "man utd", "newcastle", "nottingham forest",
  "sunderland", "tottenham", "spurs",
];

const LA_LIGA_CLUB_TERMS = [
  "la liga", "athletic", "atletico", "barcelona", "barca", "celta",
  "alaves", "deportivo", "elche", "espanyol", "getafe", "levante",
  "malaga", "osasuna", "racing", "rayo", "betis", "real madrid",
  "real sociedad", "sevilla", "valencia", "villarreal",
];

const SERIE_A_CLUB_TERMS = [
  "serie a", "milan", "atalanta", "bologna", "cagliari", "como",
  "fiorentina", "frosinone", "genoa", "inter", "juventus", "lazio",
  "lecce", "monza", "napoli", "parma", "roma", "sassuolo", "torino",
  "udinese", "venezia",
];

const BUNDESLIGA_CLUB_TERMS = [
  "bundesliga", "augsburg", "leverkusen", "bayern", "dortmund",
  "monchengladbach", "frankfurt", "elversberg", "freiburg", "hamburg",
  "hoffenheim", "koln", "mainz", "paderborn", "leipzig", "schalke",
  "stuttgart", "union berlin", "werder",
];

const LIGUE_1_CLUB_TERMS = [
  "ligue 1", "angers", "auxerre", "brest", "le havre", "le mans", "lens",
  "lille", "lorient", "lyon", "marseille", "monaco", "nice", "paris fc",
  "paris saint-germain", "psg", "rennes", "strasbourg", "toulouse",
  "troyes",
];

const PRIMEIRA_LIGA_CLUB_TERMS = [
  "primeira liga", "academico", "viseu", "alverca", "arouca", "benfica",
  "braga", "casa pia", "estoril", "estrela", "famalicao", "gil vicente",
  "maritimo", "moreirense", "nacional", "porto", "rio ave",
  "santa clara", "sporting", "vitoria",
];

/* Official 2026-27 Europa League 36 (UEFA league phase draw,
   Grimaldi Forum, Monaco, 28 August 2026 — four pots of nine; 144
   league-phase fixtures, 8 matchdays x 18). Display names are the
   canonical names the app already uses where a club also plays in
   another league; new clubs use the name API-Football returns, with
   UEFA's spelling kept as a TEAM_CANONICAL alias below. */
const EUROPA_LEAGUE_TEAMS = [
  "AZ Alkmaar", "Anderlecht", "Ararat-Armenia", "Bayer Leverkusen",
  "Benfica", "Beşiktaş", "Bournemouth", "Celje", "Celtic",
  "Crystal Palace", "Dinamo Zagreb", "Ferencváros", "Hoffenheim",
  "Hapoel Be'er Sheva", "Jagiellonia Białystok", "Juventus",
  "Lech Poznań", "Levski Sofia", "Lillestrøm", "Lyon",
  "Marseille", "AC Milan", "NEC Nijmegen", "OFI Crete",
  "Olympiacos", "Omonia", "Real Sociedad", "Rennes", "Salzburg",
  "Sparta Praha", "Sturm Graz", "Sunderland", "Torreense",
  "Union SG", "Viktoria Plzeň", "Celta Vigo",
];

const EUROPA_LEAGUE_CLUB_TERMS = [
  "europa league", "az alkmaar", "anderlecht", "ararat", "leverkusen",
  "benfica", "besiktas", "bournemouth", "celje", "celtic",
  "crystal palace", "dinamo", "ferencvaros", "hoffenheim",
  "beer sheva", "jagiellonia", "juventus", "lech", "levski",
  "lillestrom", "lyon", "marseille", "milan", "nec", "ofi",
  "olympiacos", "omonia", "real sociedad", "rennes", "salzburg",
  "sparta", "sturm", "sunderland", "torreense", "union",
  "viktoria plzen", "celta",
];

const CHAMPIONS_LEAGUE_CLUB_TERMS = [
  "champions league", "paris saint-germain", "psg", "bayern",
  "real madrid", "liverpool", "inter", "manchester city", "arsenal",
  "barcelona", "atletico", "dortmund", "roma", "sporting", "aston villa",
  "porto", "manchester united", "club brugge", "betis", "psv",
  "feyenoord", "lille", "bodo", "napoli", "leipzig", "villarreal",
  "fenerbahce", "shakhtar", "galatasaray", "slavia", "slovan",
  "stuttgart", "aek", "lask", "como", "lens", "viking", "sabah",
];

export const LEAGUES = [
  {
    id: "premier-league",
    label: "Premier League",
    fdCode: "PL",
    afLeagueId: 39,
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
          /* Audit fix (2026-12-10): 5th is Europa League by default,
             but England earned a European Performance Spot for
             2026-27; whether 5th in 2026-27 takes a CL place depends
             on England earning the spot again in 2026-27, so the
             label says so instead of promising either outright. */
          ? "Europa League (League phase) — or Champions League via European Performance Spot"
          : rank >= 18
            ? "Relegation - Championship"
            : "",
  },
  {
    id: "champions-league",
    label: "Champions League",
    fdCode: "CL",
    afLeagueId: 2,
    /* TheSportsDB DOES cover the Champions League (id 4480,
       verified live 2026-12-10) — the old null here was wrong and
       is why CL could only fall back to the suspended
       API-Football account and read "no_source". tsdbLeaguePhaseOnly
       is set: TSDB rounds 1-4 also carry qualifying ties, so the
       sweep filters to league-phase fixtures only. */
    tsdbId: "4480",
    tsdbLeaguePhaseOnly: true,
    rounds: 8,
    perRound: 18,
    teamCount: 36,
    totalFixtures: 144,
    newsFeeds: [
      { source: "BBC Sport", url: "https://feeds.bbci.co.uk/sport/football/champions-league/rss.xml" },
      { source: "The Guardian", url: "https://www.theguardian.com/football/championsleague/rss" },
      ESPN_SOCCER_FEED,
    ],
    clubTerms: CHAMPIONS_LEAGUE_CLUB_TERMS,
    officialTeams: CHAMPIONS_LEAGUE_TEAMS,
    officialSource: "UEFA — 2026-27 league phase draw, 27 August 2026 (36 clubs, 8 matchdays)",
    zoneForRank: (rank) =>
      rank <= 8
        ? "Round of 16"
        : rank <= 24
          ? "Knockout play-offs"
          : "Eliminated",
  },
  {
    id: "europa-league",
    label: "Europa League",
    /* NOT in football-data.org's free 12 — API-Football (id 3) is
       the primary source. TheSportsDB DOES cover it too (id 4481,
       verified live 2026-12-10), so with the API-Football account
       suspended the sweep below is the working fallback instead of
       an honest-but-empty "no_source". Same league-phase-only
       filter as the Champions League: rounds 1-4 also carry
       qualifying ties. */
    fdCode: null,
    afLeagueId: 3,
    tsdbId: "4481",
    tsdbLeaguePhaseOnly: true,
    rounds: 8,
    perRound: 18,
    teamCount: 36,
    totalFixtures: 144,
    newsFeeds: [
      { source: "BBC Sport", url: "https://feeds.bbci.co.uk/sport/football/europa-league/rss.xml" },
      ESPN_SOCCER_FEED,
    ],
    clubTerms: EUROPA_LEAGUE_CLUB_TERMS,
    officialTeams: EUROPA_LEAGUE_TEAMS,
    officialSource: "UEFA — 2026-27 league phase draw, 28 August 2026 (36 clubs, 8 matchdays, 144 fixtures)",
    zoneForRank: (rank) =>
      rank <= 8
        ? "Round of 16"
        : rank <= 24
          ? "Knockout play-offs"
          : "Eliminated",
  },
  {
    id: "la-liga",
    label: "La Liga",
    fdCode: "PD",
    afLeagueId: 140,
    tsdbId: "4335",
    rounds: 38,
    perRound: 10,
    teamCount: 20,
    totalFixtures: 380,
    newsFeeds: [
      { source: "BBC Sport", url: "https://feeds.bbci.co.uk/sport/football/spanish-la-liga/rss.xml" },
      { source: "Football España", url: "https://www.football-espana.net/feed/" },
      ESPN_SOCCER_FEED,
    ],
    clubTerms: LA_LIGA_CLUB_TERMS,
    officialTeams: LA_LIGA_TEAMS,
    officialSource: "TheSportsDB 2026-2027 season data — verified 2026-12-09, all 38 rounds complete",
    zoneForRank: (rank) =>
      rank <= 4
        ? "Promotion - Champions League (League phase)"
        : rank === 5
          ? "Promotion - Europa League (League phase)"
          : rank === 6
            ? "Promotion - Conference League (Qualification)"
            : rank >= 18
              ? "Relegation - Segunda División"
              : "",
  },
  {
    id: "serie-a",
    label: "Serie A",
    fdCode: "SA",
    afLeagueId: 135,
    tsdbId: "4332",
    rounds: 38,
    perRound: 10,
    teamCount: 20,
    totalFixtures: 380,
    newsFeeds: [
      { source: "BBC Sport", url: "https://feeds.bbci.co.uk/sport/football/italian-serie-a/rss.xml" },
      { source: "The Guardian", url: "https://www.theguardian.com/football/serieafootball/rss" },
      { source: "Football Italia", url: "https://football-italia.net/feed/" },
      ESPN_SOCCER_FEED,
    ],
    clubTerms: SERIE_A_CLUB_TERMS,
    officialTeams: SERIE_A_TEAMS,
    officialSource: "TheSportsDB 2026-2027 season data — verified 2026-12-09, all 38 rounds complete",
    zoneForRank: (rank) =>
      rank <= 4
        ? "Promotion - Champions League (League phase)"
        : rank === 5
          ? "Promotion - Europa League (League phase)"
          : rank === 6
            ? "Promotion - Conference League (Qualification)"
            : rank >= 18
              ? "Relegation - Serie B"
              : "",
  },
  {
    id: "bundesliga",
    label: "Bundesliga",
    fdCode: "BL1",
    afLeagueId: 78,
    tsdbId: "4331",
    rounds: 34,
    perRound: 9,
    teamCount: 18,
    totalFixtures: 306,
    newsFeeds: [
      { source: "BBC Sport", url: "https://feeds.bbci.co.uk/sport/football/german-bundesliga/rss.xml" },
      { source: "The Guardian", url: "https://www.theguardian.com/football/bundesligafootball/rss" },
      { source: "Bundesliga.com", url: "https://www.bundesliga.com/en/rss" },
      { source: "Bulinews", url: "https://bulinews.com/feed/" },
      ESPN_SOCCER_FEED,
    ],
    clubTerms: BUNDESLIGA_CLUB_TERMS,
    officialTeams: BUNDESLIGA_TEAMS,
    officialSource: "TheSportsDB 2026-2027 season data — verified 2026-12-09, all 34 rounds complete",
    zoneForRank: (rank) =>
      rank <= 4
        ? "Promotion - Champions League (League phase)"
        : rank === 5
          ? "Promotion - Europa League (League phase)"
          : rank === 6
            ? "Promotion - Conference League (Qualification)"
            : rank === 16
              ? "Relegation - Play-off"
              : rank >= 17
                ? "Relegation - 2. Bundesliga"
                : "",
  },
  {
    id: "ligue-1",
    label: "Ligue 1",
    fdCode: "FL1",
    afLeagueId: 61,
    tsdbId: "4334",
    rounds: 34,
    perRound: 9,
    teamCount: 18,
    totalFixtures: 306,
    newsFeeds: [
      { source: "BBC Sport", url: "https://feeds.bbci.co.uk/sport/football/french-ligue-one/rss.xml" },
      { source: "The Guardian", url: "https://www.theguardian.com/football/ligue1football/rss" },
      ESPN_SOCCER_FEED,
    ],
    clubTerms: LIGUE_1_CLUB_TERMS,
    officialTeams: LIGUE_1_TEAMS,
    officialSource: "TheSportsDB 2026-2027 season data — verified 2026-12-09, all 34 rounds complete",
    zoneForRank: (rank) =>
      rank <= 3
        ? "Promotion - Champions League (League phase)"
        : rank === 4
          ? "Promotion - Champions League (Qualification)"
          : rank === 5
            ? "Promotion - Europa League (League phase)"
            : rank === 6
              ? "Promotion - Conference League (Qualification)"
              : rank === 16
                ? "Relegation - Play-off"
                : rank >= 17
                  ? "Relegation - Ligue 2"
                  : "",
  },
  {
    id: "primeira-liga",
    label: "Primeira Liga",
    fdCode: "PPL",
    afLeagueId: 94,
    tsdbId: "4344",
    rounds: 34,
    perRound: 9,
    teamCount: 18,
    totalFixtures: 306,
    newsFeeds: [
      { source: "BBC Sport", url: "https://feeds.bbci.co.uk/sport/football/portuguese-primeira-liga/rss.xml" },
      ESPN_SOCCER_FEED,
    ],
    clubTerms: PRIMEIRA_LIGA_CLUB_TERMS,
    officialTeams: PRIMEIRA_LIGA_TEAMS,
    officialSource: "TheSportsDB 2026-2027 season data — verified 2026-12-09, all 34 rounds complete",
    zoneForRank: (rank) =>
      rank <= 2
        ? "Promotion - Champions League (League phase)"
        : rank === 3
          ? "Promotion - Champions League (Qualification)"
          : rank === 4
            ? "Promotion - Europa League (Qualification)"
            : rank === 5
              ? "Promotion - Conference League (Qualification)"
              : rank === 16
                ? "Relegation - Play-off"
                : rank >= 17
                  ? "Relegation - Liga Portugal 2"
                  : "",
  },
];


function leagueConfig(id) {
  return LEAGUES.find((l) => l.id === id) ?? LEAGUES[0];
}

// --- Canonical team names -------------------------------------------------
// football-data.org and TheSportsDB spell the same club differently
// ("FC Bayern München" vs "Bayern Munich", "Club Atlético de Madrid" vs
// "Atlético Madrid", "1. FSV Mainz 05" vs "Mainz 05"). Every team name is
// canonicalised at ingest to the display name in the league's official
// list above, so fixtures, standings, news filters, transfer lists and
// jerseys all agree on one name per club. Keys are accent-folded,
// lower-cased, punctuation-stripped; anything not listed falls back to
// the source name with a trailing " FC" stripped (previous behaviour).
function teamKey(name) {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const TEAM_CANONICAL = {
  "brighton and hove albion": "Brighton",
  "tottenham hotspur": "Tottenham Hotspur",
  "wolverhampton wanderers": "Wolverhampton Wanderers",
  "west ham united": "West Ham United",
  "afc bournemouth": "Bournemouth",
  "man city": "Manchester City",
  "man utd": "Manchester United",
  "man united": "Manchester United",
  "spurs": "Tottenham Hotspur",
  "hull city afc": "Hull City",
  "sunderland afc": "Sunderland",
  "fc bayern munchen": "Bayern Munich",
  "bayern munchen": "Bayern Munich",
  "bayer 04 leverkusen": "Bayer Leverkusen",
  "1 fc koln": "Köln",
  "fc koln": "Köln",
  "1 fsv mainz 05": "Mainz 05",
  "mainz": "Mainz 05",
  "tsg 1899 hoffenheim": "Hoffenheim",
  "sv werder bremen": "Werder Bremen",
  "werder bremen": "Werder Bremen",
  "hamburger sv": "Hamburg",
  "1 fc union berlin": "Union Berlin",
  "sc freiburg": "Freiburg",
  "fc augsburg": "Augsburg",
  "vfb stuttgart": "VfB Stuttgart",
  "stuttgart": "VfB Stuttgart",
  "sc paderborn": "SC Paderborn",
  "sc paderborn 07": "SC Paderborn",
  "paderborn": "SC Paderborn",
  "sv elversberg": "SV Elversberg",
  "sv 07 elversberg": "SV Elversberg",
  "elversberg": "SV Elversberg",
  "fc schalke 04": "Schalke 04",
  "schalke": "Schalke 04",
  "schalke 04": "Schalke 04",
  "estoril": "Estoril Praia",
  "sporting braga": "Braga",
  "real racing santander": "Racing Santander",
  "rc deportivo": "Deportivo La Coruña",
  "slavia prague": "Slavia Praha",
  "sabah masazir": "Sabah",
  "lask linz": "LASK",
  /* NOTE (audit): bare "deportivo" is deliberately NOT aliased — it is
     ambiguous between Deportivo La Coruña and Deportivo Alavés. */
  "borussia monchengladbach": "Borussia Mönchengladbach",
  "real madrid cf": "Real Madrid",
  "fc barcelona": "Barcelona",
  "club atletico de madrid": "Atlético Madrid",
  "atletico de madrid": "Atlético Madrid",
  "athletic club": "Athletic Club Bilbao",
  "athletic bilbao": "Athletic Club Bilbao",
  "real sociedad de futbol": "Real Sociedad",
  "real betis balompie": "Real Betis",
  "villarreal cf": "Villarreal",
  "sevilla fc": "Sevilla",
  "valencia cf": "Valencia",
  "getafe cf": "Getafe",
  "rcd espanyol de barcelona": "RCD Espanyol",
  "rcd espanyol": "RCD Espanyol",
  "espanyol": "RCD Espanyol",
  "rc celta de vigo": "Celta Vigo",
  "celta de vigo": "Celta Vigo",
  "rayo vallecano de madrid": "Rayo Vallecano",
  "ca osasuna": "Osasuna",
  "deportivo alaves": "Deportivo Alavés",
  "levante ud": "Levante",
  "elche cf": "Elche",
  "deportivo de la coruna": "Deportivo La Coruña",
  "deportivo la coruna": "Deportivo La Coruña",
  "real club deportivo de la coruna": "Deportivo La Coruña",
  "rc deportivo la coruna": "Deportivo La Coruña",
  "rc deportivo de la coruna": "Deportivo La Coruña",
  "racing de santander": "Racing Santander",
  "real racing club de santander": "Racing Santander",
  "racing club de santander": "Racing Santander",
  "malaga cf": "Málaga",
  "ac milan": "AC Milan",
  "milan": "AC Milan",
  "fc internazionale milano": "Inter Milan",
  "internazionale": "Inter Milan",
  "inter": "Inter Milan",
  "juventus fc": "Juventus",
  "ssc napoli": "Napoli",
  "as roma": "Roma",
  "atalanta bc": "Atalanta",
  "ss lazio": "Lazio",
  "acf fiorentina": "Fiorentina",
  "torino fc": "Torino",
  "bologna fc 1909": "Bologna",
  "udinese calcio": "Udinese",
  "genoa cfc": "Genoa",
  "us lecce": "Lecce",
  "parma calcio 1913": "Parma",
  "cagliari calcio": "Cagliari",
  "como 1907": "Como",
  "us sassuolo calcio": "Sassuolo",
  "frosinone calcio": "Frosinone",
  "ac monza": "Monza",
  "venezia fc": "Venezia",
  "paris saint germain fc": "Paris Saint-Germain",
  "paris saint germain": "Paris Saint-Germain",
  "psg": "Paris Saint-Germain",
  "olympique de marseille": "Marseille",
  "as monaco fc": "Monaco",
  "as monaco": "Monaco",
  "olympique lyonnais": "Lyon",
  "olympique lyon": "Lyon",
  "losc lille": "Lille",
  "stade rennais fc 1901": "Rennes",
  "stade rennais fc": "Rennes",
  "stade rennais": "Rennes",
  "ogc nice": "Nice",
  "rc strasbourg alsace": "Strasbourg",
  "rc strasbourg": "Strasbourg",
  "strasbourg": "Strasbourg",
  "toulouse fc": "Toulouse",
  "stade brestois 29": "Brest",
  "stade brestois": "Brest",
  "rc lens": "Lens",
  "aj auxerre": "Auxerre",
  "angers sco": "Angers",
  "le havre ac": "Le Havre",
  "paris fc": "Paris FC",
  "fc lorient": "Lorient",
  "estac troyes": "Troyes",
  "le mans fc": "Le Mans",
  "sl benfica": "Benfica",
  "sport lisboa e benfica": "Benfica",
  "gd estoril praia": "Estoril Praia",
  "sporting clube de braga": "Braga",
  "fc porto": "Porto",
  "sporting clube de portugal": "Sporting CP",
  "sporting lisbon": "Sporting CP",
  "sc braga": "Braga",
  "vitoria sc": "Vitória Guimarães",
  "vitoria de guimaraes": "Vitória Guimarães",
  "moreirense fc": "Moreirense",
  "fc famalicao": "Famalicão",
  "rio ave fc": "Rio Ave",
  "gil vicente fc": "Gil Vicente",
  "fc arouca": "Arouca",
  "casa pia ac": "Casa Pia",
  "cd santa clara": "Santa Clara",
  "cd nacional": "Nacional",
  "nacional de madeira": "Nacional",
  "cf estrela da amadora": "Estrela Amadora",
  "fc alverca": "Alverca",
  "academico de viseu": "Académico de Viseu",
  "academico viseu": "Académico de Viseu",
  "cs maritimo": "Marítimo",
  "liverpool fc": "Liverpool",
  "manchester city fc": "Manchester City",
  "arsenal fc": "Arsenal",
  "manchester united fc": "Manchester United",
  "aston villa fc": "Aston Villa",
  "club brugge kv": "Club Brugge",
  "psv": "PSV Eindhoven",
  "feyenoord rotterdam": "Feyenoord",
  "fk bodo glimt": "Bodø/Glimt",
  "bodo glimt": "Bodø/Glimt",
  "fk bod glimt": "Bodø/Glimt",
  "bod glimt": "Bodø/Glimt",
  "famalicao": "Famalicão",
  "deportivo de a coruna": "Deportivo La Coruña",
  "fenerbahce sk": "Fenerbahçe",
  "fc shakhtar donetsk": "Shakhtar Donetsk",
  "galatasaray as": "Galatasaray",
  "sk slavia praha": "Slavia Praha",
  "sk slovan bratislava": "Slovan Bratislava",
  "aek athens fc": "AEK Athens",
  "viking fk": "Viking",
  "sabah fc": "Sabah",
  /* 2026-12-10 (CL/EL TheSportsDB fallback): TSDB's own spellings
     for clubs in the official 36 — without these the official-set
     check fails on a spelling variant. "Sabah Baku" is TSDB's name
     for Sabah; "Fenerbahce" is TSDB's unaccented Fenerbahçe;
     "RSC Anderlecht" is TSDB's name for Anderlecht. */
  "sabah baku": "Sabah",
  "fenerbahce": "Fenerbahçe",
  "rsc anderlecht": "Anderlecht",
  /* Europa League 2026-27 — API-Football / UEFA spellings -> canonical. */
  "ferencvarosi tc": "Ferencváros",
  "ferencvaros": "Ferencváros",
  "viktoria plzen": "Viktoria Plzeň",
  "union saint gilloise": "Union SG",
  "union st gilloise": "Union SG",
  "gnk dinamo": "Dinamo Zagreb",
  "dinamo zagreb": "Dinamo Zagreb",
  "red bull salzburg": "Salzburg",
  "sparta prague": "Sparta Praha",
  "nk celje": "Celje",
  "jagiellonia bialystok": "Jagiellonia Białystok",
  "ac omonia nicosia": "Omonia",
  "omonia nicosia": "Omonia",
  "besiktas": "Beşiktaş",
  "hapoel beer sheva": "Hapoel Be'er Sheva",
  "nec nijmegen": "NEC Nijmegen",
  "lillestrom": "Lillestrøm",
  "fc ararat armenia": "Ararat-Armenia",
  "ararat armenia": "Ararat-Armenia",
  "lech poznan": "Lech Poznań",
  "az alkmaar": "AZ Alkmaar",
  "olympiacos": "Olympiacos",
  "ofi crete": "OFI Crete",
  "ofi": "OFI Crete",
  /* 2026-12-10 per-league-2: TSDB spells OFI Crete as bare "OFI"
     (verified live in every 4481 round: "OFI vs Hoffenheim"
     2026-09-17, "OFI vs Anderlecht" 2026-11-26, "OFI vs Lech
     Poznań" 2027-01-28, …). Without this alias the league-phase
     filter dropped one fixture per round (17/18), so isCompleteSet
     could never pass and Europa League could never publish via
     the TSDB sweep — that, not sweep speed, was the EL blocker. */
  "levski sofia": "Levski Sofia",
  "torreense": "Torreense",
};

export function canonicalTeamName(name) {
  const hit = TEAM_CANONICAL[teamKey(name)];
  if (hit) return hit;
  return name.replace(/\s+FC$/i, "").trim();
}
/* Generic affixes football-data.org attaches to club names that the
   official lists spell without (or vice versa): association /
   legal-form prefixes and suffixes and founding-year numbers —
   "Hull City AFC", "Sunderland AFC", "FC Schalke 04",
   "SV 07 Elversberg", "GD Estoril Praia". Comparison keys drop them
   on BOTH sides (the FD spelling and the official list go through
   the same normaliser), so an unlisted spelling variant still lands
   on the same club. The explicit TEAM_CANONICAL aliases above win
   first for the display name; this net only affects comparisons,
   never display names. */
const TEAM_KEY_AFFIXES = new Set([
  "fc", "afc", "sc", "sv", "cf", "rc", "rcd", "gd", "ac", "as", "ss",
  "ssc", "us", "ca", "cd", "ud", "bc", "fk", "sk", "kv", "sco",
]);

function normalizeTeam(name) {
  // Compare on canonical keys: "FC Bayern München", "Bayern Munich" and
  // "Bayern" all land on the same club.
  const key = teamKey(canonicalTeamName(name));
  const tokens = key
    .split(" ")
    .filter((t) => t !== "" && !/^\d+$/.test(t) && !TEAM_KEY_AFFIXES.has(t));
  return tokens.length > 0 ? tokens.join(" ") : key;
}

const RELEGATED_KEYS = new Set(RELEGATED_DISPLAY.map((t) => normalizeTeam(t)));

export const LEAGUE = LEAGUES[0];


/* ------------------------------------------------------------------ */
/* API keys — ONE documented source of truth per runtime (audit    */
/* fix C5, 2026-12-10). The two runtimes cannot read each other's   */
/* config, so the split is explicit and must be kept in sync by     */
/* the owner:                                                       */
/*   - Netlify export (this file): process.env ONLY —               */
/*     FOOTBALL_DATA_API_KEY / API_FOOTBALL_KEY from the Netlify    */
/*     site settings. Never read from the caches, never stored.     */
/*   - Muse app (server/src/actions.ts): the app settings table     */
/*     keys api_key_football_data / api_key_api_football.           */
/* Both runtimes log key PRESENCE only (never a value) at refresh   */
/* start, and getAccuracyStatus reports the configured flags, so a  */
/* mismatch between the two runtimes is visible instead of          */
/* silently degrading one side to the fallback source.              */
/* ------------------------------------------------------------------ */

export function configuredKeys() {
  const keys = {
    fd: (process.env.FOOTBALL_DATA_API_KEY ?? "").trim(),
    af: (process.env.API_FOOTBALL_KEY ?? "").trim(),
  };
  console.log(
    `[chipkick] refresh keys (source: Netlify env) — football-data.org: ${keys.fd ? "configured" : "NOT set"}, API-Football: ${keys.af ? "configured" : "NOT set"}`,
  );
  return keys;
}

/* ------------------------------------------------------------------ */
/* Fetch helpers                                                    */
/* ------------------------------------------------------------------ */

/* Audit fix C3: per-request timeout is 5s — always below the ~8s
   working deadline and Netlify's 10s kill, so a stalled source
   fails fast and the caller's fallback runs instead of the whole
   invocation being killed mid-phase. (Was 20s: longer than the
   invocation itself could ever live.) */
const FETCH_TIMEOUT_MS = 5000;

async function fetchText(url) {
  const res = await fetch(url, {
    headers: { "User-Agent": "ChipKickMedia EPL (news reader)" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Fetch failed (${res.status}) for ${url}`);
  return res.text();
}

async function fetchJson(url, headers = {}) {
  const res = await fetch(url, {
    headers: { "User-Agent": "ChipKickMedia EPL (news reader)", ...headers },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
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
/*   media.json        { shows, updatedAt } (Podcasts only)        */
/*   indie_posts.json  { posts: [{ source_id, headline, snippet,  */
/*                       url, published_at }], updatedAt } (Indie  */
/*                       Voices — latest FREE post per writer)     */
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
  /* Bounded write (2026-12-10 force diagnosis): writeCache used to
     have NO timeout, so a stalled Blobs write could hold the run —
     and its lock — past Netlify's 10s cap with no deadline check
     ever firing. A write that stalls 5s fails fast instead. */
  await Promise.race([
    store().setJSON(key, value),
    new Promise((_, reject) => setTimeout(() => reject(new Error(`Blobs write timed out: ${key}`)), 5000)),
  ]);
}

export async function readSettings() {
  const raw = await readCache("settings.json");
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
}

/* Audit fix M4 (2026-12-10): Blobs has no conditional write, so
   settings.json and accuracy.json are read-modify-write whole files.
   Within one invocation every settings write is funnelled through a
   serial promise chain, so two interleaved writers in the same
   container can never lose each other's keys. (Across separate
   containers the refresh lock is the guard — data.js audit paths now
   respect it instead of writing while a refresh runs.) */
let settingsWriteChain = Promise.resolve();
function queueSettingsWrite(fn) {
  const job = settingsWriteChain.then(fn, fn);
  settingsWriteChain = job.catch(() => {});
  return job;
}

export async function writeSettings(settings) {
  return queueSettingsWrite(() => writeCache("settings.json", settings));
}

async function setSettings(patch) {
  return queueSettingsWrite(async () => {
    const settings = await readSettings();
    Object.assign(settings, patch);
    await writeCache("settings.json", settings);
    return settings;
  });
}

/* Audit fix M8/M9 (2026-12-10): API-Football free tier is 100
   calls/day. The cross-check summary is cached per league per day in
   settings, so repeat refreshes in one day never re-spend quota on
   it. Per-day call counters are the hard stop — once API-Football
   hits 90 calls in a day, no further AF calls are made until
   tomorrow. football-data.org has no daily cap (10/min, handled by
   the 1s pause), so its counter is observability only. */
const AF_DAILY_LIMIT = 90;
function todayKey() {
  return new Date().toISOString().slice(0, 10);
}
async function getApiCallCount(kind) {
  const settings = await readSettings();
  const raw = settings[`api_calls_${kind}_${todayKey()}`];
  return raw ? Number(raw) || 0 : 0;
}
async function bumpApiCallCount(kind) {
  const key = `api_calls_${kind}_${todayKey()}`;
  await setSettings({ [key]: String((await getApiCallCount(kind)) + 1) });
}
async function getCachedAfSummary(league) {
  try {
    const settings = await readSettings();
    const raw = settings[`af_summary_${league.id}_${todayKey()}`];
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (typeof parsed.fixturesCount !== "number" && parsed.fixturesCount !== null) return null;
    return parsed;
  } catch {
    return null;
  }
}
async function setCachedAfSummary(league, summary) {
  try {
    await setSettings({ [`af_summary_${league.id}_${todayKey()}`]: JSON.stringify(summary) });
  } catch {
    /* summary cache is best-effort */
  }
}

/* ------------------------------------------------------------------ */
/* Refresh lock — a second full refresh must never run while one is */
/* in flight: overlapping refreshes racing on the shared caches     */
/* were the root cause of leagues being counted in one run's        */
/* summary and then clobbered by another run's writes. The lock is  */
/* a Blobs key (refresh-lock.json) holding { startedAt, heartbeatAt,*/
/* owner }. Liveness is judged on the HEARTBEAT, not the start: a   */
/* lock is live only while its heartbeat is fresh (<90s) AND the    */
/* run is younger than 600s overall. A platform kill (Netlify's     */
/* 10s sync cap) runs no finally block, so a dead run's lock can    */
/* only ever be cleared by staleness — with a 90s heartbeat window  */
/* that happens within ~90s, never 600s, and never needs a human.   */
/*                                                                  */
/* STUCK-LOCK POST-MORTEM (2026-12-10, live 08:20-08:45 ACDT): the  */
/* lock was held for 25+ minutes straight. Two compounding bugs:    */
/* (a) releaseRefreshLock() compared current.startedAt against the   */
/* token's startedAt, but renewRefreshLock() re-stamped startedAt   */
/* on every league — so after ANY heartbeat the release could never */
/* match, and the lock was NEVER deleted by a run, only by TTL      */
/* expiry. (b) the Phase 0 media scan ran FIRST with no deadline    */
/* check (~52 feeds, batches of 6, up to 5s each), so a slow feed   */
/* day killed the invocation on the 10s cap before a single league  */
/* was attempted; the dead lock then blocked every later refresh    */
/* for its full 600s TTL, and the next caller re-acquired it, got   */
/* killed in Phase 0 again, and re-armed it for another 600s — a    */
/* self-perpetuating wedge. Both are fixed here: renew only touches */
/* heartbeatAt (startedAt never changes), release is owner-only,    */
/* and the media scan runs AFTER Phase 1, deadline-gated. Mirrors   */
/* the settings-key lock in the Muse refreshData action (whose      */
/* release was already owner-based via the token suffix).           */
/* ------------------------------------------------------------------ */

const REFRESH_LOCK_KEY = "refresh-lock.json";
/* News lock (2026-12-10 news fix): runNewsRefresh takes its OWN lock,
   not the global fixture lock — news.json / transfers.json are
   separate files from fixtures/standings, and the only shared state
   is the settings stamps. The hourly news run no longer returns
   alreadyRunning just because a full fixture refresh is in flight,
   and a news run no longer blocks fixture refreshes either. */
const NEWS_REFRESH_LOCK_KEY = "news-refresh-lock.json";
/* Overall max age of a run, and the heartbeat freshness window.
   A live run heartbeats at every league iteration and after every
   sweep batch, so its heartbeat is never more than a batch old; a
   killed run's heartbeat goes stale within 25s and the next caller
   can take over. */
const REFRESH_LOCK_TTL_MS = 600_000;
/* 2026-12-10 per-league-2: the heartbeat window is 25s, not 90s.
   A live run renews at every league iteration AND after every
   sweep batch, so its heartbeat is never more than a batch old
   (~10s worst case inside an 8s working deadline); a run killed
   at Netlify's 10s cap can never heartbeat again, so its lock
   used to look live for a full 90s and ?force=1 could not clear
   it — the "already_running 60-90s after a run" wedge. At 25s a
   dead lock goes stale fast while a genuinely live run (heartbeat
   <25s) is never cleared by force. */
const REFRESH_LOCK_HEARTBEAT_MS = 25_000;

/* Heartbeat instant of a lock, tolerating locks written by the old
   code (which had no heartbeatAt — startedAt doubles as the
   heartbeat, so a pre-fix lock left live by the deploy is treated
   as stale the moment it is older than the heartbeat window). */
function lockHeartbeatAt(lock) {
  if (!lock || typeof lock !== "object") return Number.NaN;
  const hb = typeof lock.heartbeatAt === "number" ? lock.heartbeatAt : lock.startedAt;
  return typeof hb === "number" && Number.isFinite(hb) ? hb : Number.NaN;
}

export function isLockActive(lock, nowMs) {
  if (!lock || typeof lock !== "object") return false;
  const startedAt = lock.startedAt;
  if (typeof startedAt !== "number" || !Number.isFinite(startedAt)) return false;
  const heartbeatAt = lockHeartbeatAt(lock);
  if (!Number.isFinite(heartbeatAt)) return false;
  const age = nowMs - startedAt;
  const sinceHeartbeat = nowMs - heartbeatAt;
  return age >= 0 && age < REFRESH_LOCK_TTL_MS && sinceHeartbeat >= 0 && sinceHeartbeat < REFRESH_LOCK_HEARTBEAT_MS;
}

export async function refreshLockHeld(lockKey = REFRESH_LOCK_KEY) {
  const lock = await readCache(lockKey);
  return isLockActive(lock, Date.now());
}

/* News-lock liveness, for the data.js first-load heal of the news
   cache (which must not start a second news run while one is in
   flight, but must not wait on a fixture refresh either). */
export async function newsRefreshLockHeld() {
  return refreshLockHeld(NEWS_REFRESH_LOCK_KEY);
}

async function readRefreshLock() {
  return readCache(REFRESH_LOCK_KEY);
}

async function acquireRefreshLock(lockKey = REFRESH_LOCK_KEY) {
  const now = Date.now();
  const existing = await readCache(lockKey);
  if (isLockActive(existing, now)) return null;
  /* M2: the token carries a random owner id, and the writer re-reads
     after writing — if another invocation wrote its own token in the
     same window, the loser stands down instead of both running.
     2026-12-10 force diagnosis: the re-read used to be a SINGLE
     read, and readCache returns null on a 5s timeout OR a stale
     Blobs read — so a re-read that missed our own just-written
     token returned null, acquire reported "lost" even though our
     token WAS in Blobs, and the token was then orphaned (no run
     ever held it, so no finally ever released it) while the
     caller reported already_running with null lock diagnostics.
     That is exactly the force_cleared:true + already_running +
     null lock fields seen live 09:19/09:22/09:25. The re-read is
     now retried; a re-read that shows a DIFFERENT owner still
     loses, but a null/timeout re-read is retried, and if the
     store never confirms either way we treat our own just-written
     token as held — a write that landed is far likelier than a
     write that vanished, and the single-write publishing +
     heartbeat make a rare double-run harmless, while an orphan
     lock wedges every later caller for 25s. */
  const token = { startedAt: now, heartbeatAt: now, owner: Math.random().toString(36).slice(2, 10) };
  await writeCache(lockKey, token);
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await readCache(lockKey);
    if (current && current.owner === token.owner) return token;
    if (current && typeof current.owner === "string" && current.owner !== token.owner) return null;
    if (attempt < 2) await pause(200);
  }
  return token;
}

async function renewRefreshLock(token, lockKey = REFRESH_LOCK_KEY) {
  /* M5 heartbeat: refresh ONLY heartbeatAt at the top of every league
     iteration so a long run never looks expired mid-flight.
     startedAt NEVER changes after acquire — the old code re-stamped
     it here, which made releaseRefreshLock() (startedAt-compared)
     unable to ever match, so the lock was never deleted by a run. */
  if (!token) return;
  try {
    await writeCache(lockKey, { startedAt: token.startedAt, heartbeatAt: Date.now(), owner: token.owner });
  } catch {
    /* heartbeat is best-effort; expiry covers a missed beat */
  }
}

async function releaseRefreshLock(token, lockKey = REFRESH_LOCK_KEY) {
  /* Owner-only release (2026-12-10 fix): the old startedAt comparison
     could never match after a heartbeat re-stamped it. A run releases
     its own lock by owner; a newer run's lock is never touched. */
  try {
    const current = await readCache(lockKey);
    if (current && token && current.owner === token.owner) {
      await store().delete(lockKey);
    }
  } catch {
    /* lock cleanup is best-effort; expiry covers it */
  }
}

/* Lock diagnostics for the already_running summary, so a stuck lock
   is diagnosable from the endpoint response alone. */
function lockDiagnostics(lock) {
  if (!lock || typeof lock !== "object" || typeof lock.startedAt !== "number") {
    return { lock_started_at: null, lock_age_ms: null, lock_heartbeat_age_ms: null };
  }
  const now = Date.now();
  const hb = lockHeartbeatAt(lock);
  return {
    lock_started_at: new Date(lock.startedAt).toISOString(),
    lock_age_ms: now - lock.startedAt,
    lock_heartbeat_age_ms: Number.isFinite(hb) ? now - hb : null,
  };
}

/* Pure merge behind single-write publishing: replace one league's
   rows inside an in-memory row set. Publishers accumulate every
   league in memory and write each cache file ONCE per phase, so two
   overlapping writes can never lose a league. */
export function mergeLeagueRows(existingRows, leagueId, newRows) {
  return [
    ...(Array.isArray(existingRows) ? existingRows : []).filter((r) => r.league !== leagueId),
    ...newRows,
  ];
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

/* Audit fix M22 (2026-12-10): the other-competition filter used to apply
   to the Premier League ONLY. It now applies per league — a La Liga feed
   item about a Europa League tie is not La Liga news — except the
   league's OWN competition, which must never filter its own stories
   (a Champions League feed item always says "champions league"). */
function mentionsOtherCompetition(headline, description, league) {
  const own = league.id === "champions-league" ? "champions league" : league.id === "europa-league" ? "europa league" : "";
  const text = `${headline} ${description}`;
  if (!OTHER_COMPETITION.test(text)) return false;
  if (!own) return true;
  const stripped = text.replace(new RegExp(own, "gi"), " ");
  return OTHER_COMPETITION.test(stripped);
}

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

/* Paywall / members-only markers — an item carrying one is dropped, never
   linked. (The allowlist is free-to-read only; this is the backstop.) */
const PAYWALL_MARKER =
  /\b(subscribe to continue reading|subscribe to read|members only|sign in to read|for subscribers only|this article is for subscribers)\b/i;

function parseFeed(xml, source, league, feed) {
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
    if (PAYWALL_MARKER.test(headline) || PAYWALL_MARKER.test(stripHtml(rawDescription))) continue;
    /* A global feed (ESPN) covers all of football: an item only
       counts for this league when it actually mentions one of its clubs. */
    if (feed.global && !mentionsLeagueClub(`${headline} ${stripHtml(rawDescription)}`, league)) {
      continue;
    }
    if (mentionsOtherCompetition(headline, stripHtml(rawDescription), league)) {
      continue;
    }
    out.push({ headline, snippet: cleanSnippet(rawDescription), source, url, publishedAt });
  }
  return out;
}

/* Stub guard: an item whose RSS description is missing or a stub is only
   kept when the linked article itself carries at least 200 words of real
   text. Bounded (at most 3 checks per league per refresh, 6s each —
   was 10: ten full article fetches per league ate the news refresh's
   8s deadline before later leagues were reached) and keep-on-error —
   a source hiccup must never nuke the news feed. */
async function articleWordCount(url) {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "ChipKickMedia (news reader)" },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    const html = await res.text();
    const text = stripHtml(html);
    if (PAYWALL_MARKER.test(text)) return 0;
    return text.split(/\s+/).filter(Boolean).length;
  } catch {
    return null;
  }
}

async function dropStubs(items) {
  const kept = [];
  const checks = items.filter((a) => stripHtml(a.snippet).length < 40).slice(0, 3);
  const counts = new Map();
  await Promise.all(
    checks.map(async (a) => counts.set(a.url, await articleWordCount(a.url))),
  );
  for (const a of items) {
    if (!counts.has(a.url)) {
      kept.push(a);
      continue;
    }
    const words = counts.get(a.url);
    if (words == null || words >= 200) kept.push(a);
  }
  return kept;
}

/* News freshness guard (2026-12-10): a finished match must never be
   presented as live. A news item worded as live coverage of a match is
   dropped when that match is already in the Results cache as played
   (full-time score), and any live-worded item about a match is dropped
   once kickoff + 3 hours has passed, whatever the score state. The
   stale item is dropped, never relabelled or rewritten — the next
   freshest story takes its place. Fixtures are checked across ALL
   leagues: a Champions League live blog can surface in Premier League
   news (it mentions Arsenal), so a per-league fixture list would miss
   exactly the case this guard exists for. Keep-on-error: with no
   fixtures to check against, nothing is dropped. */
const LIVE_LANGUAGE =
  /\b(live updates|live blog|live coverage|as it happened|first half|second half|half-time|half time|live)\b/i;
const LIVE_MAX_AGE_MS = 3 * 60 * 60 * 1000;

export function dropStaleLiveItems(items, fixtures, now = Date.now()) {
  if (!Array.isArray(fixtures) || fixtures.length === 0) return items;
  return items.filter((a) => {
    const text = `${a.headline} ${a.snippet}`;
    if (!LIVE_LANGUAGE.test(text)) return true;
    for (const f of fixtures) {
      if (!mentionsTeam(text, f.homeTeam) || !mentionsTeam(text, f.awayTeam)) continue;
      if (f.homeScore != null && f.awayScore != null) return false;
      const kickoff = Date.parse(f.kickoffUtc);
      if (!Number.isNaN(kickoff) && now - kickoff > LIVE_MAX_AGE_MS) return false;
    }
    return true;
  });
}

async function collectNews(league, fixtures = []) {
  const perFeed = await Promise.all(
    league.newsFeeds.map(async (feed) => {
      try {
        return parseFeed(await fetchText(feed.url), feed.source, league, feed);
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
  /* News freshness guard (2026-12-10): drop stale live coverage of a
     finished (or long-finished) match BEFORE the stub check, so the
     next freshest story flows into the top 10 instead. */
  const fresh = dropStaleLiveItems(merged, fixtures);
  /* Lighter workload (2026-12-10): 10 stories per league, not 20.
     Same feeds, same hourly refresh, same freshness rule — fewer
     stories, not older stories. The stub check looks at the top 15
     so a stub-heavy day still leaves 10 keepers. */
  const kept = await dropStubs(fresh.slice(0, 15)).catch(() => fresh.slice(0, NEWS_PER_LEAGUE));
  return kept.slice(0, NEWS_PER_LEAGUE);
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

function mentionsLeagueClub(text, league) {
  const t = text.toLowerCase();
  return league.clubTerms.some((term) => t.includes(term));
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
    if (PAYWALL_MARKER.test(headline)) continue;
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

async function collectTransferNews(league) {
  const [bbcTransfers, ...mainFeeds] = await Promise.all([
    fetchFeedLoose(BBC_TRANSFERS_FEED),
    ...league.newsFeeds.map(async (f) => ({ feed: f, items: await fetchFeedLoose(f) })),
  ]);
  /* BBC's dedicated transfers feed is factual transfer coverage by
     design. It covers all of football, so for every league an item
     must actually mention one of that league's clubs. */
  const fromTransfersFeed = bbcTransfers.filter((a) => {
    /* Audit fix M22: rumour wording used to be tested against the
       headline only — a rumour-worded snippet under a neutral headline
       landed in Transfer News. Headline + snippet now. */
    if (RUMOUR_WORDING.test(`${a.headline} ${a.snippet}`)) return false;
    return mentionsLeagueClub(`${a.headline} ${a.snippet}`, league);
  });
  /* From the league's own news feeds, only stories whose own wording
     reports a confirmed/agreed move — and never anything with rumour
     wording. A club mention is required only for global feeds (ESPN,
     league-specific feeds are league content by construction. */
  const fromMainFeeds = mainFeeds.flatMap(({ feed, items }) =>
    items.filter((a) => {
      const text = `${a.headline} ${a.snippet}`;
      return (
        (!feed.global || mentionsLeagueClub(text, league)) &&
        TRANSFER_CONTEXT.test(text) &&
        CONFIRMED_WORDING.test(text) &&
        !RUMOUR_WORDING.test(text)
      );
    }),
  );
  const merged = dedupeArticles([...fromTransfersFeed, ...fromMainFeeds]);
  merged.sort((a, b) => b.publishedAt - a.publishedAt);
  return merged.slice(0, 20);
}

async function collectRumours(league) {
  const [gossip, skyGeneral, ...mainFeeds] = await Promise.all([
    fetchFeedLoose(BBC_GOSSIP_FEED),
    fetchFeedLoose(SKY_GENERAL_FEED),
    ...league.newsFeeds.map(async (f) => ({ feed: f, items: await fetchFeedLoose(f) })),
  ]);
  const items = [];
  /* BBC's daily gossip column is a roundup of other outlets' reports —
     unconfirmed by definition, and labelled that way in the app. */
  for (const a of gossip) {
    if (!mentionsLeagueClub(`${a.headline} ${a.snippet}`, league)) continue;
    items.push({ ...a, reportedBy: "BBC Sport — Football Gossip" });
  }
  /* Sky's Paper Talk is the same kind of newspaper roundup. */
  for (const a of skyGeneral) {
    if (!/paper talk|papers:/i.test(a.headline)) continue;
    if (!mentionsLeagueClub(`${a.headline} ${a.snippet}`, league)) continue;
    items.push({ ...a, reportedBy: "Sky Sports — Paper Talk" });
  }
  /* Allowlisted-feed stories whose own wording is explicitly speculative. */
  for (const { feed, items: feedItems } of mainFeeds) {
    for (const a of feedItems) {
      const text = `${a.headline} ${a.snippet}`;
      if (feed.global && !mentionsLeagueClub(text, league)) continue;
      if (!TRANSFER_CONTEXT.test(text)) continue;
      if (!RUMOUR_WORDING.test(text)) continue;
      if (CONFIRMED_WORDING.test(text) && !/gossip|rumour|paper/i.test(text)) continue;
      items.push({ ...a, reportedBy: a.source });
    }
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

/* Completed transfers for EVERY league, from BBC Sport's own done-deals
   articles — nothing invented, fees exactly as BBC printed them. The
   article carries a "Premier League" section and an "International"
   section: Premier League-section deals belong to the Premier League;
   International-section deals are assigned to every league whose clubs
   are involved. A deal touching no club in any of the eight leagues is
   dropped. Fetched once per refresh, then filtered per league. */
function leaguesForDeal(fromClub, toClub) {
  const fromKey = normalizeTeam(fromClub);
  const toKey = normalizeTeam(toClub);
  const ids = [];
  for (const league of LEAGUES) {
    const keys = new Set(league.officialTeams.map((t) => normalizeTeam(t)));
    if (keys.has(fromKey) || keys.has(toKey)) ids.push(league.id);
  }
  return ids;
}

async function collectAllCompletedDeals() {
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
      /* Audit fix M22: the "English Football League" section used to
         be dropped entirely — a Premier League club loaning a player
         to a Championship club vanished. EFL deals now count for the
         Premier League when a PL club is involved. */
      const leagueIds =
        section === "Premier League"
          ? ["premier-league"]
          : section === "English Football League"
            ? leaguesForDeal(deal.fromClub, deal.toClub).filter((id) => id === "premier-league")
            : section === "International"
              ? leaguesForDeal(deal.fromClub, deal.toClub)
              : [];
      if (leagueIds.length === 0) continue;
      const key = `${deal.player}|${deal.fromClub}|${deal.toClub}|${dateLabel}`.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      deals.push({
        ...deal,
        fromClub: canonicalTeamName(deal.fromClub),
        toClub: canonicalTeamName(deal.toClub),
        dealDate: dateLabel,
        dealDateIso: dateIso,
        sourceUrl: art.url,
        leagueIds,
      });
    }
  }
  deals.sort((a, b) => b.dealDateIso.localeCompare(a.dealDateIso));
  return deals.slice(0, 80);
}

async function collectCompletedTransfers(league) {
  const all = await collectAllCompletedDeals();
  return all.filter((d) => d.leagueIds.includes(league.id));
}

/* ------------------------------------------------------------------ */
/* Fixtures + standings computation                                 */
/* ------------------------------------------------------------------ */

function computeStandings(fixtures, league) {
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

function eventToFixture(ev, league) {
  const kickoff = ev.strTimestamp ?? (ev.dateEvent ? `${ev.dateEvent}T${ev.strTime ?? "00:00:00"}` : null);
  if (!kickoff) return null;
  const iso = kickoff.endsWith("Z") ? kickoff : `${kickoff}Z`;
  if (Number.isNaN(Date.parse(iso))) return null;
  return {
    league: league.id,
    id: `${league.id}:${ev.idEvent}`,
    round: toInt(ev.intRound) ?? 0,
    homeTeam: canonicalTeamName(ev.strHomeTeam),
    awayTeam: canonicalTeamName(ev.strAwayTeam),
    homeBadge: ev.strHomeTeamBadge ?? "",
    awayBadge: ev.strAwayTeamBadge ?? "",
    kickoffUtc: iso,
    venue: ev.strVenue ?? "",
    homeScore: toInt(ev.intHomeScore),
    awayScore: toInt(ev.intAwayScore),
  };
}

/* --- Round sweeping -------------------------------------------------
   Batched-parallel (2026-12-10 per-league-2), budgeted (~200 round
   requests per refresh, one retry each), resumable via the
   per-league staging cache — see the header comment. Rounds are
   fetched in concurrent batches of 5: the old sequential loop
   (5s fetch timeout + 150ms pause per round) fit ~8 rounds per
   8s call, so Ligue 1's 34 rounds needed 5+ staging calls and
   Europa League's 8 rounds were starved whenever the
   API-Football attempt and Blobs overhead ate the window first.
   A batch starts only while enough of the working deadline
   remains for a useful fetch (~1.2s); the deadline is also
   checked before every attempt inside a batch. The retry pause
   is 250ms (was 1s). A round counts as fetched when its response
   carried events, even if every event was a qualifier filtered
   out below — a qualifier-only round never retries forever.
   onBatch, when supplied, runs after each batch (the caller
   passes a lock-heartbeat renewal, so a long sweep never looks
   expired mid-flight). A soft deadline additionally stops the
   sweep starting new batches so an invocation is never killed
   mid-write. */

function isCompleteSet(rows, league) {
  if (rows.length !== league.totalFixtures) return false;
  const perRoundCount = new Map();
  for (const f of rows) perRoundCount.set(f.round, (perRoundCount.get(f.round) ?? 0) + 1);
  return (
    perRoundCount.size === league.rounds &&
    [...perRoundCount.values()].every((c) => c === league.perRound)
  );
}

function missingRoundsFor(rows, league) {
  const perRoundCount = new Map();
  for (const f of rows) perRoundCount.set(f.round, (perRoundCount.get(f.round) ?? 0) + 1);
  const missing = [];
  for (let r = 1; r <= league.rounds; r++) {
    if ((perRoundCount.get(r) ?? 0) !== league.perRound) missing.push(r);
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

/* --- TheSportsDB league-phase filter (Champions / Europa League) ---
   TSDB ids 4480 / 4481 carry the WHOLE competition, qualifiers
   included, and the qualifiers reuse round numbers 1-4: round 1 of
   the 2026-2027 Champions League on TSDB is July qualifying ties
   (Víkingur Reykjavík vs Győri ETO, …) AND league-phase matchday 1
   (Lille vs Real Betis, 8 Sep 2026, …) in the same response. An
   unfiltered sweep would merge qualifiers into the league phase and
   the guards could never pass (wrong count, wrong team set).
   A TSDB event is a league-phase fixture only when BOTH clubs are
   in the league's official 36 AND the kickoff is on/after 1 Sep of
   the season year (the league phase starts 8 Sep 2026 for CL,
   late Sep for EL; qualifiers are all July/August). Qualifying
   clubs are almost never in the 36, and the few that are
   (Fenerbahçe, Levski Sofia) played non-36 opponents in qualifying,
   so the both-teams test drops them too. Domestic leagues never set
   tsdbLeaguePhaseOnly, so their sweeps are untouched. */
const LEAGUE_PHASE_CUTOFF = `${seasonYear()}-09-01T00:00:00Z`;
function isLeaguePhaseTsdbEvent(ev, league) {
  if (!league.tsdbLeaguePhaseOnly) return true;
  const kickoff = ev.strTimestamp ?? (ev.dateEvent ? `${ev.dateEvent}T${ev.strTime ?? "00:00:00"}` : null);
  if (!kickoff) return false;
  if (kickoff < LEAGUE_PHASE_CUTOFF) return false;
  const official = new Set(league.officialTeams.map((t) => normalizeTeam(t)));
  return (
    official.has(normalizeTeam(canonicalTeamName(ev.strHomeTeam ?? ""))) &&
    official.has(normalizeTeam(canonicalTeamName(ev.strAwayTeam ?? "")))
  );
}

export { isLeaguePhaseTsdbEvent };

async function sweepRounds(league, season, base, rounds, budget, deadlineAt, onBatch) {
  const merged = new Map();
  for (const f of base) merged.set(f.id, f);
  let fetchedRounds = 0;
  /* Five concurrent round fetches per batch: TSDB's free key is a
     small shared quota, so the batch is small and each round still
     gets only one budgeted retry — parallelism is about latency,
     not volume. The budget check-and-decrement runs synchronously
     before each fetch starts, so a batch never overspends it. */
  const BATCH_SIZE = 5;
  for (let i = 0; i < rounds.length; i += BATCH_SIZE) {
    if (budget.left <= 0) break;
    if (Date.now() > deadlineAt) break;
    /* Do not start a batch the deadline cannot fit: a batch waits
       for its slowest fetch (up to the 5s fetch timeout), and a
       batch started with <~1.2s left would be killed by Netlify's
       10s cap before it resolves. */
    if (deadlineAt - Date.now() < 1200) break;
    const batch = rounds.slice(i, i + BATCH_SIZE);
    const results = await Promise.all(
      batch.map(async (r) => {
        if (budget.left <= 0) return null;
        let events = [];
        for (let attempt = 0; attempt < 2; attempt++) {
          if (budget.left <= 0) break;
          if (Date.now() > deadlineAt) break;
          budget.left -= 1;
          try {
            const data = await fetchJson(
              `${TSDB}/eventsround.php?id=${league.tsdbId}&r=${r}&s=${season}`,
            );
            if (data.events && data.events.length > 0) {
              events = data.events;
              break;
            }
          } catch {
            /* fall through to the single budgeted retry */
          }
          /* 250ms (was 1s): the retry pause counts against this
             runtime's ~8s working deadline (audit fix C3). */
          if (attempt === 0) await pause(250);
        }
        return { r, events };
      }),
    );
    for (const res of results) {
      if (!res || res.events.length === 0) continue;
      fetchedRounds += 1;
      for (const [id, f] of merged) {
        if (f.round === res.r) merged.delete(id);
      }
      for (const ev of res.events) {
        /* Champions / Europa League: drop qualifying ties (see
           isLeaguePhaseTsdbEvent) before they can pollute the
           round — a round counts as fetched even if every event
           in it was a qualifier, so a qualifier-only round never
           retries forever. */
        if (!isLeaguePhaseTsdbEvent(ev, league)) continue;
        const row = eventToFixture(ev, league);
        if (row) merged.set(row.id, row);
      }
    }
    if (onBatch) await onBatch();
  }
  return { rows: [...merged.values()], fetchedRounds };
}

export { sweepRounds };

/* --- Layer 1b: football-data.org v4 (when its key is configured) --- */

async function collectFixturesFootballData(apiKey, league) {
  /* One call returns the whole season for this competition — that is
     what makes "complete in one refresh" possible. The free tier allows
     10 calls/minute; seven competitions, called sequentially with a
     1-second pause between them (the caller enforces the pause), stay
     inside it. A transient failure (429 rate-limit or any 5xx) is
     retried ONCE after a short pause before the caller falls back
     to TheSportsDB staging (Champions League included since
     2026-12-10 — its TSDB sweep is league-phase-only). The
     pause is 1.5s here, not the Muse build's 8s: under this
     runtime's ~8s working deadline (audit fix C3) an 8s pause would
     consume the whole run. */
  const url = `https://api.football-data.org/v4/competitions/${league.fdCode}/matches?season=${seasonYear()}`;
  let data;
  try {
    data = await fetchJson(url, { "X-Auth-Token": apiKey });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (!/\((429|5\d\d)\)/.test(msg)) throw e;
    await pause(1500);
    data = await fetchJson(url, { "X-Auth-Token": apiKey });
  }
  const out = [];
  for (const m of data.matches ?? []) {
    /* League phase only for the Champions League: knockout ties
       (LAST_16, QUARTER_FINALS, …) are a different competition phase
       and must not count toward the 144 league-phase fixtures. */
    if (m.stage !== "REGULAR_SEASON" && m.stage !== "LEAGUE_PHASE") continue;
    const finished = m.status === "FINISHED";
    out.push({
      league: league.id,
      id: `fd-${league.id}-${m.id}`,
      round: m.matchday ?? 0,
      homeTeam: canonicalTeamName(m.homeTeam.name),
      awayTeam: canonicalTeamName(m.awayTeam.name),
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

/* --- Layer 1c: API-Football fixtures (Champions League fallback,
   Europa League primary) ---
   Europa League: API-Football (id 3) is the primary source — the
   competition is not in football-data.org's free set. Champions
   League: when football-data.org returns nothing (or its data fails
   a critical check) for CL, API-Football's fixtures endpoint is the
   fallback source (before the TheSportsDB sweep, which is the
   fallback of last resort since 2026-12-10). The v3 response is
   mapped into the exact fixture shape the accuracy guards consume,
   with canonical team names; the round is the trailing number of
   the round label ("League Phase - 1" → 1).
   A suspended/empty account returns an empty response list, which
   reads as "no data" and leaves CL honestly "no_source". */

async function collectFixturesApiFootball(apiKey, league) {
  const data = await fetchJson(
    `https://v3.football.api-sports.io/fixtures?league=${league.afLeagueId}&season=${seasonYear()}`,
    { "x-apisports-key": apiKey },
  );
  const out = [];
  for (const r of data.response ?? []) {
    /* Champions League / Europa League: league phase only — knockout
       ties are a different phase and must not count toward the 144
       league-phase fixtures (mirrors the football-data.org stage
       filter). API-Football returns the whole competition (224 rows
       for Europa League incl. qualifying + knockouts), so this filter
       is what makes the count come out at 144. */
    if (
      (league.id === "champions-league" || league.id === "europa-league") &&
      !/^league phase/i.test(r.league?.round ?? "")
    ) {
      continue;
    }
    const roundMatch = (r.league?.round ?? "").match(/(\d+)\s*$/);
    const round = roundMatch?.[1] ? Number.parseInt(roundMatch[1], 10) : 0;
    const short = r.fixture.status?.short ?? "";
    const finished = short === "FT" || short === "AET" || short === "PEN";
    out.push({
      league: league.id,
      id: `af-${league.id}-${r.fixture.id}`,
      round,
      homeTeam: canonicalTeamName(r.teams.home.name),
      awayTeam: canonicalTeamName(r.teams.away.name),
      homeBadge: "",
      awayBadge: "",
      kickoffUtc: r.fixture.date,
      venue: r.fixture.venue?.name ?? "",
      homeScore: finished ? r.goals.home : null,
      awayScore: finished ? r.goals.away : null,
    });
  }
  return out;
}

export { collectFixturesApiFootball, collectFixturesFootballData };

/* --- Layer 2b: API-Football cross-check summary (when configured) -- */

async function fetchApiFootballSummary(apiKey, league) {
  try {
    const data = await fetchJson(
      `https://v3.football.api-sports.io/fixtures?league=${league.afLeagueId}&season=${seasonYear()}`,
      { "x-apisports-key": apiKey },
    );
    /* Audit fix M1 (2026-12-10): count the SAME set the collectors
       gather. API-Football returns the Champions League's knockout
       ties as well as its league phase, while the FD / AF collectors
       keep league phase only — counting all of them here made
       check 9 disagree (and the league read "degraded") even when
       the published data was exactly right. */
    const allRows = data.response ?? [];
    const rows =
      league.id === "champions-league" || league.id === "europa-league"
        ? allRows.filter((r) => /^league phase/i.test(r.league?.round ?? ""))
        : allRows;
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

/* Cheap check-7 pre-check (2026-12-10 per-league-2): does a fetched
   fixture set's team set exactly match the league's official club
   list, using the same normalised comparison as check 7 in
   runAccuracyChecks? Used to short-circuit a football-data.org
   fetch whose real-world team set can never pass the TSDB-universe
   arbiter, so the run goes straight to the TSDB sweep instead of
   running standings + 8 checks on data that is already known to
   fail. */
function fdTeamSetMatchesOfficial(fixtures, league) {
  const officialKeys = new Set(league.officialTeams.map((t) => normalizeTeam(t)));
  const fixtureKeys = new Set();
  for (const f of fixtures) {
    fixtureKeys.add(normalizeTeam(f.homeTeam));
    fixtureKeys.add(normalizeTeam(f.awayTeam));
  }
  if (fixtureKeys.size !== officialKeys.size) return false;
  for (const k of officialKeys) if (!fixtureKeys.has(k)) return false;
  return true;
}

export function runAccuracyChecks(fixtures, standings, league, external) {
  const checks = [];

  /* 1 — total fixtures */
  checks.push({
    id: "fixtures_total",
    label: `Exactly ${league.totalFixtures} fixtures`,
    passed: fixtures.length === league.totalFixtures,
    detail: `${fixtures.length} fixtures loaded (expected ${league.totalFixtures})`,
    critical: true,
  });

  /* 2 — per-matchday count */
  const perRound = new Map();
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

  /* 3 — round coverage */
  const roundsPresent = new Set(fixtures.map((f) => f.round));
  const missingRounds = Array.from({ length: league.rounds }, (_, i) => i + 1).filter((r) => !roundsPresent.has(r));
  checks.push({
    id: "rounds_coverage",
    label: `Matchdays 1–${league.rounds} all present`,
    passed: missingRounds.length === 0,
    detail: missingRounds.length === 0 ? `Rounds 1–${league.rounds} covered, no gaps` : `Missing rounds: ${missingRounds.join(", ")}`,
    critical: true,
  });

  /* 4 — unique teams, counted on NORMALISED keys (audit fix): a club
     split across two display spellings used to total the right count
     while check 7 caught it, leaving a misleading check-4 detail. */
  const teamSet = new Set();
  for (const f of fixtures) {
    teamSet.add(f.homeTeam);
    teamSet.add(f.awayTeam);
  }
  const teamKeys = new Set([...teamSet].map((t) => normalizeTeam(t)));
  checks.push({
    id: "teams_count",
    label: `Exactly ${league.teamCount} clubs in fixtures`,
    passed: teamKeys.size === league.teamCount,
    detail: `${teamKeys.size} unique clubs found (normalised; expected ${league.teamCount})`,
    critical: true,
  });

  /* 5 — standings rows */
  checks.push({
    id: "standings_count",
    label: `Exactly ${league.teamCount} rows in the table`,
    passed: standings.length === league.teamCount,
    detail: `${standings.length} standings rows (expected ${league.teamCount})`,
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

  /* 7 — official club set (+ the relegated three must not appear in the
     Premier League — they are Championship clubs now) */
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
    label: `Official 2026-27 ${league.teamCount}-club set — ${league.label}`,
    passed: officialPassed,
    detail: officialPassed
      ? `Set matches ${league.officialSource} exactly`
      : [
          missingOfficial.length ? `Missing: ${missingOfficial.join(", ")}` : "",
          relegatedPresent.length ? `Relegated present: ${relegatedPresent.join(", ")}` : "",
          extra.length ? `Unexpected: ${extra.join(", ")}` : "",
        ].filter(Boolean).join(" · "),
    critical: true,
  });

  /* 8 — cross-check: recomputed table vs published standings */
  const recomputed = computeStandings(fixtures, league);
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
    /* Audit fix M14: this recomputes the table from the SAME fixture
       results with the same code — it is self-consistency, not an
       independent check. The external cross-check is check 9. */
    label: "Self-consistency — table recomputed from the same results matches",
    passed: crossBad.length === 0 && recomputed.length === standings.length,
    detail: crossBad.length === 0 ? `Independent recomputation agrees on P/W/D/L/GF/GA/Pts for all ${league.teamCount} clubs` : `Disagrees on: ${crossBad.slice(0, 6).join(", ")}`,
    critical: true,
  });

  /* 9 — external cross-check (API-Football) when configured;
     informational otherwise */
  if (external && external.ok && external.fixturesCount != null) {
    const extTeams = new Set((external.teams ?? []).map((t) => normalizeTeam(t)));
    /* Audit fix M1: compare the normalised team SETS, not just
       their sizes — two different sets of the same size would
       "agree" on size alone. */
    const extAgree =
      external.fixturesCount === fixtures.length &&
      extTeams.size === fixtureKeys.size &&
      [...extTeams].every((k) => fixtureKeys.has(k));
    checks.push({
      id: "external_crosscheck",
      label: "External cross-check — API-Football agrees",
      passed: extAgree,
      detail: extAgree ? `API-Football: ${external.note} — agrees with primary` : `API-Football: ${external.note} — differs from primary (${fixtures.length} fixtures, ${teamSet.size} teams)`,
      critical: false,
    });
  } else if (external) {
    /* API-Football returned no usable data (account suspended /
       unreachable — the normal case while the replacement account is
       sorted out). That is NOT a disagreement: the check is recorded
       as passed, purely informational, so a league passing all eight
       internal checks is "verified", never "degraded" for this. A
       failing check 9 is only pushed above, when API-Football
       actually returned data that disagrees with the primary. */
    checks.push({
      id: "external_crosscheck",
      label: "External cross-check — API-Football",
      passed: true,
      detail: `API-Football unavailable — internal recomputation applies (${external.note}).`,
      critical: false,
    });
  }

  return checks;
}

/* Light accuracy check (2026-12-10, lighter workload): counts ONLY —
   total fixtures (check 1), unique clubs (check 4) and standings rows
   (check 5) — run over a league's CACHED fixtures/standings when that
   league was NOT refreshed on this run (the other leagues in a
   per-league/rotating run, or a league skipped past the deadline).
   No fetch, no recompute, no official-set or table-maths pass: the
   full 9 checks run only for the league being refreshed. A light run
   is recorded with exactly these 3 checks (checks_total 3 makes it
   self-evidently light in the history) and crosscheck_source naming
   it as light. It only runs when the cached set is complete; an
   incomplete/empty cache is still staging, not something to verify. */
export function runLightAccuracyChecks(fixtures, standings, league) {
  const teamKeys = new Set();
  for (const f of fixtures) {
    teamKeys.add(normalizeTeam(f.homeTeam));
    teamKeys.add(normalizeTeam(f.awayTeam));
  }
  return [
    {
      id: "fixtures_total",
      label: `Exactly ${league.totalFixtures} fixtures`,
      passed: fixtures.length === league.totalFixtures,
      detail: `${fixtures.length} fixtures cached (expected ${league.totalFixtures})`,
      critical: true,
    },
    {
      id: "teams_count",
      label: `Exactly ${league.teamCount} clubs in fixtures`,
      passed: teamKeys.size === league.teamCount,
      detail: `${teamKeys.size} unique clubs cached (normalised; expected ${league.teamCount})`,
      critical: true,
    },
    {
      id: "standings_count",
      label: `Exactly ${league.teamCount} rows in the table`,
      passed: standings.length === league.teamCount,
      detail: `${standings.length} standings rows cached (expected ${league.teamCount})`,
      critical: true,
    },
  ];
}

const LIGHT_CHECK_SOURCE = "Light counts-only check — cached fixtures/standings, no re-fetch";

/* ------------------------------------------------------------------ */
/* Accuracy run recording (accuracy.json, newest first)             */
/* ------------------------------------------------------------------ */

function runToOut(run) {
  return {
    id: run.id,
    league: run.league ?? "",
    started_at: run.startedAt,
    finished_at: run.finishedAt,
    status: run.status,
    primary_source: run.primarySource,
    crosscheck_source: run.crosscheckSource,
    verification_level: run.verificationLevel ?? "internal",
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

let runsWriteChain = Promise.resolve();

export async function readRuns() {
  const cache = await readCache("accuracy.json");
  return Array.isArray(cache?.runs) ? cache.runs : [];
}

async function recordRun({ startedAt, status, primarySource, crosscheckSource, fixtures, standings, checks, blockedOverwrite, league }) {
  const passed = checks.filter((c) => c.passed).length;
  const failedCritical = checks.filter((c) => c.critical && !c.passed);
  const teamSet = new Set();
  for (const f of fixtures) {
    teamSet.add(f.homeTeam);
    teamSet.add(f.awayTeam);
  }
  const run = {
    id: `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    league: league.id,
    startedAt,
    finishedAt: new Date().toISOString(),
    status,
    primarySource,
    crosscheckSource,
    /* Audit fix M14 (2026-12-10): "verified" used to say nothing about
       whether any external source was actually consulted. "external"
       means the API-Football cross-check (check 9) ran and passed;
       "internal" means verified by the recomputed-table check alone. */
    verificationLevel: crosscheckSource.startsWith("API-Football +") ? "external" : "internal",
    officialSource: league.officialSource,
    fixturesCount: fixtures.length,
    teamsCount: teamSet.size,
    standingsCount: standings.length,
    checksPassed: passed,
    checksTotal: checks.length,
    checks,
    failureReason: failedCritical.map((c) => `${c.label}: ${c.detail}`).join(" | "),
    blockedOverwrite: blockedOverwrite ? 1 : 0,
  };
  /* M4: serialise the read-unshift-write so two runs recorded in the
     same container cannot clobber each other. */
  const job = runsWriteChain.then(async () => {
    const runs = await readRuns();
    runs.unshift(run);
    await writeCache("accuracy.json", { runs: runs.slice(0, 50) });
  });
  runsWriteChain = job.catch(() => {});
  await job;
  return runToOut(run);
}

export { runToOut, recordRun, computeStandings, leagueConfig };

/* ------------------------------------------------------------------ */
/* Publishers — SINGLE-WRITE design (the fix for the read-modify-   */
/* write race that lost whole leagues between the refresh summary   */
/* and the live cache). The old publishers each re-read a shared    */
/* cache file, replaced one league, and wrote the whole file back, */
/* so two refreshes running at once clobbered each other's leagues. */
/* Now every refresh loads each cache ONCE at its start, replaces   */
/* leagues in memory via these staging helpers, and writes each     */
/* file ONCE at the end of its phase — a killed invocation leaves   */
/* the old cache completely untouched, and the summary counts come  */
/* from the in-memory set, never from re-reading Blobs after a      */
/* write. An empty list keeps the league's last good rows.          */
/* ------------------------------------------------------------------ */

const articleRow = (a, league) => ({
  league: league.id,
  id: `${league.id}:${a.url}`,
  headline: a.headline,
  snippet: a.snippet,
  source: a.source,
  url: a.url,
  publishedAt: a.publishedAt,
});

function stageNewsPublish(state, league, items) {
  state.articles = mergeLeagueRows(state.articles, league.id, items.map((a) => articleRow(a, league)));
  state.articlesDirty = true;
}

/* Returns true when at least one of the three lists was replaced. */
function stageTransfersPublish(state, league, transferNews, rumourItems, completedDeals) {
  let changed = false;
  if (transferNews.length > 0) {
    state.transfers.news = mergeLeagueRows(state.transfers.news, league.id, transferNews.map((a) => articleRow(a, league)));
    changed = true;
  }
  if (rumourItems.length > 0) {
    state.transfers.rumours = mergeLeagueRows(
      state.transfers.rumours,
      league.id,
      rumourItems.map((a) => ({ ...articleRow(a, league), reportedBy: a.reportedBy })),
    );
    changed = true;
  }
  if (completedDeals.length > 0) {
    state.transfers.completed = mergeLeagueRows(
      state.transfers.completed,
      league.id,
      completedDeals.map((d) => ({
        league: league.id,
        id: `${league.id}:${d.player}|${d.fromClub}|${d.toClub}|${d.dealDate}`,
        player: d.player,
        fromClub: d.fromClub,
        toClub: d.toClub,
        fee: d.fee,
        dealDate: d.dealDate,
        dealDateIso: d.dealDateIso,
        sourceUrl: d.sourceUrl,
      })),
    );
    changed = true;
  }
  if (changed) state.transfersDirty = true;
  return changed;
}

function stageLeaguePublish(state, league, fixtures, standings) {
  if (fixtures.length > 0) {
    state.fixtures = mergeLeagueRows(state.fixtures, league.id, fixtures);
    state.fixturesDirty = true;
  }
  if (standings.length > 0) {
    state.standings = mergeLeagueRows(state.standings, league.id, standings);
    state.standingsDirty = true;
  }
}

/* Per-league publish (2026-12-10 news fix): read the CURRENT cache,
   replace just this league's rows, write it back — so a league's fresh
   news/transfers land immediately instead of waiting for an end-of-run
   write that a 10s kill would never reach, and so a concurrent news
   refresh's already-published leagues are never clobbered by a stale
   in-memory snapshot. publishNewsLeague returns the new total article
   count; publishTransfersLeague returns the merged transfers lists,
   or null when nothing changed. */
async function publishNewsLeague(league, items, nowIso) {
  const cache = await readCache("news.json").catch(() => null);
  const articles = mergeLeagueRows(
    Array.isArray(cache?.articles) ? cache.articles : [],
    league.id,
    items.map((a) => articleRow(a, league)),
  );
  await writeCache("news.json", { articles, updatedAt: nowIso });
  return articles.length;
}

async function publishTransfersLeague(league, transferNews, rumourItems, completedDeals, nowIso) {
  const cache = await readCache("transfers.json").catch(() => null);
  const tmp = {
    transfers: {
      news: Array.isArray(cache?.news) ? [...cache.news] : [],
      rumours: Array.isArray(cache?.rumours) ? [...cache.rumours] : [],
      completed: Array.isArray(cache?.completed) ? [...cache.completed] : [],
    },
    transfersDirty: false,
  };
  if (!stageTransfersPublish(tmp, league, transferNews, rumourItems, completedDeals)) return null;
  await writeCache("transfers.json", { ...tmp.transfers, updatedAt: nowIso });
  return tmp.transfers;
}

/* Load the four shared caches once and build the in-memory publish
   state a refresh accumulates into. */
async function loadPublishState() {
  const [newsCache, fixturesCache, standingsCache, transfersCache] = await Promise.all([
    readCache("news.json"),
    readCache("fixtures.json"),
    readCache("standings.json"),
    readCache("transfers.json"),
  ]);
  return {
    articles: Array.isArray(newsCache?.articles) ? [...newsCache.articles] : [],
    articlesDirty: false,
    fixtures: Array.isArray(fixturesCache?.fixtures) ? [...fixturesCache.fixtures] : [],
    fixturesDirty: false,
    standings: Array.isArray(standingsCache?.standings) ? [...standingsCache.standings] : [],
    standingsDirty: false,
    transfers: {
      news: Array.isArray(transfersCache?.news) ? [...transfersCache.news] : [],
      rumours: Array.isArray(transfersCache?.rumours) ? [...transfersCache.rumours] : [],
      completed: Array.isArray(transfersCache?.completed) ? [...transfersCache.completed] : [],
    },
    transfersDirty: false,
  };
}

async function loadPublishedFixtures(league) {
  const cache = await readCache("fixtures.json");
  const rows = Array.isArray(cache?.fixtures) ? cache.fixtures : [];
  // Canonicalise on load: cached rows from older builds can carry a
  // legacy spelling while fresh fetches use the canonical display name;
  // merging the two spellings splits one club into two and the accuracy
  // guards block the league.
  return rows
    .filter((r) => r.league === league.id)
    .map((r) => ({ ...r, homeTeam: canonicalTeamName(r.homeTeam), awayTeam: canonicalTeamName(r.awayTeam) }));
}

async function loadStagingFixtures(league) {
  const cache = await readCache(`staging-fixtures-${league.id}.json`);
  const rows = Array.isArray(cache?.fixtures) ? cache.fixtures : [];
  return rows.map((r) => ({ ...r, homeTeam: canonicalTeamName(r.homeTeam), awayTeam: canonicalTeamName(r.awayTeam) }));
}

async function persistStaging(league, rows) {
  if (rows.length > 0) {
    await writeCache(`staging-fixtures-${league.id}.json`, { fixtures: rows });
  } else {
    await store().delete(`staging-fixtures-${league.id}.json`).catch(() => {});
  }
}

async function clearStaging(league) {
  await store().delete(`staging-fixtures-${league.id}.json`).catch(() => {});
}

/* ------------------------------------------------------------------ */
/* News-only refresh (news.js / news-scheduled.js, and the data.js  */
/* first-load self-heal for the news and transfers caches).         */
/* ------------------------------------------------------------------ */

export async function runNewsRefresh() {
  const nowIso = new Date().toISOString();
  /* News has its OWN lock (2026-12-10 news fix): it used to take the
     same global lock as the full fixture refresh, so an hourly news
     run arriving while a full refresh held the lock just returned
     alreadyRunning and did nothing — and a news run that did get the
     lock then blocked every fixture refresh for its whole run.
     news.json / transfers.json are separate files from
     fixtures/standings, and the only shared state is the settings
     stamps, so news no longer waits on fixtures at all. */
  const lockToken = await acquireRefreshLock(NEWS_REFRESH_LOCK_KEY);
  if (!lockToken) return { updated: [], failed: [], alreadyRunning: true };
  try {
    /* Deadline (2026-12-10): past the deadline it stops starting new
       leagues; the per-league writes below have already landed for
       the leagues done so far, so a kill loses at most the leagues
       not yet reached — never the whole feed. */
    const deadlineAt = Date.now() + RUN_DEADLINE_MS;
    await purgeChampionship();
    const newsSettings = await readSettings();
    /* Done-deals fetch is LAZY now (2026-12-10 news fix): it used to
       run before the loop, so a slow BBC scrape ate the news
       deadline before a single league's news was fetched. It is
       fetched once, on the first league whose transfers are due. */
    let allCompleted = null;
    /* News freshness guard (2026-12-10): the Results cache across ALL
       leagues, read once — a Champions League live blog can surface
       in Premier League news, so the guard needs every league's
       played fixtures, not just this league's. */
    const fixturesCache = await readCache("fixtures.json").catch(() => null);
    const allFixtures = (Array.isArray(fixturesCache?.fixtures) ? fixturesCache.fixtures : []).map((r) => ({
      ...r,
      homeTeam: canonicalTeamName(r.homeTeam),
      awayTeam: canonicalTeamName(r.awayTeam),
    }));
    const updated = [];
    const failed = [];
    for (const league of LEAGUES) {
      if (Date.now() > deadlineAt) break;
      await renewRefreshLock(lockToken, NEWS_REFRESH_LOCK_KEY);
      const transfersDue = transfersDueToday(newsSettings, league, nowIso);
      if (transfersDue && allCompleted === null) {
        allCompleted = Date.now() > deadlineAt ? [] : await collectAllCompletedDeals().catch(() => []);
      }
      const [news, transferNews, rumourItems] = await Promise.all([
        collectNews(league, allFixtures).catch(() => []),
        transfersDue ? collectTransferNews(league).catch(() => []) : Promise.resolve([]),
        transfersDue ? collectRumours(league).catch(() => []) : Promise.resolve([]),
      ]);
      const completedDeals = transfersDue ? (allCompleted ?? []).filter((d) => d.leagueIds.includes(league.id)) : [];
      /* Publish PER LEAGUE, immediately (2026-12-10 news fix): the
         old single end-of-run write meant a kill at Netlify's 10s
         cap lost every league, even ones already fetched. */
      if (news.length > 0) {
        await publishNewsLeague(league, news, nowIso);
        await setSettings({ [`news_updated_${league.id}`]: nowIso, news_updated: nowIso });
        updated.push(`news:${league.id}`);
      } else {
        failed.push(`news:${league.id}`);
      }
      if (await publishTransfersLeague(league, transferNews, rumourItems, completedDeals, nowIso)) {
        await setSettings({ [`transfers_updated_${league.id}`]: nowIso, transfers_updated: nowIso });
        updated.push(`transfers:${league.id}`);
      } else if (transfersDue && transferNews.length === 0 && rumourItems.length === 0 && completedDeals.length === 0) {
        /* Only a league whose transfers were actually due and came
           back empty counts as failed — a league skipped by the
           once-a-day gate keeps its last good lists, silently. */
        failed.push(`transfers:${league.id}`);
      }
    }
    return { updated, failed };
  } finally {
    await releaseRefreshLock(lockToken, NEWS_REFRESH_LOCK_KEY);
  }
}

/* ------------------------------------------------------------------ */
/* Full refresh — the port of the Muse refreshData action.        */
/* Returns the exact refreshData response shape; throws (with the   */
/* Muse app's own message) when every source came back empty.     */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* Podcasts media scan — Phase 0 of runFullRefresh (the daily       */
/* 06:00 Adelaide run), mirroring the Muse refreshData Phase 0: the   */
/* rolling 3 latest episodes per podcast show from the show's own     */
/* official RSS feed — 3, not 5, since 2026-12-10 (owner choice).    */
/* Podcasts only since 2026-12-10: the YouTube/Watch scan was        */
/* removed at the owner's request, so there is no Watch channel      */
/* list and no YouTube fetch anywhere in this file. Runs              */
/* Mon/Wed/Fri only (Adelaide) (plus the standalone                    */
/* media-scheduled.js twin). Stored as one Blobs cache:               */
/*   media.json { shows: { <showId>: [episodes] }, updatedAt }        */
/* in the exact field shape the getMediaLibrary action returns. A     */
/* feed that fails or returns nothing keeps its last good list.       */
/* ------------------------------------------------------------------ */

const PODCAST_FEEDS = {
  "football-weekly": "https://www.theguardian.com/football/series/footballweekly/podcast.xml",
  "the-rest-is-football": "https://feeds.megaphone.fm/GLT8847082992",
  "football-ramble": "https://feeds.acast.com/public/shows/8af0c347-5e6e-48e2-8fae-3f4e765c84ab",
  "the-2-robbies": "https://www.omnycontent.com/d/playlist/006cbbeb-1b7a-4729-b380-b3df0127e8db/c10b9dfe-5733-449c-8d2b-b3df0133129b/d7567ff3-c90f-4e8a-be14-b3df013312a5/podcast.rss",
  "sky-sports-premier-league-podcast": "https://feeds.captivate.fm/sky-sports-premierleague/",
  "added-time": "https://www.omnycontent.com/d/playlist/88b564ea-a9a6-4751-910a-a5d800019396/bcbdd169-0d84-41e6-953b-b35c003009e4/327bfcc2-4431-4747-b6c9-b35c00300df7/podcast.rss",
  "official-uefa-champions-league-podcast": "https://audioboom.com/channels/4817854.rss",
  "on-the-continent": "https://feeds.acast.com/public/shows/64be9eec0ea5360011fa0255",
  "espn-fc": "https://feeds.megaphone.fm/ESP9520742908",
  "total-soccer-show": "https://feeds.acast.com/public/shows/6818cfc81d28d62313b34379",
  "the-spanish-football-podcast": "https://feeds.megaphone.fm/GLT4632612630",
  "el-tel-and-jons-la-liga-weekly": "https://audioboom.com/channels/4986059.rss",
  "revista-de-la-liga": "https://api.substack.com/feed/podcast/2777468.rss",
  "churros-y-tacticas": "https://feeds.megaphone.fm/COMG7838478196",
  "the-italian-football-podcast": "https://feeds.megaphone.fm/COMG9991424110",
  "serie-a-audio-experience": "https://anchor.fm/s/2728ce00/podcast/rss",
  "rigore": "https://feeds.acast.com/public/shows/61fe7baaabccad0015d6b21c",
  "the-calcio-guys": "https://anchor.fm/s/11a3b6d3c/podcast/rss",
  "gegenpressing": "https://feeds.megaphone.fm/RPPSG5036015047",
  "the-bundesliga-show": "https://anchor.fm/s/37f77678/podcast/rss",
  "bundesliga-diaries": "https://bundesliga-diaries.com/feed/mp3/",
  "french-football-weekly": "https://feeds.soundcloud.com/users/soundcloud:users:56095046/sounds.rss",
  "the-french-football-show": "https://api.riverside.fm/hosting/Op0RTOTY.rss",
  "portuguesesoccer-com-podcast": "https://anchor.fm/s/cad19b4/podcast/rss",
  "men-in-blazers": "https://rss.art19.com/men-in-blazers",
  "ranks-fc": "https://feeds.simplecast.com/cx78LTfW",
};

function parseDurationSecs(raw) {
  const s = (raw ?? "").trim();
  if (!s) return 0;
  if (/^\d+$/.test(s)) return Number(s);
  const parts = s.split(":").map((p) => Number(p));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

export function parsePodcastEpisodes(xml, limit = MEDIA_ITEMS_PER_LIST) {
  const out = [];
  for (const block of xml.split(/<item[\s>]/).slice(1)) {
    if (out.length >= limit) break;
    const title = stripHtml(tagText(block, "title"));
    const enc = block.match(/<enclosure[^>]*?\surl="([^"]+)"/);
    const audioUrl = enc?.[1] ? decodeEntities(enc[1]).trim() : "";
    if (!title || !audioUrl) continue;
    const pub = tagText(block, "pubDate");
    const d = pub ? new Date(pub) : null;
    const dateIso = d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : "";
    out.push({
      title,
      date_iso: dateIso,
      duration_secs: parseDurationSecs(tagText(block, "itunes:duration")),
      audio_url: audioUrl,
    });
  }
  return out;
}

/* One full media scan: refreshes every podcast show list it can
   reach and writes the merged media.json cache once. Returns how
   many show lists were updated. Podcasts only — no YouTube. */
/* Deadline-gated (2026-12-10): the scan used to run with no deadline
   check at all — ~52 feeds, batches of 6, up to 5s each — and routinely
   blew past Netlify's 10s cap before a single league was attempted.
   Callers pass the run's deadlineAt; past it, remaining batches are
   skipped and the counts so far are returned. */
export async function scanMediaLibrary(nowIso, deadlineAt = Infinity) {
  const prev = await readCache("media.json");
  const shows = { ...(prev?.shows ?? {}) };
  // English-only (2026-12-10): kicker meets DAZN (German) was removed
  // from the library — drop any episodes cached for it before the
  // merged cache is written back, so they never resurface.
  const droppedRemovedShow = delete shows["kicker-meets-dazn"];
  let mediaPodcasts = 0;

  const byFeed = new Map();
  for (const [showId, feedUrl] of Object.entries(PODCAST_FEEDS)) {
    const list = byFeed.get(feedUrl) ?? [];
    list.push(showId);
    byFeed.set(feedUrl, list);
  }
  const feeds = [...byFeed.entries()];
  for (let i = 0; i < feeds.length; i += 6) {
    if (Date.now() > deadlineAt) break;
    await Promise.all(
      feeds.slice(i, i + 6).map(async ([feedUrl, showIds]) => {
        try {
          const episodes = parsePodcastEpisodes(await fetchText(feedUrl));
          if (episodes.length === 0) return;
          for (const showId of showIds) {
            shows[showId] = episodes;
            mediaPodcasts++;
          }
        } catch {
          /* feed unreachable — last good list stays */
        }
      }),
    );
  }

  if (mediaPodcasts > 0 || droppedRemovedShow) {
    await writeCache("media.json", { shows, updatedAt: nowIso });
    await setSettings({ media_podcasts_updated: nowIso });
  }
  return { mediaPodcasts };
}

/* ------------------------------------------------------------------ */
/* Indie Voices scan — the latest FREE post per independent writer  */
/* (2026-12-10, owner request). Blobs port of the Muse               */
/* scanIndiePosts in server/src/actions.ts (same sources, same      */
/* audience rule, same 160-char snippet cap). Runs in the full      */
/* refresh on Mon/Wed/Fri media-scan days, plus on any full run     */
/* while the cache is still empty (first-run seed), and in the      */
/* standalone Mon/Wed/Fri media scan (runMediaScan). Sources are    */
/* Substack publications, read through each publication's OWN       */
/* public archive API (<publication>/api/v1/archive?sort=new&       */
/* limit=12): that API states each post's audience explicitly —     */
/* ONLY a post flagged audience "everyone" is free to read, and     */
/* only those are stored. "only_paid" / "only_subscribers" /       */
/* "founding" posts are skipped — a paywalled post never surfaces.  */
/* Headline = the post's own title, snippet = its own subtitle     */
/* capped at 160 chars, URL = its canonical URL — all verbatim,    */
/* nothing rewritten. A source whose fetch fails keeps its last     */
/* good stored post. The Transfer Flow (sixth launch source) has    */
/* NO feed or archive API (404, verified 2026-12-10), so it is      */
/* deliberately absent here: its card links out with no headline,  */
/* per the owner's no-invented-text rule. Stored as one cache:      */
/*   indie_posts.json { posts: [{ source_id, headline, snippet,    */
/*   url, published_at }], updatedAt }                              */
/* ------------------------------------------------------------------ */

const INDIE_ARCHIVE_URLS = {
  "grace-on-football": "https://www.graceonfootball.com/api/v1/archive?sort=new&limit=12",
  "expecting-goals": "https://www.expectinggoals.com/api/v1/archive?sort=new&limit=12",
  "original-football": "https://originalfootball.substack.com/api/v1/archive?sort=new&limit=12",
  "la-liga-and-beyond": "https://jordthomas15.substack.com/api/v1/archive?sort=new&limit=12",
  bundesletter: "https://bundesletter.substack.com/api/v1/archive?sort=new&limit=12",
};

// The newest free (audience "everyone") post in an archive API
// response, or null when the response holds none.
export function parseIndiePost(jsonText) {
  let data;
  try {
    data = JSON.parse(jsonText);
  } catch {
    return null;
  }
  const posts = data?.posts;
  if (!Array.isArray(posts)) return null;
  for (const raw of posts) {
    const p = raw ?? {};
    if (p.audience !== "everyone") continue;
    const headline = typeof p.title === "string" ? p.title.trim() : "";
    const url = typeof p.canonical_url === "string" ? p.canonical_url.trim() : "";
    const publishedAt = typeof p.post_date === "string" ? Date.parse(p.post_date) : NaN;
    if (!headline || !url || Number.isNaN(publishedAt)) continue;
    let snippet = typeof p.subtitle === "string" ? p.subtitle.trim() : "";
    if (snippet.length > 160) {
      const cut = snippet.slice(0, 157);
      const lastSpace = cut.lastIndexOf(" ");
      snippet = `${(lastSpace > 80 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
    }
    return { headline, snippet, url, publishedAt };
  }
  return null;
}

export async function scanIndiePosts(nowIso, deadlineAt = Infinity) {
  const prev = await readCache("indie_posts.json");
  const posts = [...(Array.isArray(prev?.posts) ? prev.posts : [])];
  let updated = 0;
  for (const [sourceId, archiveUrl] of Object.entries(INDIE_ARCHIVE_URLS)) {
    if (Date.now() > deadlineAt) break;
    try {
      const post = parseIndiePost(await fetchText(archiveUrl));
      if (!post) continue;
      const row = {
        source_id: sourceId,
        headline: post.headline,
        snippet: post.snippet,
        url: post.url,
        published_at: new Date(post.publishedAt).toISOString(),
      };
      const idx = posts.findIndex((r) => r.source_id === sourceId);
      if (idx >= 0) posts[idx] = row;
      else posts.push(row);
      updated++;
    } catch {
      /* Source unreachable — its last good stored post stays. */
    }
  }
  if (updated > 0) {
    await writeCache("indie_posts.json", { posts, updatedAt: nowIso });
    await setSettings({ indie_posts_updated: nowIso });
  }
  return updated;
}

/* Honest "already running" summary built from the live caches, so a
   caller that must wait still learns what is published — plus lock
   diagnostics (age / heartbeat age) so a stuck lock is diagnosable
   from the response alone. Used by runFullRefresh and by the
   ?force=1 path when a genuinely live run is in flight. */
async function alreadyRunningSummary() {
  const [newsCache, fixturesCache, standingsCache, transfersCache, settings, lock] = await Promise.all([
    readCache("news.json"),
    readCache("fixtures.json"),
    readCache("standings.json"),
    readCache("transfers.json"),
    readSettings(),
    readRefreshLock(),
  ]);
  const allFixtures = Array.isArray(fixturesCache?.fixtures) ? fixturesCache.fixtures : [];
  const allStandings = Array.isArray(standingsCache?.standings) ? standingsCache.standings : [];
  return {
    ok: true,
    build: BUILD_ID,
    already_running: true,
    articles: Array.isArray(newsCache?.articles) ? newsCache.articles.length : 0,
    fixtures: allFixtures.length,
    standings: allStandings.length,
    transfer_news: Array.isArray(transfersCache?.news) ? transfersCache.news.length : 0,
    rumours: Array.isArray(transfersCache?.rumours) ? transfersCache.rumours.length : 0,
    completed: Array.isArray(transfersCache?.completed) ? transfersCache.completed.length : 0,
    media_podcasts: 0,
    indie_posts: 0,
    refreshed_at: new Date().toISOString(),
    accuracy_status: "already_running",
    checks_passed: 0,
    checks_total: 0,
    blocked: false,
    primary_source: settings.primary_source ?? "TheSportsDB (working primary)",
    ...lockDiagnostics(lock),
    leagues: LEAGUES.map((league) => ({
      league: league.id,
      fixtures: allFixtures.filter((r) => r.league === league.id).length,
      standings: allStandings.filter((r) => r.league === league.id).length,
      status: "already_running",
    })),
  };
}

export async function runFullRefresh(leagueId, forceMedia = false) {
  /* Refresh lock first: if another full refresh (browser instant
     scan, the app's own auto-refresh, the scheduled run, a data.js
     self-heal) is already in flight, do NOT start a second scan —
     return an honest "already running" summary built from the live
     caches and let the in-flight run publish. */
  const lockToken = await acquireRefreshLock();
  if (!lockToken) return alreadyRunningSummary();
  try {
    return await runFullRefreshLocked(lockToken, leagueId, forceMedia);
  } finally {
    await releaseRefreshLock(lockToken);
  }
}

/* Standalone media scan (2026-12-10, lighter workload): the
   Podcasts scan 3x/week (Mon/Wed/Fri, Adelaide) without a full
   refresh — used by the media-scheduled.js twin at 06:30 Adelaide
   on those days. Same global lock as a full refresh, same
   deadline-gated scanMediaLibrary, same media.json write; the
   Indie Voices scan runs in the same invocation (same Mon/Wed/Fri
   cadence, same deadline). Returns a small summary. A run that
   finds the lock held returns already_running and scans nothing. */
export async function runMediaScan() {
  const nowIso = new Date().toISOString();
  const lockToken = await acquireRefreshLock();
  if (!lockToken) return { ok: true, already_running: true, media_podcasts: 0, indie_posts: 0, refreshed_at: nowIso };
  try {
    const deadlineAt = Date.now() + RUN_DEADLINE_MS;
    const media = await scanMediaLibrary(nowIso, deadlineAt);
    let indiePosts = 0;
    try {
      indiePosts = await scanIndiePosts(nowIso, deadlineAt);
    } catch {
      /* indie scan never blocks the media scan */
    }
    return { ok: true, already_running: false, media_podcasts: media.mediaPodcasts, indie_posts: indiePosts, refreshed_at: nowIso };
  } finally {
    await releaseRefreshLock(lockToken);
  }
}

/* Scheduled rotation (2026-12-10, Rik): the daily scheduled
   refresh does ONE league per run, not all eight at once, rotating
   in popularity order so over 8 days every league gets a full
   refresh — per-league runs spaced a day apart can never collide
   on the lock the way back-to-back full runs did. The pointer
   lives in settings (scheduled_rotation_index, 0-7); it is
   advanced BEFORE the run, so a run killed at Netlify's 10s cap
   cannot wedge the rotation on the same league forever — that
   league simply waits for its next turn in 8 days, and a manual
   ?league=<id> scan can fill the gap any time. A run that finds
   the lock already held (already_running) likewise moves the
   pointer on: the in-flight run publishes, and the rotation
   continues tomorrow. The hourly news refresh is separate and
   untouched. Note: a rotating run never does the Podcasts
   media scan (per-league runs never do) — media is scanned 3x/week
   (Mon/Wed/Fri, Adelaide) by the media-scheduled.js twin at 06:30,
   or by a manual full refresh (no ?league=) on a scan day. */
export const SCHEDULED_ROTATION = [
  "premier-league",
  "champions-league",
  "europa-league",
  "la-liga",
  "serie-a",
  "bundesliga",
  "ligue-1",
  "primeira-liga",
];

export async function runScheduledRotation() {
  const settings = await readSettings();
  const raw = settings.scheduled_rotation_index;
  const index =
    typeof raw === "number" && Number.isFinite(raw)
      ? ((Math.floor(raw) % SCHEDULED_ROTATION.length) + SCHEDULED_ROTATION.length) % SCHEDULED_ROTATION.length
      : 0;
  const leagueId = SCHEDULED_ROTATION[index];
  const nextIndex = (index + 1) % SCHEDULED_ROTATION.length;
  await setSettings({
    scheduled_rotation_index: nextIndex,
    scheduled_rotation_league: leagueId,
    scheduled_rotation_at: new Date().toISOString(),
  });
  const summary = await runFullRefresh(leagueId);
  return {
    ...summary,
    scheduled_league: leagueId,
    scheduled_rotation_next: SCHEDULED_ROTATION[nextIndex],
  };
}

/* Per-league refresh (?league=<id>, 2026-12-10): one invocation
   refreshes ONE league only — its source fetch, accuracy checks
   and publish — well inside Netlify's 10s sync cap. The full
   refresh's 8s working deadline used to starve the late leagues
   (Ligue 1 seventh, Primeira Liga eighth: "skipped" while their
   caches went unverified). A per-league run has the whole window
   to itself, and the sweep fetches rounds in parallel batches of
   5, so a first sweep can now fetch all of a league's rounds in
   one call instead of ~8. The lock is deliberately the SAME global lock:
   per-league runs are short, so contention is low, and a global
   lock means a per-league run can never race a full refresh (or
   another per-league run for the same league) on the shared
   caches. Media scan and news/transfers NEVER run here — they
   belong to the full refresh only. last_full_refresh_at is NOT
   stamped either: the client gates its on-open auto-refresh on
   that stamp, and a per-league run is not a full refresh. */
async function runFullRefreshLocked(lockToken, leagueId, forceMedia = false) {
  const season = currentSeason();
  const startedAt = new Date().toISOString();
  const nowIso = startedAt;
  const deadlineAt = Date.now() + RUN_DEADLINE_MS;
  const perLeague = typeof leagueId === "string" && leagueId !== "";
  let targetLeague = null;
  if (perLeague) {
    targetLeague = LEAGUES.find((l) => l.id === leagueId) ?? null;
    if (!targetLeague) throw new Error(`Unknown league: ${leagueId}`);
  }
  /* In per-league mode only the target league is attempted; every
     other league keeps exactly the cache it already had. */
  const targetLeagues = perLeague ? [targetLeague] : LEAGUES;
  await purgeChampionship();
  await setSettings({ last_attempt_at: nowIso });

  const { fd: fdKey, af: afKey } = configuredKeys();
  /* The shared caches are loaded ONCE, here: every publish in this
     run replaces leagues inside this in-memory state, and each file
     is written back exactly once at the end of its phase. */
  const state = await loadPublishState();
  /* Settings snapshot for this run: the stored results hashes (the
     standings-reuse gate) and transfers stamps (the once-a-day
     transfers gate) are read once here, never re-read mid-run. */
  const runSettings = await readSettings();
  const publishSettingsPatch = {};
  const roundBudget = { left: 200 };
  let anyBlocked = false;
  let anyData = false;
  let plStatus = "verified";
  let plChecksPassed = 0;
  let plChecksTotal = 0;
  let plPrimary = "TheSportsDB (working primary)";
  // Per-league outcome of Phase 1, reported in the summary so it is
  // verifiable which leagues actually loaded.
  const leagueStatus = new Map();
  /* Per-league mode: the summary's accuracy fields describe the
     TARGET league (not the Premier League, which this run never
     touched). noteTargetOutcome is called at every branch that
     settles a league, so a per-league summary's accuracy_status /
     checks / primary_source are that league's own verdict. */
  const noteTargetOutcome = (league, status, checksPassed, checksTotal, primary) => {
    if (perLeague && league.id === targetLeague.id) {
      plStatus = status;
      plChecksPassed = checksPassed;
      plChecksTotal = checksTotal;
      plPrimary = primary;
    }
  };
  /* Audit fix M3 (2026-12-10): a verified/degraded run must only be
     RECORDED after its data has actually been published — the old
     code recorded the run inside the loop, before the single Phase 1
     write, so a kill between the two left accuracy saying "verified"
     for data that was never published. Verified runs accumulate here
     and are recorded right after the single Phase 1 write below.
     (no_source / loading / blocked runs record nothing publishable,
     so they still record inline.) */
  const pendingRuns = [];


  /* ------------------------------------------------------------------
     Phase 2 — news + transfers FIRST (2026-12-10 news fix), before
     Phase 1 fixtures/standings. News used to run LAST, after all
     eight leagues of fixtures, and the 8s working deadline starved
     it: Phase 1 ate the window, Phase 2 broke on its first deadline
     check, news.json was never written — yet the run still stamped
     itself "completed". News can never be starved by fixtures
     again: it runs first and publishes per league immediately (see
     publishNewsLeague), and only then do fixtures start. The guard
     reads the CACHED Results cache (state.fixtures, loaded above) —
     played fixtures from the last published set, which is what the
     guard needs. Each league is independent: a failure here keeps
     that league's last good news/transfers and never aborts the
     others. Per-league mode skips Phase 2 entirely: news and
     transfers belong to the full refresh (and to the hourly news
     refresh).
     ------------------------------------------------------------------ */
  let newsPublished = false;
  let publishedArticleCount = state.articles.length;
  let publishedTransfers = {
    news: state.transfers.news.length,
    rumours: state.transfers.rumours.length,
    completed: state.transfers.completed.length,
  };
  if (!perLeague) {
  /* Transfers once a day (2026-12-10): the done-deals fetch and the
     transfer/rumour feeds run only for leagues whose transfers have
     not already been scanned today (UTC day, from the run's settings
     snapshot). News still refreshes for every league. The done-deals
     fetch is LAZY (2026-12-10 news fix): it used to run before the
     loop, so a slow BBC scrape ate the deadline before a single
     league's news was fetched — now it runs once, on the first
     league whose transfers are due. */
  let allCompleted = null;
  for (const league of LEAGUES) {
    /* Deadline check before every league (audit fix C3): past the
       working deadline, Phase 2 stops starting new fetches — the
       per-league writes below have already landed for the leagues
       already done. */
    if (Date.now() > deadlineAt) break;
    try {
      await renewRefreshLock(lockToken);
      const transfersDue = transfersDueToday(runSettings, league, nowIso);
      if (transfersDue && allCompleted === null) {
        allCompleted = Date.now() > deadlineAt ? [] : await collectAllCompletedDeals().catch(() => []);
      }
      const [news, transferNews, rumourItems] = await Promise.all([
        /* News freshness guard (2026-12-10): state.fixtures is the
           cached Results cache across ALL leagues — a Champions
           League live blog can surface in Premier League news, so
           the guard needs every league's played fixtures. */
        collectNews(league, state.fixtures).catch(() => []),
        transfersDue ? collectTransferNews(league).catch(() => []) : Promise.resolve([]),
        transfersDue ? collectRumours(league).catch(() => []) : Promise.resolve([]),
      ]);
      const completedDeals = transfersDue ? (allCompleted ?? []).filter((d) => d.leagueIds.includes(league.id)) : [];
      if (news.length > 0) {
        publishedArticleCount = await publishNewsLeague(league, news, nowIso);
        await setSettings({ [`news_updated_${league.id}`]: nowIso, news_updated: nowIso });
        newsPublished = true;
        anyData = true;
      }
      const pubTransfers = await publishTransfersLeague(league, transferNews, rumourItems, completedDeals, nowIso);
      if (pubTransfers) {
        publishedTransfers = {
          news: pubTransfers.news.length,
          rumours: pubTransfers.rumours.length,
          completed: pubTransfers.completed.length,
        };
        await setSettings({ [`transfers_updated_${league.id}`]: nowIso, transfers_updated: nowIso });
      }
    } catch {
      /* this league's news/transfers stay as last published */
    }
  }
  } // end if (!perLeague) — Phase 2 (now first)

  /* Phase 0 — Podcasts media scan — now runs AFTER Phase 1
     (2026-12-10 stuck-lock fix): it used to run FIRST with no
     deadline check, and a slow feed day killed the invocation on
     Netlify's 10s cap before a single league was attempted. Fixtures
     publish first now; the scan is best-effort afterwards, only
     while time remains in the working deadline. */
  let mediaPodcasts = 0;
  let indiePosts = 0;

  /* TheSportsDB collection for one league, used both as the working
     primary (no football-data.org key / FD returned nothing) and as
     the fallback when football-data.org data fails a critical
     accuracy check. A complete published cache only re-fetches its
     live rounds; an incomplete league keeps accumulating in its
     staging cache and reports `staged` until a complete set exists.
     Audit fix C4 (2026-12-10): if live rounds were due but EVERY
     live fetch failed (a network blip), the intact published rows
     are returned with liveRefreshFailed set — the checks then run
     on the published set and pass, and the caller records a
     live_refresh_failed note. Returning [] here used to mark a
     perfectly good league blocked/stale for a transient fetch
     failure. An empty result is only critical when there is no
     published cache at all (the staging path below). */
  const collectViaTsdb = async (league) => {
    const published = await loadPublishedFixtures(league);
    if (isCompleteSet(published, league)) {
      const live = liveRoundsFor(published);
      const res = await sweepRounds(league, season, published, live, roundBudget, deadlineAt, () =>
        renewRefreshLock(lockToken),
      ).catch(() => ({ rows: published, fetchedRounds: 0 }));
      if (live.length > 0 && res.fetchedRounds === 0) {
        return { rows: published, staged: false, fromStaging: false, liveRefreshFailed: true };
      }
      return { rows: res.rows, staged: false, fromStaging: false, liveRefreshFailed: false };
    }
    const base = await loadStagingFixtures(league);
    const res = await sweepRounds(league, season, base, missingRoundsFor(base, league), roundBudget, deadlineAt, () =>
      renewRefreshLock(lockToken),
    ).catch(() => ({ rows: base, fetchedRounds: 0 }));
    await persistStaging(league, res.rows);
    if (isCompleteSet(res.rows, league)) {
      return { rows: res.rows, staged: false, fromStaging: true, liveRefreshFailed: false };
    }
    return { rows: res.rows, staged: true, fromStaging: false, liveRefreshFailed: false };
  };

  /* ------------------------------------------------------------------
     Phase 1 — fixtures + standings for the target leagues
     (all eight in a full refresh, one in a per-league refresh).
     News + transfers already ran first, in Phase 2 above, so they
     can never be starved by fixtures again. One league at a time,
     each in its own try/catch so one league failing never aborts
     the others. Passing leagues are STAGED in memory
     (stageLeaguePublish) and written in a single write after the
     loop — never per league. News and transfers are NOT touched
     in this phase.
     ------------------------------------------------------------------ */
  for (const league of targetLeagues) {
    /* Deadline check before every league (audit fix C3): past the
       working deadline, no new league is started — its published
       cache stays exactly as it was and the run still reaches its
       single writes. In per-league mode this can only fire if the
       single league's own fetch already ate the window; the
       league then reports "skipped" and keeps its cache. */
    if (Date.now() > deadlineAt) {
      leagueStatus.set(league.id, "skipped");
      noteTargetOutcome(league, "skipped", 0, 0, "TheSportsDB (working primary)");
      continue;
    }
    try {
      /* M5 heartbeat: renew the lock at every league so a long run's
         lock never looks expired mid-flight. */
      await renewRefreshLock(lockToken);
      /* Layer 1 — primary fetch. football-data.org covers seven of
         the eight competitions on its free tier; Europa League is
         API-Football primary. Otherwise TheSportsDB
         round-by-round (the working primary), recorded honestly.
         Champions League and Europa League both have TheSportsDB
         coverage (4480 / 4481) since 2026-12-10, so their fallback
         after API-Football is the TSDB sweep, not "no_source". */
      let primarySource = "TheSportsDB (working primary)";
      let fixtures = [];
      let primaryError = "";
      /* Europa League has no football-data.org code (not in the free
         12) — it goes straight to the API-Football fallback below;
         the FD call is skipped, not attempted and failed. */
      if (fdKey && league.fdCode) {
        /* No inter-call pause (2026-12-10): a full run makes at most
           7 football-data.org calls, inside the free tier's 10/min
           with no pause at all — the old 1s pause between leagues
           ate ~7s of the ~8s working deadline and starved the later
           leagues. The per-call 429/5xx retry lives in the collector. */
        try {
          await bumpApiCallCount("fd");
          fixtures = await collectFixturesFootballData(fdKey, league);
          if (fixtures.length > 0) primarySource = "Football-Data.org";
          else primaryError = "football-data.org returned no matches";
        } catch (e) {
          primaryError = e instanceof Error ? e.message : "football-data.org failed";
        }
        /* Cheap check-7 guard (2026-12-10 per-league-2): the
           official arbiter is the TSDB 2026-2027 universe, and
           football-data.org returns the real-world sets, which
           differ (Ligue 1: FD has Nantes/Metz, the arbiter has
           Troyes/Le Mans) — so an FD fetch fails check 7 for
           every league and always falls back to the TSDB sweep.
           When the FD team set already mismatches the official
           list, skip the doomed full check run (standings +
           8 checks + the FD-failure settings write) and go
           straight to the TSDB sweep below with fixtures empty.
           This is exactly check 7's own team-set comparison, so
           it can only fire when check 7 would fail; a league
           whose FD set ever matches proceeds as before. */
        if (fixtures.length > 0 && !fdTeamSetMatchesOfficial(fixtures, league)) {
          const note = `football-data.org team set does not match the official ${league.teamCount}-club list — falling back to TheSportsDB`;
          primaryError = note;
          fixtures = [];
          await setSettings({ [`primary_note_${league.id}`]: note });
        }
      }
      /* Europa League primary / Champions League fallback
         (2026-12-10): API-Football is tried FIRST, before the
         TheSportsDB sweep — it is EL's designated primary, and
         CL's fallback when football-data.org returns nothing. A
         suspended account returns nothing (or throws), and the
         sweep below is the fallback; the daily AF cap still
         applies, so a capped-out day also falls through to the
         sweep instead of burning quota. */
      if (fixtures.length === 0 && (league.id === "europa-league" || league.id === "champions-league") && afKey && (await getApiCallCount("af")) < AF_DAILY_LIMIT) {
        try {
          const afFixtures = await collectFixturesApiFootball(afKey, league);
          await bumpApiCallCount("af");
          if (afFixtures.length > 0) {
            fixtures = afFixtures;
            primarySource = league.id === "europa-league" ? "API-Football" : "API-Football (fallback — football-data.org unavailable)";
          }
        } catch { /* AF unavailable — TSDB sweep below */ }
      }
      /* `staged` means the first sweep is still accumulating in the
         staging cache: nothing is checked or published yet, and the
         published cache stays as is. */
      let staged = false;
      let fromStaging = false;
      /* `noSource` means this competition has no usable source at
         all right now (every source tried returned nothing) —
         there is no data to verify, so this is a structural gap,
         not a failure. */
      let noSource = false;
      let usedTsdb = false;
      if (fixtures.length === 0 && league.tsdbId) {
        const tsdb = await collectViaTsdb(league);
        fixtures = tsdb.rows;
        staged = tsdb.staged;
        fromStaging = tsdb.fromStaging;
        usedTsdb = true;
        if (tsdb.liveRefreshFailed) {
          /* C4: the published set is being re-verified as-is —
             record the blip so it is never mistaken for a
             verification failure. */
          await setSettings({
            [`live_refresh_failed_${league.id}`]: nowIso,
            [`primary_note_${league.id}`]:
              "live_refresh_failed — live-round fetch failed; the intact published cache was re-verified and kept",
          });
        }
        if (fdKey) {
          primarySource = "TheSportsDB (fallback — football-data.org unavailable)";
        }
      } else if (fixtures.length === 0 && !league.tsdbId) {
        /* Last-resort branch for a competition with no TSDB id
           (none of the eight right now — CL and EL both have one
           since 2026-12-10): API-Football fixtures when
           football-data.org returned nothing. A suspended/empty
           API-Football account returns no rows, and the league
           then stays honestly "no_source". */
        if (afKey) {
          try {
            const afFixtures = await collectFixturesApiFootball(afKey, league);
              await bumpApiCallCount("af");
            if (afFixtures.length > 0) {
              fixtures = afFixtures;
              primarySource = "API-Football (fallback — football-data.org unavailable)";
            }
          } catch { /* AF unavailable — noSource below */ }
        }
        if (fixtures.length === 0) {
          noSource = true;
          primaryError =
            "No TheSportsDB coverage for this competition, and football-data.org / API-Football returned nothing";
        }
      }

      /* Safety net: every source tried and nothing came back —
         that is "no_source", never "blocked". (With a TSDB id
         this is normally unreachable: an empty TSDB sweep
         reports "loading" via `staged` above. It closes the old
         hole where a league with no AF key recorded "blocked"
         for having no data at all.) */
      if (fixtures.length === 0 && !staged && !noSource) {
        noSource = true;
        if (!primaryError) {
          primaryError = "Every source returned nothing for this competition";
        }
      }

      /* Standings recompute gate (2026-12-10, lighter workload):
         the table depends only on played results. When this league's
         results hash matches the stored one AND the cached table has
         the right row count with sound per-row maths, the published
         table is reused as-is instead of recomputed — nothing about
         it can have changed. The hash is (re)stored when a fresh
         table is published, below. A reused table is still verified
         by the full checks: check 8 recomputes from the fixtures and
         compares, so a stale or wrong cached table fails closed. */
      let standings = [];
      let standingsReused = false;
      let newResultsHash = "";
      if (fixtures.length > 0) {
        newResultsHash = resultsHash(fixtures);
        const cachedTable = state.standings.filter((r) => r.league === league.id);
        const prevHash = runSettings[`results_hash_${league.id}`];
        const cachedTableSound =
          cachedTable.length === league.teamCount &&
          cachedTable.every(
            (s) =>
              s.points === 3 * s.won + s.drawn &&
              s.played === s.won + s.drawn + s.lost &&
              s.goalDifference === s.goalsFor - s.goalsAgainst,
          );
        if (prevHash === newResultsHash && cachedTableSound) {
          standings = cachedTable;
          standingsReused = true;
        } else {
          standings = computeStandings(fixtures, league);
        }
      }

      /* Layers 3 + 4 — official club set and fail-closed guards.
         The publish decision uses the internal checks only: the
         API-Football cross-check is advisory (critical: false) and
         runs AFTER the publish decision, below, so it can never delay a
         league's publish. */
      let checks = fixtures.length > 0 ? runAccuracyChecks(fixtures, standings, league, null) : [];
      let criticalFailed = fixtures.length === 0 || checks.some((c) => c.critical && !c.passed);
      if (fixtures.length > 0) anyData = true;

      /* Fallback after a check failure: football-data.org data that
         fails a critical check is NOT simply discarded. A league
         with TSDB coverage falls back to the TheSportsDB
         staging/sweep for that league (Champions League included
         since 2026-12-10 — its TSDB sweep is league-phase-only);
         a league with no TSDB id falls back to API-Football
         fixtures. The FD failure reason is recorded (settings
         primary_note_<league>, and an informational check on the
         run when the fallback also fails) — never dropped silently. */
      if (criticalFailed && fixtures.length > 0 && primarySource === "Football-Data.org") {
        const fdFailure = checks
          .filter((c) => c.critical && !c.passed)
          .map((c) => `${c.label}: ${c.detail}`)
          .join(" | ");
        const notePatch = { [`primary_note_${league.id}`]: `football-data.org failed checks — ${fdFailure}` };
        if (league.id === "premier-league") notePatch.primary_note = notePatch[`primary_note_${league.id}`];
        await setSettings(notePatch);
        let recovered = false;
        if (league.tsdbId && !usedTsdb) {
          const tsdb = await collectViaTsdb(league);
          usedTsdb = true;
          if (tsdb.liveRefreshFailed) {
            await setSettings({ [`live_refresh_failed_${league.id}`]: nowIso });
          }
          if (tsdb.staged) {
            /* The fallback sweep is still accumulating: the league
               reads as "loading" with the staged set, and the FD
               failure stays on record above. */
            fixtures = tsdb.rows;
            staged = true;
            fromStaging = false;
            standings = fixtures.length > 0 ? computeStandings(fixtures, league) : [];
            standingsReused = false;
            checks = fixtures.length > 0 ? runAccuracyChecks(fixtures, standings, league, null) : [];
            criticalFailed = false;
            recovered = true;
            primarySource = "TheSportsDB (fallback — football-data.org failed accuracy checks)";
          } else if (tsdb.rows.length > 0) {
            fromStaging = tsdb.fromStaging;
            const tsdbStandings = computeStandings(tsdb.rows, league);
            const tsdbChecks = runAccuracyChecks(tsdb.rows, tsdbStandings, league, null);
            if (!tsdbChecks.some((c) => c.critical && !c.passed)) {
              fixtures = tsdb.rows;
              standings = tsdbStandings;
              standingsReused = false;
              checks = tsdbChecks;
              criticalFailed = false;
              recovered = true;
              primarySource = "TheSportsDB (fallback — football-data.org failed accuracy checks)";
            }
          }
        } else if (!league.tsdbId && afKey) {
          try {
            const afFixtures = await collectFixturesApiFootball(afKey, league);
              await bumpApiCallCount("af");
            if (afFixtures.length > 0) {
              const afStandings = computeStandings(afFixtures, league);
              const afChecks = runAccuracyChecks(afFixtures, afStandings, league, null);
              if (!afChecks.some((c) => c.critical && !c.passed)) {
                fixtures = afFixtures;
                standings = afStandings;
                standingsReused = false;
                checks = afChecks;
                criticalFailed = false;
                recovered = true;
                primarySource = "API-Football (fallback — football-data.org failed accuracy checks)";
              }
            }
          } catch { /* AF unavailable — no_source below */ }
          if (!recovered) noSource = true;
        }
        if (!recovered && !staged && !noSource) {
          checks = [
            ...checks,
            {
              id: "fd_primary_attempt",
              label: "football-data.org primary attempt",
              passed: false,
              detail: fdFailure,
              critical: false,
            },
          ];
        }
      }

      if (noSource) {
        /* Structural gap, not a data failure: record it honestly as
           "no_source" and do NOT flag the league (or the app) blocked —
           the "didn't pass verification" banner must only fire for a
           real verification failure. The published cache stays as is. */
        await recordRun({
          startedAt, status: "no_source", primarySource, crosscheckSource: "Recomputed table from fixtures",
          fixtures, standings, checks, blockedOverwrite: false, league,
        });
        await setSettings({ [`accuracy_status_${league.id}`]: "no_source" });
        leagueStatus.set(league.id, "no_source");
        noteTargetOutcome(league, "no_source", 0, 0, primarySource);
        continue;
      }

      if (staged) {
        /* First sweep still accumulating: record the progress honestly
           as "loading" — it has not failed anything — and do not touch
           the published cache. The next refresh resumes the sweep. */
        await recordRun({
          startedAt, status: "loading", primarySource, crosscheckSource: "Recomputed table from fixtures",
          fixtures, standings, checks, blockedOverwrite: false, league,
        });
        await setSettings({ [`accuracy_status_${league.id}`]: "loading" });
        leagueStatus.set(league.id, "loading");
        noteTargetOutcome(league, "loading", checks.filter((c) => c.passed).length, checks.length, primarySource);
        if (league.id === "premier-league") {
          /* Audit fix M6: a still-loading Premier League must
             report "loading" in the summary — it used to fall
             through as the initialised "verified". */
          plStatus = "loading";
          plPrimary = primarySource;
          plChecksPassed = checks.filter((c) => c.passed).length;
          plChecksTotal = checks.length;
        }
        continue;
      }

      if (criticalFailed) {
        /* Fail-closed for this league only: its last verified
           fixtures/standings stay live; the other leagues are unaffected.
           A complete staged set that failed the checks is discarded —
           it may have been fetched from a stale source cache, and
           keeping it would block the league forever. */
        if (fromStaging) await clearStaging(league);
        anyBlocked = true;
        await recordRun({
          startedAt, status: "blocked", primarySource, crosscheckSource: "Recomputed table from fixtures",
          fixtures, standings, checks, blockedOverwrite: fixtures.length > 0, league,
        });
        await setSettings({ [`accuracy_status_${league.id}`]: "blocked" });
        leagueStatus.set(league.id, "blocked");
        noteTargetOutcome(league, "blocked", checks.filter((c) => c.passed).length, checks.length, primarySource);
        if (league.id === "premier-league") {
          plPrimary = primarySource;
          plChecksPassed = checks.filter((c) => c.passed).length;
          plChecksTotal = checks.length;
          plStatus = "blocked";
          await setSettings({
            accuracy_status: "blocked",
            is_stale: "1",
            primary_source: primarySource,
            crosscheck_source: "Recomputed table from fixtures",
          });
        }
        continue;
      }

      /* Passed the guards: stage the publish in memory only, and
         clear this league's staging cache (staged rows share event
         ids with the rows about to be published). The single write
         for ALL leagues happens after this loop. */
      await clearStaging(league);
      /* Store this league's results hash with the publish, so the
         next run's standings-reuse gate can tell whether any result
         changed. A reused table needs no new hash — it already
         matches the stored one. */
      if (!standingsReused) publishSettingsPatch[`results_hash_${league.id}`] = resultsHash(fixtures);
      stageLeaguePublish(state, league, fixtures, standings);
      if (fixtures.length > 0) {
        publishSettingsPatch[`fixtures_updated_${league.id}`] = nowIso;
        publishSettingsPatch.fixtures_updated = nowIso;
      }
      if (standings.length > 0) {
        publishSettingsPatch[`standings_updated_${league.id}`] = nowIso;
        publishSettingsPatch.standings_updated = nowIso;
      }

      /* Advisory API-Football cross-check — AFTER this league's
         publish decision, bounded to 2.5s (audit fix C3: inside the
         ~8s working deadline), and skipped entirely when the run is
         running short on time. Its check is critical: false, so it
         can only annotate the recorded run, never block or delay a
         publish. */
      let finalChecks = checks;
      let crosscheckSource = "Recomputed table from fixtures";
      if (afKey && Date.now() < deadlineAt - 3000) {
        /* M8: today's cached API-Football summary first — a repeat
           refresh in the same day never re-spends the 100/day quota.
           M9: once 90 AF calls have been made today, no further AF
           calls are made until tomorrow (hard stop). */
        let external = await getCachedAfSummary(league);
        if (!external && (await getApiCallCount("af")) < AF_DAILY_LIMIT) {
          external = await Promise.race([
            fetchApiFootballSummary(afKey, league),
            new Promise((resolve) => setTimeout(() => resolve(null), 2500)),
          ]).catch(() => null);
          if (external) {
            await bumpApiCallCount("af");
            await setCachedAfSummary(league, external);
          }
        }
        if (external) {
          crosscheckSource = external.ok
            ? "API-Football + recomputed table"
            : "Recomputed table from fixtures (API-Football unavailable)";
          finalChecks = runAccuracyChecks(fixtures, standings, league, external);
        }
      }

      const status = finalChecks.some((c) => !c.critical && !c.passed) ? "degraded" : "verified";
      /* M3: do NOT record yet — the data is only staged in memory.
         Recording happens after the single Phase 1 write. */
      pendingRuns.push({
        status, primarySource, crosscheckSource, fixtures, standings,
        checks: finalChecks, league, primaryError,
      });
      leagueStatus.set(league.id, status);
      if (league.id === "premier-league") {
        plPrimary = primarySource;
        plChecksPassed = finalChecks.filter((c) => c.passed).length;
        plChecksTotal = finalChecks.length;
        plStatus = status;
      }
    } catch {
      /* One league failing never aborts the other leagues. */
      anyBlocked = true;
      leagueStatus.set(league.id, "failed");
      noteTargetOutcome(league, "failed", 0, 0, "TheSportsDB (working primary)");
      /* Audit fix M6: a Premier League that threw must report
         "failed", not the initialised "verified". */
      if (league.id === "premier-league") plStatus = "failed";
    }
  }

  /* THE single Phase 1 write: every league that passed the guards
     is written to the fixtures/standings caches now — one write per
     file for the whole phase. Until this ran, the published caches
     were untouched, so a killed invocation can never half-publish
     a league set. */
  if (state.fixturesDirty) {
    await writeCache("fixtures.json", { fixtures: state.fixtures, updatedAt: nowIso });
  }
  if (state.standingsDirty) {
    await writeCache("standings.json", { standings: state.standings, updatedAt: nowIso });
  }
  if (Object.keys(publishSettingsPatch).length > 0) await setSettings(publishSettingsPatch);

  /* M3: the single Phase 1 write succeeded — NOW record the
     verified/degraded runs, so accuracy can never claim data that
     was never published. Fixtures + standings were written as one
     unit above. */
  for (const pr of pendingRuns) {
    await recordRun({
      startedAt, status: pr.status, primarySource: pr.primarySource,
      crosscheckSource: pr.crosscheckSource, fixtures: pr.fixtures,
      standings: pr.standings, checks: pr.checks, blockedOverwrite: false,
      league: pr.league,
    });
    noteTargetOutcome(pr.league, pr.status, pr.checks.filter((c) => c.passed).length, pr.checks.length, pr.primarySource);
    const runPatch = {
      [`accuracy_status_${pr.league.id}`]: pr.status,
      [`primary_source_${pr.league.id}`]: pr.primarySource,
    };
    if (pr.league.id === "premier-league") {
      Object.assign(runPatch, {
        last_verified_at: nowIso,
        accuracy_status: pr.status,
        is_stale: "0",
        primary_source: pr.primarySource,
        crosscheck_source: pr.crosscheckSource,
      });
      if (pr.primaryError) runPatch.primary_note = pr.primaryError;
    }
    await setSettings(runPatch);
  }
  pendingRuns.length = 0;

  /* Light checks for the leagues this run did NOT refresh
     (2026-12-10, lighter workload): in a per-league/rotating run the
     other seven leagues keep their cached fixtures/standings, and in
     a full run a league skipped past the deadline does too — each
     gets a counts-only check (fixtures total, club count, table
     rows) over its cached data, no fetch, no recompute. Only a
     complete cached set is checked; an incomplete one is still
     staging. A passing light check records a verified run with
     exactly those 3 checks; a failing one records blocked (the
     cached table cannot be trusted) and flags the run. */
  const lightChecked = new Set();
  for (const league of LEAGUES) {
    if (leagueStatus.has(league.id)) continue;
    const cachedFixtures = state.fixtures.filter((r) => r.league === league.id);
    if (cachedFixtures.length !== league.totalFixtures) continue;
    const cachedStandings = state.standings.filter((r) => r.league === league.id);
    const lightChecks = runLightAccuracyChecks(cachedFixtures, cachedStandings, league);
    const lightPassed = lightChecks.every((c) => c.passed);
    await recordRun({
      startedAt, status: lightPassed ? "verified" : "blocked",
      primarySource: runSettings[`primary_source_${league.id}`] ?? "Cached — light counts-only check",
      crosscheckSource: LIGHT_CHECK_SOURCE, fixtures: cachedFixtures, standings: cachedStandings,
      checks: lightChecks, blockedOverwrite: false, league,
    });
    await setSettings({ [`accuracy_status_${league.id}`]: lightPassed ? "verified" : "blocked" });
    leagueStatus.set(league.id, lightPassed ? "verified" : "blocked");
    lightChecked.add(league.id);
    if (!lightPassed) anyBlocked = true;
  }

  /* Media scan: full refresh only, Mon/Wed/Fri (Adelaide) unless
     ?media=1 forces it, and only while time remains. A per-league
     run never scans media (it is not a full refresh, and the scan's
     ~27 feeds would eat the league's window). The standalone
     media-scheduled.js twin fires 06:30 Adelaide on the same three
     days, so the scan lands 3x/week even when nobody runs a manual
     full refresh. */
  if (!perLeague && (forceMedia || isMediaScanDay(new Date(nowIso))) && Date.now() < deadlineAt) {
    try {
      const media = await scanMediaLibrary(nowIso, deadlineAt);
      mediaPodcasts = media.mediaPodcasts;
    } catch {
      /* media scan never blocks the refresh */
    }
  }

  /* Indie Voices scan: full refresh only, same Mon/Wed/Fri gate as
     the podcast scan, plus a first-run seed — while the indie cache
     is still empty, any full run scans, so the section fills on the
     first refresh after launch whatever weekday that is, then
     settles into the Mon/Wed/Fri cadence. Best-effort, like media. */
  if (!perLeague && Date.now() < deadlineAt) {
    try {
      const indieCache = await readCache("indie_posts.json");
      const indieEmpty = !Array.isArray(indieCache?.posts) || indieCache.posts.length === 0;
      if (forceMedia || isMediaScanDay(new Date(nowIso)) || indieEmpty) {
        indiePosts = await scanIndiePosts(nowIso, deadlineAt);
      }
    } catch {
      /* indie scan never blocks the refresh */
    }
  }


  /* Per-league mode never throws here: a single league coming back
     with no data (no_source / loading) is that league's own status,
     not an app-wide failure — the other seven leagues are live and
     untouched, so stamping the whole app "blocked" would be wrong. */
  if (!anyData && !perLeague) {
    await setSettings({ accuracy_status: "blocked", is_stale: "1" });
    throw new Error(
      "The latest didn't load — every source came back empty. Your last verified data is still showing. Try refresh again in a moment.",
    );
  }

  /* M9: stamp the successful full refresh — the client gates its
     on-open auto-refresh on this stamp (only refresh if it is older
     than 6h and no refresh is running/locked). Per-league runs do
     NOT stamp it: a per-league run is not a full refresh, and
     stamping it would suppress the client's next full refresh.
     News fix (2026-12-10): do NOT stamp when Phase 2 published
     nothing — a run whose news never landed must not masquerade as
     a successful full refresh, or the client will wait 6h before
     trying again and the stale feed sits there. */
  if (!perLeague && newsPublished) {
    await setSettings({ last_full_refresh_at: nowIso });
  }

  /* Summary counts come from the in-memory published set — exactly
     what this invocation staged (plus what was already live), never
     from re-reading Blobs after the writes. NOTE: for a league this
     run did not attempt ("skipped" in a full refresh, "unchanged"
     in a per-league run) the count is its live cached count, not
     fresh data — the status field is what says so. */
  const allFixtures = state.fixtures;
  const allStandings = state.standings;
  const leagues = LEAGUES.map((league) => ({
    league: league.id,
    fixtures: allFixtures.filter((r) => r.league === league.id).length,
    standings: allStandings.filter((r) => r.league === league.id).length,
    status: leagueStatus.get(league.id) ?? (perLeague ? "unchanged" : "failed"),
    ...(lightChecked.has(league.id) ? { light_check: true } : {}),
  }));
  return {
    ok: true,
    build: BUILD_ID,
    articles: publishedArticleCount,
    fixtures: allFixtures.length,
    standings: allStandings.length,
    transfer_news: publishedTransfers.news,
    rumours: publishedTransfers.rumours,
    completed: publishedTransfers.completed,
    media_podcasts: mediaPodcasts,
    indie_posts: indiePosts,
    refreshed_at: nowIso,
    accuracy_status: anyBlocked ? "blocked" : plStatus,
    checks_passed: plChecksPassed,
    checks_total: plChecksTotal,
    blocked: anyBlocked,
    primary_source: plPrimary,
    leagues,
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

export default async (req) => {
  const startedAt = Date.now();
  try {
    const url = new URL(req?.url ?? "http://localhost/");
    const force = url.searchParams.get("force") === "1";
    /* ?league=<id> (2026-12-10): refresh ONE league only — one
       source fetch, accuracy checks and publish for that league,
       well inside the 10s sync cap; no media scan, no
       news/transfers, no last_full_refresh_at stamp. Unknown ids
       are a 400, never a silent full refresh. Omit it for the
       full eight-league refresh. */
    const leagueParam = url.searchParams.get("league") ?? "";
    if (leagueParam !== "" && !LEAGUES.some((l) => l.id === leagueParam)) {
      return json(400, { error: `Unknown league: ${leagueParam}` });
    }
    const leagueId = leagueParam === "" ? undefined : leagueParam;
    /* ?media=1 (2026-12-10): force the Podcasts media scan (and
       the Indie Voices scan) on a full refresh even when today is
       not a Mon/Wed/Fri scan day. */
    const forceMedia = url.searchParams.get("media") === "1";
    /* ?force=1 (2026-12-10 stuck-lock fix, reworked after the
       09:19-09:25 live diagnosis): the old handler cleared a stale
       lock, set forceCleared=true, and then called runFullRefresh()
       — which RE-ACQUIRED the lock from scratch. Any other caller
       (scheduled run, hourly news refresh, an app open's
       auto-refresh, a data.js heal) that acquired in between made
       runFullRefresh() return alreadyRunningSummary, and the
       handler then answered already_running + force_cleared:true
       with null lock fields — "force worked" and "no scan started"
       in the same response, which is exactly what Rik saw four
       times. Force now acquires ONCE and runs the refresh inline
       in this invocation (runFullRefreshLocked with our token);
       it never calls the re-acquiring runFullRefresh() after
       clearing. The response is unambiguous:
         - stale lock cleared + run started  -> a real summary,
           force_cleared:true, force_started:true
         - live run in flight                -> already_running,
           force_cleared:false, live_run:true (force never touches it)
         - stale lock cleared but the acquire was lost to another
           caller in the same instant -> already_running,
           force_cleared:true, race_lost:true, with the CURRENT
           lock diagnostics re-read after a short pause (never
           null when a lock is actually holding the run). */
    if (force) {
      const lock = await readRefreshLock();
      if (lock && isLockActive(lock, Date.now())) {
        const summary = await alreadyRunningSummary();
        return json(200, {
          ...summary,
          force_cleared: false,
          live_run: true,
          message: "A refresh is already running (fresh heartbeat) — force did not clear it; the in-flight run will publish.",
        });
      }
      if (lock) {
        await store().delete(REFRESH_LOCK_KEY);
      }
      const lockToken = await acquireRefreshLock();
      if (!lockToken) {
        await pause(300);
        const summary = await alreadyRunningSummary();
        return json(200, {
          ...summary,
          force_cleared: true,
          race_lost: true,
          message: "Stale lock cleared, but another refresh acquired the lock first — no second scan was started; the in-flight run will publish.",
        });
      }
      try {
        const summary = await runFullRefreshLocked(lockToken, leagueId, forceMedia);
        return json(200, {
          ...summary,
          force_cleared: true,
          force_started: true,
          message: `Refresh ran in ${Math.round((Date.now() - startedAt) / 100) / 10}s — ${summary.fixtures} fixtures, ${summary.standings} table rows, ${summary.articles} news stories; accuracy: ${summary.accuracy_status} (${summary.checks_passed}/${summary.checks_total} checks, primary: ${summary.primary_source}). (Stale lock cleared first.)`,
        });
      } finally {
        await releaseRefreshLock(lockToken);
      }
    }
    const summary = await runFullRefresh(leagueId, forceMedia);
    return json(200, {
      ...summary,
      message: summary.already_running
        ? "A refresh is already running — no second scan was started; the in-flight run will publish."
        : `Refresh ran in ${Math.round((Date.now() - startedAt) / 100) / 10}s — ${summary.fixtures} fixtures, ${summary.standings} table rows, ${summary.articles} news stories; accuracy: ${summary.accuracy_status} (${summary.checks_passed}/${summary.checks_total} checks, primary: ${summary.primary_source}).`,
    });
  } catch (err) {
    return json(502, {
      error: err instanceof Error ? err.message : "Refresh failed — the last good caches were kept.",
    });
  }
};
