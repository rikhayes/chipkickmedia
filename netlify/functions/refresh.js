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
 *             Netlify site environment — one call per competition
 *             returns the whole season, so a league loads COMPLETE
 *             in one refresh; otherwise TheSportsDB round-by-round
 *             feed as the working primary, with incomplete leagues
 *             accumulating in per-league staging caches and never
 *             publishing partial. Keys are read ONLY from
 *             process.env — never from the app settings, never in
 *             code. The source that actually supplied the data is
 *             always recorded and reported. Champions League has
 *             no TheSportsDB coverage, so it loads only via
 *             football-data.org.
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
 * Italia, Bundesliga.com, Bulinews, Football España, Notícias ao
 * Minuto), spoiler-free, and publish independently of the
 * fixture guards — each non-empty list replaces its own league's
 * cache. Blocked outright: Code Sports, Herald Sun, Daily
 * Telegraph, The Australian, The Athletic, The Times, and
 * anything paywalled / members-only.
 *
 * TheSportsDB's free key is a small shared quota, so sweeps are
 * sequential and budgeted (~200 round requests per refresh, one
 * retry each), exactly as in the Muse app: a league with a
 * complete published cache only re-fetches its "live" rounds; a
 * league whose cache is incomplete accumulates rounds in a
 * per-league staging cache (staging-fixtures-<league>.json,
 * invisible to every read) across as many refreshes as it takes,
 * and only a complete staged set is checked and published. A soft
 * deadline (24s, the pattern the old ChipKickMedia export uses)
 * stops a sweep starting new rounds so a function invocation is
 * never killed mid-write; staged progress is persisted either way.
 */
import { getStore } from "@netlify/blobs";

const TSDB = "https://www.thesportsdb.com/api/v1/json/123";
const DEFAULT_TEAM = "Aston Villa";
const SEASON_YEAR = 2026; // football-data.org / API-Football season pin: 2026 = 2026-27
const STORE_NAME = "chipkick-football";
const RUN_DEADLINE_MS = 24000;

/* ------------------------------------------------------------------ */
/* League configs — seven leagues, Premier League first / default.  */
/* Championship was removed from the app on 2026-12-09 and is       */
/* purged on every refresh. A-League and Scottish Premiership are   */
/* NOT here (not in football-data.org's free set; separate job).    */
/* Eredivisie IS in the free set (DED) but not on Rik's list.       */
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
// Eredivisie IS in football-data.org's free set (DED) but is not on Rik's
// intended list, so it stays out — one config entry away if he asks.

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
          ? "Promotion - Europa League (League phase)"
          : rank >= 18
            ? "Relegation - Championship"
            : "",
  },
  {
    id: "champions-league",
    label: "Champions League",
    fdCode: "CL",
    afLeagueId: 2,
    tsdbId: null,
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
      { source: "Notícias ao Minuto", url: "https://www.noticiasaominuto.com/rss/desporto", global: true },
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
  "psg": "Paris Saint-Germain",
  "olympique de marseille": "Marseille",
  "as monaco fc": "Monaco",
  "olympique lyonnais": "Lyon",
  "losc lille": "Lille",
  "stade rennais fc 1901": "Rennes",
  "ogc nice": "Nice",
  "rc strasbourg alsace": "Strasbourg",
  "toulouse fc": "Toulouse",
  "stade brestois 29": "Brest",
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
/*   media.json        { shows, channels, updatedAt } (Listen/Watch) */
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
    /* A global feed (ESPN, Notícias) covers all of football: an item only
       counts for this league when it actually mentions one of its clubs. */
    if (feed.global && !mentionsLeagueClub(`${headline} ${stripHtml(rawDescription)}`, league)) {
      continue;
    }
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

/* Stub guard: an item whose RSS description is missing or a stub is only
   kept when the linked article itself carries at least 200 words of real
   text. Bounded (at most 10 checks per league per refresh, 6s each) and
   keep-on-error — a source hiccup must never nuke the news feed. */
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
  const checks = items.filter((a) => stripHtml(a.snippet).length < 40).slice(0, 10);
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

async function collectNews(league) {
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
  const kept = await dropStubs(merged.slice(0, 30)).catch(() => merged.slice(0, 20));
  return kept.slice(0, 20);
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
    if (RUMOUR_WORDING.test(a.headline)) return false;
    return mentionsLeagueClub(`${a.headline} ${a.snippet}`, league);
  });
  /* From the league's own news feeds, only stories whose own wording
     reports a confirmed/agreed move — and never anything with rumour
     wording. A club mention is required only for global feeds (ESPN,
     Notícias); league-specific feeds are league content by construction. */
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
      if (CONFIRMED_WORDING.test(a.headline) && !/gossip|rumour|paper/i.test(a.headline)) continue;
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
   are involved. A deal touching no club in any of the seven leagues is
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
      const leagueIds =
        section === "Premier League"
          ? ["premier-league"]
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
   Sequential, budgeted (~200 round requests per refresh, one retry
   each), resumable via the per-league staging cache — see the header
   comment. A soft deadline additionally stops the sweep starting new
   rounds so an invocation is never killed mid-write. */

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

async function sweepRounds(league, season, base, rounds, budget, deadlineAt) {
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
          `${TSDB}/eventsround.php?id=${league.tsdbId}&r=${r}&s=${season}`,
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
        const row = eventToFixture(ev, league);
        if (row) merged.set(row.id, row);
      }
    }
    await pause(150);
  }
  return { rows: [...merged.values()], fetchedRounds };
}

/* --- Layer 1b: football-data.org v4 (when its key is configured) --- */

async function collectFixturesFootballData(apiKey, league) {
  /* One call returns the whole season for this competition — that is
     what makes "complete in one refresh" possible. The free tier allows
     10 calls/minute; seven competitions, called sequentially, stay
     inside it. A 429 reads as "FD unavailable" and the caller falls
     back to TheSportsDB staging (Champions League has no fallback). */
  const data = await fetchJson(
    `https://api.football-data.org/v4/competitions/${league.fdCode}/matches?season=${SEASON_YEAR}`,
    { "X-Auth-Token": apiKey },
  );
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

/* --- Layer 2b: API-Football cross-check summary (when configured) -- */

async function fetchApiFootballSummary(apiKey, league) {
  try {
    const data = await fetchJson(
      `https://v3.football.api-sports.io/fixtures?league=${league.afLeagueId}&season=${SEASON_YEAR}`,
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

  /* 4 — team count */
  const teamSet = new Set();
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
    label: "Cross-check — table recomputed from results matches",
    passed: crossBad.length === 0 && recomputed.length === standings.length,
    detail: crossBad.length === 0 ? `Independent recomputation agrees on P/W/D/L/GF/GA/Pts for all ${league.teamCount} clubs` : `Disagrees on: ${crossBad.slice(0, 6).join(", ")}`,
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
    league: run.league ?? "",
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
  const runs = await readRuns();
  runs.unshift(run);
  await writeCache("accuracy.json", { runs: runs.slice(0, 50) });
  return runToOut(run);
}

export { runToOut, recordRun, computeStandings, leagueConfig, DEFAULT_TEAM };

/* ------------------------------------------------------------------ */
/* Publishers — each writes only its own cache; an empty list keeps */
/* the last good copy (news is the exception in the Muse app too: */
/* it publishes only when non-empty — mirrored here).               */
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

/* Every cache file holds all seven leagues' rows, each tagged with its
   league; a publish only ever replaces its own league's rows. */
async function publishNews(league, items, nowIso) {
  const existing = (await readCache("news.json")) ?? { articles: [] };
  const rows = (Array.isArray(existing.articles) ? existing.articles : []).filter(
    (r) => r.league !== league.id,
  );
  rows.push(...items.map((a) => articleRow(a, league)));
  await writeCache("news.json", { articles: rows, updatedAt: nowIso });
  await setSettings({ [`news_updated_${league.id}`]: nowIso, news_updated: nowIso });
}

async function publishTransfers(league, transferNews, rumourItems, completedDeals, nowIso) {
  const existing = (await readCache("transfers.json")) ?? { news: [], rumours: [], completed: [] };
  const keep = (list) => (Array.isArray(list) ? list : []).filter((r) => r.league !== league.id);
  const next = {
    news: keep(existing.news),
    rumours: keep(existing.rumours),
    completed: keep(existing.completed),
    updatedAt: existing.updatedAt ?? null,
  };
  let changed = false;
  if (transferNews.length > 0) {
    next.news.push(...transferNews.map((a) => articleRow(a, league)));
    changed = true;
  }
  if (rumourItems.length > 0) {
    next.rumours.push(...rumourItems.map((a) => ({ ...articleRow(a, league), reportedBy: a.reportedBy })));
    changed = true;
  }
  if (completedDeals.length > 0) {
    next.completed.push(
      ...completedDeals.map((d) => ({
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
  if (changed) {
    next.updatedAt = nowIso;
    await writeCache("transfers.json", next);
    await setSettings({ [`transfers_updated_${league.id}`]: nowIso, transfers_updated: nowIso });
  }
}

async function publishLeagueData(league, fixtures, standings, nowIso) {
  if (fixtures.length > 0) {
    const existing = (await readCache("fixtures.json")) ?? { fixtures: [] };
    const rows = (Array.isArray(existing.fixtures) ? existing.fixtures : []).filter(
      (r) => r.league !== league.id,
    );
    rows.push(...fixtures);
    await writeCache("fixtures.json", { fixtures: rows, updatedAt: nowIso });
    await setSettings({ [`fixtures_updated_${league.id}`]: nowIso, fixtures_updated: nowIso });
  }
  if (standings.length > 0) {
    const existing = (await readCache("standings.json")) ?? { standings: [] };
    const rows = (Array.isArray(existing.standings) ? existing.standings : []).filter(
      (r) => r.league !== league.id,
    );
    rows.push(...standings);
    await writeCache("standings.json", { standings: rows, updatedAt: nowIso });
    await setSettings({ [`standings_updated_${league.id}`]: nowIso, standings_updated: nowIso });
  }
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
  await purgeChampionship();
  const allCompleted = await collectAllCompletedDeals().catch(() => []);
  const updated = [];
  const failed = [];
  for (const league of LEAGUES) {
    const [news, transferNews, rumourItems] = await Promise.all([
      collectNews(league).catch(() => []),
      collectTransferNews(league).catch(() => []),
      collectRumours(league).catch(() => []),
    ]);
    const completedDeals = allCompleted.filter((d) => d.leagueIds.includes(league.id));
    if (news.length > 0) {
      await publishNews(league, news, nowIso);
      updated.push(`news:${league.id}`);
    } else {
      failed.push(`news:${league.id}`);
    }
    const before = await readCache("transfers.json");
    await publishTransfers(league, transferNews, rumourItems, completedDeals, nowIso);
    const after = await readCache("transfers.json");
    if ((after?.updatedAt ?? null) !== (before?.updatedAt ?? null)) updated.push(`transfers:${league.id}`);
    else if (transferNews.length === 0 && rumourItems.length === 0 && completedDeals.length === 0) failed.push(`transfers:${league.id}`);
  }
  return { updated, failed };
}

/* ------------------------------------------------------------------ */
/* Full refresh — the port of the Muse refreshData action.        */
/* Returns the exact refreshData response shape; throws (with the   */
/* Muse app's own message) when every source came back empty.     */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* Listen / Watch media scan — Phase 0 of runFullRefresh (the daily   */
/* 06:00 Adelaide run), mirroring the Muse refreshData Phase 0: the   */
/* rolling 5 latest episodes per podcast show from the show's own     */
/* official RSS feed, and the rolling 5 latest videos per Watch       */
/* channel from its public YouTube RSS feed (no API key). Stored as   */
/* one Blobs cache:                                                   */
/*   media.json { shows: { <showId>: [episodes] },                    */
/*                channels: { <channelId>: [videos] }, updatedAt }    */
/* in the exact field shapes the getMediaLibrary action returns. A    */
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
  "kicker-meets-dazn": "https://kickermeetsdazn.podigee.io/feed/mp3",
  "french-football-weekly": "https://feeds.soundcloud.com/users/soundcloud:users:56095046/sounds.rss",
  "the-french-football-show": "https://api.riverside.fm/hosting/Op0RTOTY.rss",
  "portuguesesoccer-com-podcast": "https://anchor.fm/s/cad19b4/podcast/rss",
  "men-in-blazers": "https://rss.art19.com/men-in-blazers",
  "ranks-fc": "https://feeds.simplecast.com/cx78LTfW",
  "football-ramble-general": "https://feeds.acast.com/public/shows/8af0c347-5e6e-48e2-8fae-3f4e765c84ab",
  "espn-fc-general": "https://feeds.megaphone.fm/ESP9520742908",
  "on-the-continent-general": "https://feeds.acast.com/public/shows/64be9eec0ea5360011fa0255",
};

/* Watch channel id → YouTube channel id, read off each channel's own
   page on 2026-12-10 (same provenance as the Muse server copy). */
const YOUTUBE_CHANNEL_IDS = {
  "premier-league-yt": "UCG5qGWdu8nIRZqJ_GgDwQ-w",
  "sky-sports-premier-league": "UCNAf1k0yIjyGu3k9BwAg3lg",
  "tnt-sports-football": "UC4i_9WvfPRTuRWEaWyfKuFw",
  "espn-fc-yt": "UC6c1z7bA__85CIWZ_jpCK-Q",
  "the-overlap": "UCjXIw1GlwaY1IzpW_jN9iCQ",
  "the-united-stand": "UCMmVPVb0BwSIOWVeDwlPocQ",
  "aftv": "UCBTy8j2cPy6zw68godcE7MQ",
  "talksport": "UCWw6scNyopJ0yjMu1SyOEyw",
  "sky-sports-football": "UCZ7wY7MRDSygp63HIEfdQZA",
  "bbc-sport-yt": "UCW6-BQWFA70Dyyc7ZpZ9Xlg",
  "uefa-yt": "UCyGa1YEx9ST66rYrJTGIKOw",
  "cbs-sports-golazo": "UCET00YnetHT7tOpu12v8jxg",
  "dazn-football": "UCSZ21xyG8w_33KriMM69IxQ",
  "dazn-uefa-champions-league": "UCB-GdMjyokO9lZkKU_oIK6g",
  "laliga-yt": "UCTv-XvfzLX3i4IGWAm4sbmA",
  "serie-a-yt": "UCBJeMCIeLQos7wacox4hmLQ",
  "bundesliga-yt": "UC6UL29enLNe4mqwTfAyeNuw",
  "ligue-1-yt": "UCQsH5XtIc9hONE1BQjucM0g",
  "vsports-liga-portugal": "UCuIlu5oGIj1RzHOYmeSV5Eg",
  "sl-benfica-yt": "UC8zrah5cNf2c3jKKeD_Z3fw",
  "fifa-yt": "UCpcTrCXblq78GZrTUTLWeBw",
  "stan-sport-football": "UC0jPwNs4B7yJySNewHan5hQ",
  "stan-sport": "UCNAMd7uZy8Y1ArZ58ZwXAjw",
  "a-leagues-yt": "UCzRogd_oK3bzKvAW-4aLuPQ",
  "football-australia-yt": "UC5qRwzD58S_sTEoLpl6AzTQ",
  "tifo-football": "UCGYYNGmyhZ_kwBF_lqqXdAQ",
  "copa90": "UCEPKlFeUjRY_1mpZP8GnkVg",
  "men-in-blazers-yt": "UCwWgXewMHxlPkP5FkxoZvKQ",
};

function parseDurationSecs(raw) {
  const s = (raw ?? "").trim();
  if (!s) return 0;
  if (/^\d+$/.test(s)) return Number(s);
  const parts = s.split(":").map((p) => Number(p));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

function parsePodcastEpisodes(xml, limit = 5) {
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

function parseYoutubeVideos(xml, limit = 5) {
  const out = [];
  for (const block of xml.split(/<entry[\s>]/).slice(1)) {
    if (out.length >= limit) break;
    const videoId = tagText(block, "yt:videoId");
    const title = stripHtml(tagText(block, "title"));
    const link =
      block.match(/<link[^>]*?rel="alternate"[^>]*?href="([^"]+)"/) ??
      block.match(/<link[^>]*?href="([^"]+)"[^>]*?rel="alternate"/);
    const url = link?.[1] ? decodeEntities(link[1]).trim() : "";
    if (!videoId || !title || !url) continue;
    out.push({ title, url, published_at: tagText(block, "published") });
  }
  return out;
}

/* One full media scan: refreshes every show / channel list it can
   reach and writes the merged media.json cache once. Returns how
   many show lists and channel lists were updated. */
export async function scanMediaLibrary(nowIso) {
  const prev = await readCache("media.json");
  const shows = { ...(prev?.shows ?? {}) };
  const channels = { ...(prev?.channels ?? {}) };
  let mediaPodcasts = 0;
  let mediaYoutube = 0;

  const byFeed = new Map();
  for (const [showId, feedUrl] of Object.entries(PODCAST_FEEDS)) {
    const list = byFeed.get(feedUrl) ?? [];
    list.push(showId);
    byFeed.set(feedUrl, list);
  }
  const feeds = [...byFeed.entries()];
  for (let i = 0; i < feeds.length; i += 6) {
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

  const channelEntries = Object.entries(YOUTUBE_CHANNEL_IDS);
  for (let i = 0; i < channelEntries.length; i += 6) {
    await Promise.all(
      channelEntries.slice(i, i + 6).map(async ([channelId, ytId]) => {
        try {
          const xml = await fetchText(
            `https://www.youtube.com/feeds/videos.xml?channel_id=${ytId}`,
          );
          const videos = parseYoutubeVideos(xml);
          if (videos.length === 0) return;
          channels[channelId] = videos;
          mediaYoutube++;
        } catch {
          /* feed unreachable — last good list stays */
        }
      }),
    );
  }

  if (mediaPodcasts > 0 || mediaYoutube > 0) {
    await writeCache("media.json", { shows, channels, updatedAt: nowIso });
    const patch = {};
    if (mediaPodcasts > 0) patch.media_podcasts_updated = nowIso;
    if (mediaYoutube > 0) patch.media_youtube_updated = nowIso;
    await setSettings(patch);
  }
  return { mediaPodcasts, mediaYoutube };
}

export async function runFullRefresh() {
  const season = currentSeason();
  const startedAt = new Date().toISOString();
  const nowIso = startedAt;
  const deadlineAt = Date.now() + RUN_DEADLINE_MS;
  await purgeChampionship();
  await setSettings({ last_attempt_at: nowIso });

  const { fd: fdKey, af: afKey } = configuredKeys();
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

  /* ------------------------------------------------------------------
     Phase 0 — Listen / Watch media scan, FIRST (mirrors the Muse
     refreshData): the rolling 5 latest episodes per podcast show and
     5 latest videos per Watch channel, from each creator's own feed.
     Quick and independent of the league guards, and running it first
     means a long league sweep can never starve the daily scan.
     ------------------------------------------------------------------ */
  let mediaPodcasts = 0;
  let mediaYoutube = 0;
  try {
    const media = await scanMediaLibrary(nowIso);
    mediaPodcasts = media.mediaPodcasts;
    mediaYoutube = media.mediaYoutube;
  } catch {
    /* media scan never blocks the refresh */
  }

  /* ------------------------------------------------------------------
     Phase 1 — fixtures + standings for ALL seven leagues FIRST.
     One league at a time, each in its own try/catch so one league
     failing never aborts the others, and each league is published
     immediately as it passes the accuracy guards. News and
     transfers are NOT touched in this phase: their slow fetches
     (including the stub-check article fetches) used to run inside
     this loop and got the invocation killed on Netlify's function
     timeout after the first league, so the other six leagues were
     never reached. They run in Phase 2, after every league's
     fixtures/standings have been attempted.
     ------------------------------------------------------------------ */
  for (const league of LEAGUES) {
    try {
      /* Layer 1 — primary fetch. football-data.org covers all seven
         competitions on its free tier; otherwise TheSportsDB
         round-by-round (the working primary), recorded honestly.
         Champions League has no TheSportsDB coverage, so without a
         football-data.org key it stays unpublished. */
      let primarySource = "TheSportsDB (working primary)";
      let fixtures = [];
      let primaryError = "";
      if (fdKey) {
        try {
          fixtures = await collectFixturesFootballData(fdKey, league);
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
      /* `noSource` means this competition has no fallback source at
         all (Champions League: football-data.org only) and the
         primary returned nothing — there is no data to verify, so
         this is a structural gap, not a verification failure. */
      let noSource = false;
      if (fixtures.length === 0 && league.tsdbId) {
        const published = await loadPublishedFixtures(league);
        if (isCompleteSet(published, league)) {
          const live = liveRoundsFor(published);
          const res = await sweepRounds(league, season, published, live, roundBudget, deadlineAt).catch(
            () => ({ rows: published, fetchedRounds: 0 }),
          );
          /* Rounds were due but every fetch failed: the source is
             unreachable, which must read as a failed fetch (blocked,
             cache kept), never as "nothing changed". */
          fixtures = live.length > 0 && res.fetchedRounds === 0 ? [] : res.rows;
        } else {
          const base = await loadStagingFixtures(league);
          const res = await sweepRounds(league, season, base, missingRoundsFor(base, league), roundBudget, deadlineAt).catch(
            () => ({ rows: base, fetchedRounds: 0 }),
          );
          await persistStaging(league, res.rows);
          if (isCompleteSet(res.rows, league)) {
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
      } else if (fixtures.length === 0 && !league.tsdbId) {
        noSource = true;
        primaryError =
          "No TheSportsDB coverage for this competition — football-data.org key required";
      }

      const standings = fixtures.length > 0 ? computeStandings(fixtures, league) : [];

      /* Layers 3 + 4 — official club set and fail-closed guards.
         The publish decision uses the internal checks only: the
         API-Football cross-check is advisory (critical: false) and
         runs AFTER publishing, below, so it can never delay a
         league's publish. */
      const checks = fixtures.length > 0 ? runAccuracyChecks(fixtures, standings, league, null) : [];
      const criticalFailed = fixtures.length === 0 || checks.some((c) => c.critical && !c.passed);
      if (fixtures.length > 0) anyData = true;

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
        if (league.id === "premier-league") {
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

      /* Staging is cleared BEFORE publishing: staged rows share event
         ids with the rows about to be published. */
      await clearStaging(league);
      await publishLeagueData(league, fixtures, standings, nowIso);

      /* Advisory API-Football cross-check — AFTER this league has
         published, bounded to 6s, and skipped entirely when the run
         is running short on time. Its check is critical: false, so
         it can only annotate the recorded run, never block or delay
         a publish. */
      let finalChecks = checks;
      let crosscheckSource = "Recomputed table from fixtures";
      if (afKey && Date.now() < deadlineAt - 4000) {
        const external = await Promise.race([
          fetchApiFootballSummary(afKey, league),
          new Promise((resolve) => setTimeout(() => resolve(null), 6000)),
        ]).catch(() => null);
        if (external) {
          crosscheckSource = external.ok
            ? "API-Football + recomputed table"
            : "Recomputed table from fixtures (API-Football unavailable)";
          finalChecks = runAccuracyChecks(fixtures, standings, league, external);
        }
      }

      const status = finalChecks.some((c) => !c.critical && !c.passed) ? "degraded" : "verified";
      await recordRun({
        startedAt, status, primarySource, crosscheckSource,
        fixtures, standings, checks: finalChecks, blockedOverwrite: false, league,
      });
      await setSettings({ [`accuracy_status_${league.id}`]: status });
      leagueStatus.set(league.id, status);
      if (league.id === "premier-league") {
        plPrimary = primarySource;
        plChecksPassed = finalChecks.filter((c) => c.passed).length;
        plChecksTotal = finalChecks.length;
        plStatus = status;
        const patch = {
          last_verified_at: nowIso,
          accuracy_status: status,
          is_stale: "0",
          primary_source: primarySource,
          crosscheck_source: crosscheckSource,
        };
        if (primaryError) patch.primary_note = primaryError;
        await setSettings(patch);
      }
    } catch {
      /* One league failing never aborts the other leagues. */
      anyBlocked = true;
      leagueStatus.set(league.id, "failed");
    }
  }

  /* ------------------------------------------------------------------
     Phase 2 — news + transfers for all leagues, only after every
     league's fixtures/standings have been attempted and published.
     News/transfers can never delay or block fixture publishing.
     Each league is independent: a failure here keeps that league's
     last good news/transfers cache and never aborts the others.
     ------------------------------------------------------------------ */
  const allCompleted = await collectAllCompletedDeals().catch(() => []);
  for (const league of LEAGUES) {
    try {
      const [news, transferNews, rumourItems] = await Promise.all([
        collectNews(league).catch(() => []),
        collectTransferNews(league).catch(() => []),
        collectRumours(league).catch(() => []),
      ]);
      const completedDeals = allCompleted.filter((d) => d.leagueIds.includes(league.id));
      if (news.length > 0) {
        await publishNews(league, news, nowIso);
        anyData = true;
      }
      await publishTransfers(league, transferNews, rumourItems, completedDeals, nowIso);
    } catch {
      /* this league's news/transfers stay as last published */
    }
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
  const allFixtures = Array.isArray(fixturesCache?.fixtures) ? fixturesCache.fixtures : [];
  const allStandings = Array.isArray(standingsCache?.standings) ? standingsCache.standings : [];
  /* Per-league counts from the published caches — verifiable proof of
     which leagues actually loaded, not just totals. */
  const leagues = LEAGUES.map((league) => ({
    league: league.id,
    fixtures: allFixtures.filter((r) => r.league === league.id).length,
    standings: allStandings.filter((r) => r.league === league.id).length,
    status: leagueStatus.get(league.id) ?? "failed",
  }));
  return {
    ok: true,
    articles: Array.isArray(newsCache?.articles) ? newsCache.articles.length : 0,
    fixtures: allFixtures.length,
    standings: allStandings.length,
    transfer_news: Array.isArray(transfersCache?.news) ? transfersCache.news.length : 0,
    rumours: Array.isArray(transfersCache?.rumours) ? transfersCache.rumours.length : 0,
    completed: Array.isArray(transfersCache?.completed) ? transfersCache.completed.length : 0,
    media_podcasts: mediaPodcasts,
    media_youtube: mediaYoutube,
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
