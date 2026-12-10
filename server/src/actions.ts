// Actions for ChipKickMedia — Layered Accuracy System (8 leagues).
//
// No single API is trusted on its own. Every refresh runs through five layers
// before anything the user sees is allowed to change:
//
//   Layer 1 — Primary source: football-data.org v4 (season year derived
//             from the current season — see seasonYear()) when
//             a key is stored for this app — one call per competition
//             returns the whole season, so a league loads COMPLETE in one
//             refresh; otherwise TheSportsDB round-by-round feed as the
//             working primary, with incomplete leagues accumulating in a
//             staging area across refreshes and never publishing partial.
//             The source that actually supplied the data is always
//             recorded and shown. Champions League and Europa League DO
//             have TheSportsDB coverage (ids 4480 / 4481 — the old "no
//             coverage" claim was wrong, verified live 2026-12-10), so
//             when football-data.org / API-Football cannot supply them
//             they fall back to a TheSportsDB sweep — but the sweep
//             must filter to league-phase fixtures only (see
//             isLeaguePhaseTsdbEvent): rounds 1-4 of those leagues
//             also carry July/August qualifying ties for clubs
//             outside the 36, and an unfiltered sweep would publish
//             qualifiers as league-phase fixtures.
//   Layer 2 — Independent cross-check: the league table is recomputed from
//             the fixture results by a separate calculation and compared
//             row-by-row against the standings that will be published.
//             When an API-Football key is stored, API-Football is also
//             fetched and its team set / fixture count compared.
//   Layer 3 — Official arbiter: the team set must exactly match the
//             official 2026-27 club list for that league (Premier League
//             twenty as published on premierleague.com; the other five
//             domestic leagues as verified against TheSportsDB's
//             2026-2027 season data on 2026-12-09 — every round complete,
//             every team set confirmed; Champions League 36 as drawn by
//             UEFA, 27 August 2026).
//             NOTE (2026-12-10): the official lists are the
//             TheSportsDB 2026-2027 universe (verified live: TSDB
//             Ligue 1 round 1 is Troyes, Le Mans, Rennes, PSG…).
//             football-data.org returns the real-world 2026-27 sets,
//             which differ from it, so an FD fetch fails check 7
//             (official set) for every league and the app loads via
//             the TheSportsDB fallback — that is the working path,
//             not a defect in either source. Do NOT "correct" the
//             official lists to the real-world sets: the arbiter is
//             TSDB's season.
//   Layer 4 — Fail-closed guards, per league: exact fixture total,
//             exact per-round count, full round coverage, exact team
//             count, exact standings rows, Pts = 3W + D, P = W + D + L,
//             GD = GF - GA. If ANY critical check fails the cache is NOT
//             overwritten — the last verified data stays live and is
//             flagged stale/blocked.
//   Layer 5 — Visible freshness: every read carries the last verified time,
//             the primary source and the cross-check source, and the full
//             check list is exposed via getAccuracyStatus for the
//             Accuracy tab.
//
// News and transfers remain RSS-only (BBC Sport, The Guardian, Sky Sports,
// ESPN, plus reputable free league sources — Football Italia, Bundesliga.com,
// Bulinews, Football España), spoiler-free in News,
// rumours always labelled RUMOUR with who reported them. Blocked outright:
// Code Sports, Herald Sun, Daily Telegraph, The Australian, The Athletic,
// The Times, and anything paywalled / members-only. No invented transfers
// or fees — completed deals come only from BBC Sport's own done-deals list.

import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { asc, desc, eq } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as schema from "./schema";

const TSDB = "https://www.thesportsdb.com/api/v1/json/123";
// No default team — the app is neutral to every fan.
// getFollowedTeam returns null until a fan picks a team.
// football-data.org / API-Football season year — audit fix C6
// (2026-12-10): DERIVED from currentSeason() (July rollover), never
// pinned. 2026-27 → 2026; from July 2027 this returns 2027 for the
// 2027-28 season, so a refresh can never silently publish last
// season's data under a hardcoded year.
function seasonYear(): number {
  return Number(currentSeason().slice(0, 4));
}

// Lighter workload (2026-12-10, owner-authorised): news is capped at
// NEWS_PER_LEAGUE stories per league per refresh (was 20) — fewer
// stories, same hourly refresh, same sources, same freshness rule, so
// news stays current; and each media scan keeps only the
// MEDIA_ITEMS_PER_LIST most recent episodes per podcast show
// (was 5). Neither cap touches results data: the full fixture set is
// still fetched and stored, and standings are still computed from the
// full season's results.
const NEWS_PER_LEAGUE = 10;
const MEDIA_ITEMS_PER_LIST = 3;

// Media-scan days (2026-12-10, owner choice): the podcast media
// scan runs Mon / Wed / Fri only, not daily — Adelaide weekday, so a
// 06:00 Adelaide run lands on the Adelaide day the owner named.
export function isMediaScanDay(now = new Date()): boolean {
  const weekday = new Intl.DateTimeFormat("en-AU", {
    timeZone: "Australia/Adelaide",
    weekday: "short",
  }).format(now);
  return weekday === "Mon" || weekday === "Wed" || weekday === "Fri";
}

// Transfers-daily gate (2026-12-10, lighter workload): transfers are
// scanned once per UTC calendar day per league, not on every refresh.
// A league whose transfers_updated stamp is already today keeps its
// last good lists and its transfer feeds are not fetched at all.
export function transfersDueToday(transfersUpdatedStamp: string | null | undefined, nowIso: string): boolean {
  return (transfersUpdatedStamp ?? "").slice(0, 10) !== nowIso.slice(0, 10);
}

// Results hash (2026-12-10, lighter workload): a short digest of a
// league's PLAYED results only (round + event id + scoreline, in a
// fixed order). Standings depend only on played results, so when the
// hash matches the stored one the published table cannot have
// changed — the refresh reuses the last good table instead of
// recomputing it. Unplayed fixtures never affect the hash.
export function resultsHash(fixtures: { round: number; id: string; homeScore?: number | null; awayScore?: number | null }[]): string {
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

// ---------------------------------------------------------------------------
// Leagues — the app is multi-league now. Every cache table carries a league
// column and every read / publish / accuracy run is scoped to one league, so
// adding a league means adding one config entry here (plus its news feeds
// and club list) and nothing else. Premier League stays first / default.
//   Premier League: TheSportsDB 4328, 20 clubs, 38 rounds x 10 = 380 fixtures
//   (Championship was removed 2026-12-09 and is purged on every refresh;
//   its old entry above is kept only as a record of the removed league.)
// ---------------------------------------------------------------------------

export type LeagueId =
  | "premier-league"
  | "champions-league"
  | "europa-league"
  | "la-liga"
  | "serie-a"
  | "bundesliga"
  | "ligue-1"
  | "primeira-liga";

interface NewsFeed {
  source: string;
  url: string;
  /** A global feed (ESPN) covers all of football: an item only
      counts for this league when it actually mentions one of its clubs. */
  global?: boolean;
}

interface LeagueConfig {
  id: LeagueId;
  label: string;
  /** football-data.org competition code (free tier: PL, PD, SA, BL1, FL1,
      PPL, CL — seven of the eight are in the free 12). Europa League is
      NOT in football-data.org's free set: fdCode is null and
      API-Football (afLeagueId 3) is its primary source. */
  fdCode: string | null;
  /** API-Football league id, for the external cross-check. */
  afLeagueId: number;
  /** TheSportsDB league id — set for all eight leagues since
      2026-12-10 (Champions League 4480, Europa League 4481 —
      verified live; the old nulls were wrong and left both
      competitions with no fallback when their primaries failed). */
  tsdbId: string | null;
  /** Champions / Europa League only: TSDB rounds 1-4 also carry
      qualifying ties, so the sweep keeps league-phase fixtures
      only (see isLeaguePhaseTsdbEvent). Domestic leagues leave
      this unset. */
  tsdbLeaguePhaseOnly?: boolean;
  rounds: number;
  perRound: number;
  teamCount: number;
  totalFixtures: number;
  newsFeeds: NewsFeed[];
  clubTerms: string[];
  officialTeams: readonly string[];
  officialSource: string;
  zoneForRank: (rank: number) => string;
}

const ESPN_SOCCER_FEED: NewsFeed = {
  source: "ESPN",
  url: "https://www.espn.com/espn/rss/soccer/news",
  global: true,
};

const PL_NEWS_FEEDS: NewsFeed[] = [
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
] as const;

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
] as const;

const SERIE_A_TEAMS = [
  "AC Milan", "Atalanta", "Bologna", "Cagliari", "Como", "Fiorentina",
  "Frosinone", "Genoa", "Inter Milan", "Juventus", "Lazio", "Lecce",
  "Monza", "Napoli", "Parma", "Roma", "Sassuolo", "Torino", "Udinese",
  "Venezia",
] as const;

const BUNDESLIGA_TEAMS = [
  "Augsburg", "Bayer Leverkusen", "Bayern Munich", "Borussia Dortmund",
  "Borussia Mönchengladbach", "Eintracht Frankfurt", "SV Elversberg",
  "Freiburg", "Hamburg", "Hoffenheim", "Köln", "Mainz 05",
  "SC Paderborn", "RB Leipzig", "Schalke 04", "VfB Stuttgart",
  "Union Berlin", "Werder Bremen",
] as const;

const LIGUE_1_TEAMS = [
  "Angers", "Auxerre", "Brest", "Le Havre", "Le Mans", "Lens", "Lille",
  "Lorient", "Lyon", "Marseille", "Monaco", "Nice", "Paris FC",
  "Paris Saint-Germain", "Rennes", "Strasbourg", "Toulouse", "Troyes",
] as const;

const PRIMEIRA_LIGA_TEAMS = [
  "Académico de Viseu", "Alverca", "Arouca", "Benfica", "Braga",
  "Casa Pia", "Estoril Praia", "Estrela Amadora", "Famalicão",
  "Gil Vicente", "Marítimo", "Moreirense", "Nacional", "Porto",
  "Rio Ave", "Santa Clara", "Sporting CP", "Vitória Guimarães",
] as const;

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
] as const;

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

// --- Official 2026-27 Europa League 36 (UEFA league phase draw,
// Grimaldi Forum, Monaco, 28 August 2026 — four pots of nine; 144
// league-phase fixtures, 8 matchdays x 18). Display names are the
// canonical names the app already uses where a club also plays in
// another league (AC Milan, Benfica, Juventus, ...); new clubs use
// the name API-Football returns (Dinamo Zagreb, NEC Nijmegen), with
// UEFA's spelling kept as a TEAM_CANONICAL alias below.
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
] as const;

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

export const LEAGUES: LeagueConfig[] = [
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
          // Audit fix (2026-12-10): 5th is Europa League by default,
          // but England earned a European Performance Spot for
          // 2026-27 (5th went to the Champions League); whether 5th
          // in 2026-27 takes a CL place depends on England earning
          // the spot again in 2026-27, so the label says so instead
          // of promising either competition outright.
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
    // TheSportsDB DOES cover the Champions League (id 4480,
    // verified live 2026-12-10) — the old null here was wrong and
    // is why CL could only fall back to the suspended API-Football
    // account and read "no_source". tsdbLeaguePhaseOnly is set:
    // TSDB rounds 1-4 also carry qualifying ties, so the sweep
    // filters to league-phase fixtures only.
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
    // NOT in football-data.org's free 12 — API-Football (id 3) is
    // the primary source. TheSportsDB DOES cover it too (id 4481,
    // verified live 2026-12-10), so with the API-Football account
    // suspended the sweep below is the working fallback instead of
    // an honest-but-empty "no_source". Same league-phase-only
    // filter as the Champions League: rounds 1-4 also carry
    // qualifying ties.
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

// --- Canonical team names -------------------------------------------------
// football-data.org and TheSportsDB spell the same club differently
// ("FC Bayern München" vs "Bayern Munich", "Club Atlético de Madrid" vs
// "Atlético Madrid", "1. FSV Mainz 05" vs "Mainz 05"). Every team name is
// canonicalised at ingest to the display name in the league's official
// list above, so fixtures, standings, news filters, transfer lists and
// jerseys all agree on one name per club. Keys are accent-folded,
// lower-cased, punctuation-stripped; anything not listed falls back to
// the source name with a trailing " FC" stripped (previous behaviour).
function teamKey(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const TEAM_CANONICAL: Record<string, string> = {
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
  // NOTE (audit): bare "deportivo" is deliberately NOT aliased — it is
  // ambiguous between Deportivo La Coruña and Deportivo Alavés.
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
  // 2026-12-10 (CL/EL TheSportsDB fallback): TSDB's own spellings
  // for clubs in the official 36 — without these the official-set
  // check fails on a spelling variant. "Sabah Baku" is TSDB's name
  // for Sabah; "Fenerbahce" is TSDB's unaccented Fenerbahçe;
  // "RSC Anderlecht" is TSDB's name for Anderlecht.
  "sabah baku": "Sabah",
  "fenerbahce": "Fenerbahçe",
  "rsc anderlecht": "Anderlecht",
  // Europa League 2026-27 — API-Football / UEFA spellings -> canonical.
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
  // 2026-12-10 per-league-2: TSDB spells OFI Crete as bare "OFI"
  // (verified live in every 4481 round). Without this alias the
  // league-phase filter dropped one fixture per round (17/18), so
  // isCompleteSet could never pass and Europa League could never
  // publish via the TSDB sweep. Mirrors
  // netlify/functions/refresh.js.
  "levski sofia": "Levski Sofia",
  "torreense": "Torreense",
};

export function canonicalTeamName(name: string): string {
  const hit = TEAM_CANONICAL[teamKey(name)];
  if (hit) return hit;
  return name.replace(/\s+FC$/i, "").trim();
}


// Generic affixes football-data.org attaches to club names that the
// official lists spell without (or vice versa): association / legal-form
// prefixes and suffixes and founding-year numbers — "Hull City AFC",
// "Sunderland AFC", "FC Schalke 04", "SV 07 Elversberg",
// "GD Estoril Praia". Comparison keys drop them on BOTH sides (the FD
// spelling and the official list go through the same normaliser), so an
// unlisted spelling variant still lands on the same club. The explicit
// TEAM_CANONICAL aliases above win first for the display name; this net
// only affects comparisons, never display names.
const TEAM_KEY_AFFIXES = new Set([
  "fc", "afc", "sc", "sv", "cf", "rc", "rcd", "gd", "ac", "as", "ss",
  "ssc", "us", "ca", "cd", "ud", "bc", "fk", "sk", "kv", "sco",
]);

function normalizeTeam(name: string): string {
  // Compare on canonical keys: "FC Bayern München", "Bayern Munich" and
  // "Bayern" all land on the same club.
  const key = teamKey(canonicalTeamName(name));
  const tokens = key
    .split(" ")
    .filter((t) => t !== "" && !/^\d+$/.test(t) && !TEAM_KEY_AFFIXES.has(t));
  return tokens.length > 0 ? tokens.join(" ") : key;
}

const RELEGATED_KEYS = new Set(RELEGATED_DISPLAY.map((t) => normalizeTeam(t)));

// ---------------------------------------------------------------------------
// Fetch helpers
// ---------------------------------------------------------------------------

// Audit fix C3 (2026-12-10): every fetch carries a hard timeout —
// a stalled source must fail fast and be handled by the caller's
// fallback, never hang a refresh. 15s is generous for these small
// JSON / RSS payloads; the round sweep additionally runs under a
// whole-sweep deadline (see RoundBudget.deadlineAt).
const FETCH_TIMEOUT_MS = 15_000;

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { "User-Agent": "ChipKickMedia EPL (news reader)" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Fetch failed (${res.status}) for ${url}`);
  return res.text();
}

async function fetchJson<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(url, {
    headers: { "User-Agent": "ChipKickMedia EPL (news reader)", ...headers },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Fetch failed (${res.status}) for ${url}`);
  return (await res.json()) as T;
}

// API keys — ONE documented source of truth per runtime (audit fix
// C5, 2026-12-10). The two runtimes cannot read each other's config,
// so the split is explicit and must be kept in sync by the owner:
//   - Muse app (this file): the app settings table keys
//     `api_key_football_data` / `api_key_api_football`, placed
//     out-of-band by the owner. Action code cannot read process env
//     (the runtime forbids it) and keys never live in source.
//   - Netlify export (netlify/functions/refresh.js): process.env
//     FOOTBALL_DATA_API_KEY / API_FOOTBALL_KEY from the Netlify site
//     settings ONLY — never the app settings table.
// Both runtimes log key PRESENCE only (never a value) at refresh
// start, and getAccuracyStatus reports the configured flags, so a
// mismatch between the two runtimes is visible instead of silently
// degrading one side to the fallback source. When no key is stored
// the layer is reported honestly as "not set" and the fallback path
// runs. See DATA-PLAN.md ("API keys" section).
async function configuredKeys(db: Db): Promise<{ fd: string; af: string }> {
  const all = await getAllSettings(db);
  const keys = {
    fd: (all.get("api_key_football_data") ?? "").trim(),
    af: (all.get("api_key_api_football") ?? "").trim(),
  };
  console.log(
    `[chipkick] refresh keys (source: app settings table) — football-data.org: ${keys.fd ? "configured" : "NOT set"}, API-Football: ${keys.af ? "configured" : "NOT set"}`,
  );
  return keys;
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

// Audit fix M22 (2026-12-10): the other-competition filter used to apply
// to the Premier League ONLY. It now applies per league — a La Liga feed
// item about a Europa League tie is not La Liga news — except the
// league's OWN competition, which must never filter its own stories
// (a Champions League feed item always says "champions league").
function mentionsOtherCompetition(headline: string, description: string, league: LeagueConfig): boolean {
  const own = league.id === "champions-league" ? "champions league" : "";
  const text = `${headline} ${description}`;
  if (!OTHER_COMPETITION.test(text)) return false;
  if (!own) return true;
  // Only other competitions count: strip the league's own name first.
  const stripped = text.replace(new RegExp(own, "gi"), " ");
  return OTHER_COMPETITION.test(stripped);
}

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

// Paywall / members-only markers — an item carrying one is dropped, never
// linked. (The allowlist is free-to-read only; this is the backstop.)
const PAYWALL_MARKER =
  /\b(subscribe to continue reading|subscribe to read|members only|sign in to read|for subscribers only|this article is for subscribers)\b/i;

function parseFeed(
  xml: string,
  source: string,
  league: LeagueConfig,
  feed: { source: string; url: string; global?: boolean },
): RawArticle[] {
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
    if (PAYWALL_MARKER.test(headline) || PAYWALL_MARKER.test(stripHtml(rawDescription))) continue;
    // A global feed (ESPN) covers all of football: an item only
    // counts for this league when it actually mentions one of its clubs.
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

// Stub guard: an item whose RSS description is missing or a stub is only
// kept when the linked article itself carries at least 200 words of real
// text. Bounded (at most 3 checks per league (was 10 — ten full article fetches per league ate the refresh deadline) per refresh, 6s each) and
// keep-on-error — a source hiccup must never nuke the news feed.
async function articleWordCount(url: string): Promise<number | null> {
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

async function dropStubs(items: RawArticle[]): Promise<RawArticle[]> {
  const kept: RawArticle[] = [];
  const checks = items.filter((a) => stripHtml(a.snippet).length < 40).slice(0, 3);
  const counts = new Map<string, number | null>();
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
    ...league.newsFeeds.map(async (f) => ({ feed: f, items: await fetchFeedLoose(f) })),
  ]);
  // BBC's dedicated transfers feed is factual transfer coverage by design.
  // It covers all of football, so for every league an item must actually
  // mention one of that league's clubs.
  const fromTransfersFeed = bbcTransfers.filter((a) => {
    // Audit fix M22: rumour wording used to be tested against the
    // headline only — a rumour-worded snippet under a neutral headline
    // landed in Transfer News. Headline + snippet now.
    if (RUMOUR_WORDING.test(`${a.headline} ${a.snippet}`)) return false;
    return mentionsLeagueClub(`${a.headline} ${a.snippet}`, league);
  });
  // From the league's own news feeds, only stories whose own wording
  // reports a confirmed/agreed move — and never anything with rumour
  // wording. A club mention is required only for global feeds (ESPN,
  // league-specific feeds are league content by construction.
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

async function collectRumours(league: LeagueConfig): Promise<RumourItem[]> {
  const [gossip, skyGeneral, ...mainFeeds] = await Promise.all([
    fetchFeedLoose(BBC_GOSSIP_FEED),
    fetchFeedLoose(SKY_GENERAL_FEED),
    ...league.newsFeeds.map(async (f) => ({ feed: f, items: await fetchFeedLoose(f) })),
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

// Completed transfers for EVERY league, from BBC Sport's own done-deals
// articles — nothing invented, fees exactly as BBC printed them. The
// article carries a "Premier League" section and an "International"
// section: Premier League-section deals belong to the Premier League;
// International-section deals are assigned to every league whose clubs
// are involved (a Porto → Real Madrid move is both a Primeira Liga and
// a La Liga deal, and a Champions League deal when both clubs are in
// the 36). A deal touching no club in any of the eight leagues is
// dropped. Fetched once per refresh, then filtered per league.
interface TaggedDeal extends CompletedDeal {
  leagueIds: LeagueId[];
}

export function leaguesForDeal(fromClub: string, toClub: string): LeagueId[] {
  const fromKey = normalizeTeam(fromClub);
  const toKey = normalizeTeam(toClub);
  const ids: LeagueId[] = [];
  for (const league of LEAGUES) {
    const keys = new Set(league.officialTeams.map((t) => normalizeTeam(t)));
    if (keys.has(fromKey) || keys.has(toKey)) ids.push(league.id);
  }
  return ids;
}

async function collectAllCompletedDeals(): Promise<TaggedDeal[]> {
  const feedItems = await fetchFeedLoose(BBC_TRANSFERS_FEED);
  const dealArticles = feedItems.filter((a) => /done deals/i.test(a.headline));
  const deals: TaggedDeal[] = [];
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
      // Audit fix M22: the "English Football League" section used to
      // be dropped entirely — a Premier League club loaning a player
      // to a Championship club vanished. EFL deals now count for the
      // Premier League when a PL club is involved (other leagues never
      // appear in the EFL section).
      const leagueIds =
        section === "Premier League"
          ? (["premier-league"] as LeagueId[])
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

// News freshness guard (2026-12-10): a finished match must never be
// presented as live. A news item worded as live coverage of a match is
// dropped when that match is already in the Results cache as played
// (full-time score), and any live-worded item about a match is dropped
// once kickoff + 3 hours has passed, whatever the score state. The
// stale item is dropped, never relabelled or rewritten — the next
// freshest story takes its place. Fixtures are checked across ALL
// leagues: a Champions League live blog can surface in Premier League
// news (it mentions Arsenal), so a per-league fixture list would miss
// exactly the case this guard exists for. Keep-on-error: with no
// fixtures to check against, nothing is dropped.
const LIVE_LANGUAGE =
  /\b(live updates|live blog|live coverage|as it happened|first half|second half|half-time|half time|live)\b/i;
const LIVE_MAX_AGE_MS = 3 * 60 * 60 * 1000;

interface GuardFixture {
  homeTeam: string;
  awayTeam: string;
  kickoffUtc: string;
  homeScore: number | null;
  awayScore: number | null;
}

function dropStaleLiveItems(
  items: RawArticle[],
  fixtures: GuardFixture[],
  now = Date.now(),
): RawArticle[] {
  if (fixtures.length === 0) return items;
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

async function collectNews(league: LeagueConfig, fixtures: GuardFixture[] = []): Promise<RawArticle[]> {
  const perFeed = await Promise.all(
    league.newsFeeds.map(async (feed) => {
      try {
        return parseFeed(await fetchText(feed.url), feed.source, league, feed);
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
  // News freshness guard (2026-12-10): drop stale live coverage of a
  // finished (or long-finished) match BEFORE the stub check, so the
  // next freshest story flows into the top 10 instead.
  const fresh = dropStaleLiveItems(merged, fixtures);
  // Lighter workload (2026-12-10): 10 stories per league, not 20.
  // Same feeds, same hourly refresh, same freshness rule — fewer
  // stories, not older stories. The stub check looks at the top 15
  // so a stub-heavy day still leaves 10 keepers.
  const kept = await dropStubs(fresh.slice(0, 15)).catch(() => fresh.slice(0, NEWS_PER_LEAGUE));
  return kept.slice(0, NEWS_PER_LEAGUE);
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

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// --- Round sweeping -------------------------------------------------------
//
// TheSportsDB's free key (the public 123 key) is a small shared quota:
// parallel bursts lose tail rounds, and the worker's budget for the host
// is finite per window, so a full first sweep for a new league is not
// guaranteed inside one refresh. Sweeps are therefore:
//   - sequential (one round at a time, light pacing), and
//   - budgeted: one refresh spends at most ~200 round requests across
//     all leagues (a full first sweep of all five TSDB leagues is 178
//     rounds; at ~0.7s a round that is about two minutes, so a slow
//     refresh may still stop short), each attempt (including the single
//     retry) counting against the budget, and
//   - resumable: rounds fetched for a league whose published cache is
//     not yet complete accumulate in a staging area (fixtures rows with
//     league "staging:<id>", invisible to every read, which all filter
//     by exact league id). Only a complete staged set goes through the
//     accuracy checks, and only a passing set is published — the
//     fail-closed rule is unchanged, partial data is never shown.
// With a football-data.org key configured the sweep never runs: one
// call per competition returns the whole season, complete in one
// refresh. The Champions League and Europa League both have TSDB
// coverage (4480 / 4481) since 2026-12-10, so without a
// football-data.org key they sweep like the domestic leagues
// (league-phase fixtures only) rather than staying unpublished.
// A league whose published cache IS complete only re-fetches its "live"
// rounds (kickoffs within the last 10 days or the next 14, plus rounds
// with an unplayed fixture in the past) and merges them over the cache;
// the checks still run on the full merged set.

export interface RoundBudget {
  left: number;
  /** Whole-sweep deadline (epoch ms, audit fix C3): the sweep stops
      starting new rounds once this passes, so one refresh stays
      bounded even when a source is answering slowly. Staged progress
      is persisted either way, so nothing is lost by stopping. */
  deadlineAt: number;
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

// --- TheSportsDB league-phase filter (Champions / Europa League) ---
// TSDB ids 4480 / 4481 carry the WHOLE competition, qualifiers
// included, and the qualifiers reuse round numbers 1-4: round 1 of
// the 2026-2027 Champions League on TSDB is July qualifying ties
// (Víkingur Reykjavík vs Győri ETO, …) AND league-phase matchday 1
// (Lille vs Real Betis, 8 Sep 2026, …) in the same response. An
// unfiltered sweep would merge qualifiers into the league phase and
// the guards could never pass (wrong count, wrong team set).
// A TSDB event is a league-phase fixture only when BOTH clubs are
// in the league's official 36 AND the kickoff is on/after 1 Sep of
// the season year (the league phase starts 8 Sep 2026 for CL,
// late Sep for EL; qualifiers are all July/August). Qualifying
// clubs are almost never in the 36, and the few that are
// (Fenerbahçe, Levski Sofia) played non-36 opponents in qualifying,
// so the both-teams test drops them too. Domestic leagues never set
// tsdbLeaguePhaseOnly, so their sweeps are untouched.
export function isLeaguePhaseTsdbEvent(ev: TsdbEvent, league: LeagueConfig): boolean {
  if (!league.tsdbLeaguePhaseOnly) return true;
  const kickoff = ev.strTimestamp ?? (ev.dateEvent ? `${ev.dateEvent}T${ev.strTime ?? "00:00:00"}` : null);
  if (!kickoff) return false;
  if (kickoff < `${seasonYear()}-09-01T00:00:00Z`) return false;
  const official = new Set(league.officialTeams.map((t) => normalizeTeam(t)));
  return (
    official.has(normalizeTeam(canonicalTeamName(ev.strHomeTeam ?? ""))) &&
    official.has(normalizeTeam(canonicalTeamName(ev.strAwayTeam ?? "")))
  );
}

async function sweepRounds(
  league: LeagueConfig,
  season: string,
  base: FixtureInsert[],
  rounds: number[],
  budget: RoundBudget,
  onBatch?: () => Promise<void> | void,
): Promise<{ rows: FixtureInsert[]; fetchedRounds: number }> {
  const merged = new Map<string, FixtureInsert>();
  for (const f of base) merged.set(f.id, f);
  let fetchedRounds = 0;
  // Batched-parallel (2026-12-10 per-league-2, mirrors
  // netlify/functions/refresh.js): rounds are fetched in concurrent
  // batches of 5. The old sequential loop (5s fetch timeout +
  // 150ms pause per round) fit ~8 rounds per 8s call, so Ligue 1's
  // 34 rounds needed 5+ staging calls and Europa League's 8 rounds
  // were starved whenever the API-Football attempt ate the window
  // first. A batch starts only while enough of the deadline remains
  // for a useful fetch (~1.2s); the deadline is also checked before
  // every attempt inside a batch. The retry pause is 250ms (was 3s).
  const BATCH_SIZE = 5;
  for (let i = 0; i < rounds.length; i += BATCH_SIZE) {
    if (budget.left <= 0) break;
    if (Date.now() > budget.deadlineAt) break;
    if (budget.deadlineAt - Date.now() < 1200) break;
    const batch = rounds.slice(i, i + BATCH_SIZE);
    const results = await Promise.all(
      batch.map(async (r) => {
        if (budget.left <= 0) return null;
        let events: TsdbEvent[] = [];
        for (let attempt = 0; attempt < 2; attempt++) {
          if (budget.left <= 0) break;
          if (Date.now() > budget.deadlineAt) break;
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
        // Champions / Europa League: drop qualifying ties (see
        // isLeaguePhaseTsdbEvent) before they can pollute the
        // round — a round counts as fetched even if every event
        // in it was a qualifier, so a qualifier-only round never
        // retries forever.
        if (!isLeaguePhaseTsdbEvent(ev, league)) continue;
        const row = eventToFixture(ev, league);
        if (row) merged.set(row.id, row);
      }
    }
    if (onBatch) await onBatch();
  }
  return { rows: [...merged.values()], fetchedRounds };
}

// --- Layer 1b: football-data.org v4 (used when a key is configured) ---------

interface FdMatch {
  id: number;
  utcDate: string;
  matchday: number | null;
  status: string;
  stage: string;
  homeTeam: { name: string; crest?: string };
  awayTeam: { name: string; crest?: string };
  score: { fullTime: { home: number | null; away: number | null } };
}

async function collectFixturesFootballData(
  apiKey: string,
  league: LeagueConfig,
): Promise<FixtureInsert[]> {
  // One call returns the whole season for this competition — that is
  // what makes "complete in one refresh" possible. The free tier allows
  // 10 calls/minute; seven competitions, called sequentially with a
  // 1-second pause between them (the caller enforces the pause), stay
  // inside it. A transient failure (429 rate-limit or any 5xx) is
  // retried ONCE after an 8-second pause before the caller falls back
  // to TheSportsDB staging (Champions League included since
  // 2026-12-10 — its TSDB sweep is league-phase-only).
  const url = `https://api.football-data.org/v4/competitions/${league.fdCode}/matches?season=${seasonYear()}`;
  let data: { matches: FdMatch[] };
  try {
    data = await fetchJson<{ matches: FdMatch[] }>(url, { "X-Auth-Token": apiKey });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (!/\((429|5\d\d)\)/.test(msg)) throw e;
    await pause(8000);
    data = await fetchJson<{ matches: FdMatch[] }>(url, { "X-Auth-Token": apiKey });
  }
  const out: FixtureInsert[] = [];
  for (const m of data.matches ?? []) {
    // League phase only for the Champions League: knockout ties
    // (LAST_16, QUARTER_FINALS, …) are a different competition phase
    // and must not count toward the 144 league-phase fixtures.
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

// --- Layer 1c: API-Football fixtures (Champions League fallback,
// Europa League primary) -------------------------------------------
//
// Europa League: API-Football (id 3) is the primary source — the
// competition is not in football-data.org's free set. Champions
// League: when football-data.org returns nothing (or its data fails
// a critical check) for CL, API-Football's fixtures endpoint is the
// fallback source (before the TheSportsDB sweep, which is the
// fallback of last resort since 2026-12-10). The v3 response is
// mapped into the exact fixture shape the accuracy guards consume,
// with canonical team names; the round is the trailing number of
// the round label ("League Phase - 1" → 1).
// A suspended/empty account returns an empty response list, which
// reads as "no data" and leaves CL honestly "no_source".

interface AfFixtureRow {
  fixture: {
    id: number;
    date: string;
    status?: { short?: string };
    venue?: { name?: string | null } | null;
  };
  league?: { round?: string };
  teams: { home: { name: string }; away: { name: string } };
  goals: { home: number | null; away: number | null };
}

async function collectFixturesApiFootball(
  apiKey: string,
  league: LeagueConfig,
): Promise<FixtureInsert[]> {
  const data = await fetchJson<{ response: AfFixtureRow[] }>(
    `https://v3.football.api-sports.io/fixtures?league=${league.afLeagueId}&season=${seasonYear()}`,
    { "x-apisports-key": apiKey },
  );
  const out: FixtureInsert[] = [];
  for (const r of data.response ?? []) {
    // Champions League / Europa League: league phase only — knockout
    // ties are a different phase and must not count toward the 144
    // league-phase fixtures (mirrors the football-data.org stage
    // filter). API-Football returns the whole competition (224 rows
    // for Europa League incl. qualifying + knockouts), so this filter
    // is what makes the count come out at 144.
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

// --- Layer 2b: API-Football cross-check summary (when key configured) -------

interface CrossSummary {
  source: string;
  fixturesCount: number | null;
  teams: string[] | null;
  ok: boolean;
  note: string;
}

async function fetchApiFootballSummary(apiKey: string, league: LeagueConfig): Promise<CrossSummary> {
  try {
    const data = await fetchJson<{
      response: {
        fixture: { id: number };
        league?: { round?: string };
        teams: { home: { name: string }; away: { name: string } };
      }[];
    }>(`https://v3.football.api-sports.io/fixtures?league=${league.afLeagueId}&season=${seasonYear()}`, {
      "x-apisports-key": apiKey,
    });
    // Audit fix M1 (2026-12-10): the summary must count the SAME set
    // the collectors gather. API-Football returns the Champions
    // League's knockout ties as well as its league phase, while the
    // FD / AF collectors keep league phase only — counting all of
    // them here made check 9 disagree (and the league read
    // "degraded") even when the published data was exactly right.
    const allRows = data.response ?? [];
    const rows =
      league.id === "champions-league" || league.id === "europa-league"
        ? allRows.filter((r) => /^league phase/i.test(r.league?.round ?? ""))
        : allRows;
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

export function runAccuracyChecks(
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

  // 4 — unique teams, counted on NORMALISED keys (audit fix): a club
  // split across two display spellings used to total the right count
  // while check 7 caught it, leaving a misleading check-4 detail.
  const teamSet = new Set<string>();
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
    // Audit fix M14: this recomputes the table from the SAME fixture
    // results with the same code — it is self-consistency, not an
    // independent check. It can only catch a coding slip, never a
    // wrong source. The external cross-check is check 9.
    label: "Self-consistency — table recomputed from the same results matches",
    passed: crossBad.length === 0 && recomputed.length === standings.length,
    detail: crossBad.length === 0 ? `Recomputation from the same fixture results agrees on P/W/D/L/GF/GA/Pts for all ${league.teamCount} clubs (self-consistency only)` : `Disagrees on: ${crossBad.slice(0, 6).join(", ")}`,
    critical: true,
  });

  // 9 — external cross-check (API-Football) when configured; informational otherwise
  if (external && external.ok && external.fixturesCount != null) {
    const extTeams = new Set((external.teams ?? []).map((t) => normalizeTeam(t)));
    // Audit fix M1: compare the normalised team SETS, not just their
    // sizes — two different 36-club sets would "agree" on size alone.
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
    // API-Football returned no usable data (account suspended /
    // unreachable — the normal case while the replacement account is
    // sorted out). That is NOT a disagreement: the check is recorded
    // as passed, purely informational, so a league passing all eight
    // internal checks is "verified", never "degraded" for this. A
    // failing check 9 is only pushed above, when API-Football
    // actually returned data that disagrees with the primary.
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

// Light accuracy check (2026-12-10, lighter workload): counts ONLY —
// total fixtures (check 1), unique clubs (check 4) and standings rows
// (check 5) — run over a league's CACHED fixtures/standings when that
// league was NOT refreshed on this run (the other leagues in a
// per-league/rotating run, or a league skipped past the deadline).
// No fetch, no recompute, no official-set or table-maths pass: the
// full 9 checks run only for the league being refreshed. A light run
// is recorded with exactly these 3 checks (checks_total 3 makes it
// self-evidently light in the history) and crosscheck_source naming
// it as light. It only runs when the cached set is complete; an
// incomplete/empty cache is still staging, not something to verify.
export function runLightAccuracyChecks(
  fixtures: FixtureInsert[],
  standings: StandingInsert[],
  league: LeagueConfig,
): AccuracyCheck[] {
  const teamKeys = new Set<string>();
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

// Audit fix M8/M9 (2026-12-10): API-Football free tier is 100 calls/day.
// The cross-check summary is cached per league per day in settings, so
// repeat refreshes in one day never re-spend quota on it. Per-day call
// counters (api_calls_af_<date> / api_calls_fd_<date>) are the hard
// stop — once API-Football hits 90 calls in a day, no further AF calls
// are made until tomorrow. football-data.org has no daily cap (10/min,
// handled by the 1s pause between league calls), so its counter is
// observability only.
const AF_DAILY_LIMIT = 90;
function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}
async function getApiCallCount(db: Db, kind: "af" | "fd"): Promise<number> {
  const raw = await getSetting(db, `api_calls_${kind}_${todayKey()}`);
  return raw ? Number(raw) || 0 : 0;
}
async function bumpApiCallCount(db: Db, kind: "af" | "fd"): Promise<void> {
  const key = `api_calls_${kind}_${todayKey()}`;
  await setSetting(db, key, String((await getApiCallCount(db, kind)) + 1));
}
async function getCachedAfSummary(db: Db, league: LeagueConfig): Promise<CrossSummary | null> {
  try {
    const raw = await getSetting(db, `af_summary_${league.id}_${todayKey()}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CrossSummary;
    if (typeof parsed.fixturesCount !== "number" && parsed.fixturesCount !== null) return null;
    return parsed;
  } catch {
    return null;
  }
}
async function setCachedAfSummary(db: Db, league: LeagueConfig, summary: CrossSummary): Promise<void> {
  try {
    await setSetting(db, `af_summary_${league.id}_${todayKey()}`, JSON.stringify(summary));
  } catch { /* summary cache is best-effort */ }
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

// ---------------------------------------------------------------------------
// Podcast media scan — Phase 0 of refreshData, so it runs on the
// existing daily 06:00 Australia/Adelaide cron and on every manual /
// first-load refresh — but only on Mon/Wed/Fri scan days (2026-12-10,
// owner choice; isMediaScanDay gates it), no separate schedule. For
// every podcast show it re-reads the show's OWN official RSS feed and
// replaces the stored list with the feed's 3 newest episodes (newest in
// at the top, the oldest of the three drops off). A feed that fails or
// returns nothing keeps its last good stored list — a scan never
// empties a show. (The Watch / YouTube half of the old media scan was
// removed 2026-12-10, owner request — podcasts only now.)
// ---------------------------------------------------------------------------

// Show id → the show's own official RSS feed (the feed Apple Podcasts
// lists for the show; the same feeds verified for
// client/src/podcastEpisodes.ts). Cross-listed General entries share
// their base show's feed and are grouped at scan time so it fetches once.
const PODCAST_FEEDS: Record<string, string> = {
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

interface ScannedEpisode {
  title: string;
  dateIso: string;
  durationSecs: number;
  audioUrl: string;
}


function parseDurationSecs(raw: string): number {
  const s = raw.trim();
  if (!s) return 0;
  if (/^\d+$/.test(s)) return Number(s);
  const parts = s.split(":").map((p) => Number(p));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

// The feed's newest `limit` episodes, in feed order (newest first):
// title, publish date and duration exactly as the feed reports them,
// audio = the episode enclosure on the creator's own host.
export function parsePodcastEpisodes(xml: string, limit = MEDIA_ITEMS_PER_LIST): ScannedEpisode[] {
  const out: ScannedEpisode[] = [];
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
      dateIso,
      durationSecs: parseDurationSecs(tagText(block, "itunes:duration")),
      audioUrl,
    });
  }
  return out;
}

// Replace each show's stored list with its feed's newest 3 (2026-12-10). Returns the
// number of show lists updated; a failing feed keeps its last good list.
async function scanPodcastEpisodes(db: Db): Promise<number> {
  const byFeed = new Map<string, string[]>();
  for (const [showId, feedUrl] of Object.entries(PODCAST_FEEDS)) {
    const list = byFeed.get(feedUrl) ?? [];
    list.push(showId);
    byFeed.set(feedUrl, list);
  }
  const feeds = [...byFeed.entries()];
  let updated = 0;
  for (let i = 0; i < feeds.length; i += 6) {
    await Promise.all(
      feeds.slice(i, i + 6).map(async ([feedUrl, showIds]) => {
        try {
          const episodes = parsePodcastEpisodes(await fetchText(feedUrl));
          if (episodes.length === 0) return;
          for (const showId of showIds) {
            const stmts: BatchItem<"sqlite">[] = [
              db.delete(schema.podcastEpisodes).where(eq(schema.podcastEpisodes.showId, showId)),
            ];
            episodes.forEach((ep, position) => {
              stmts.push(
                db.insert(schema.podcastEpisodes).values({
                  showId, position, title: ep.title, dateIso: ep.dateIso,
                  durationSecs: ep.durationSecs, audioUrl: ep.audioUrl,
                }),
              );
            });
            await replaceAll(db, stmts);
            updated++;
          }
        } catch {
          // Feed unreachable — this show's last good list stays.
        }
      }),
    );
  }
  return updated;
}

// ---------------------------------------------------------------------------
// Indie Voices scan — the latest FREE post per independent writer
// (2026-12-10, owner request). Runs in Phase 0 of refreshData on the
// Mon/Wed/Fri media-scan days, plus on any full run while the table is
// still empty (first-run seed), so the section is never blank once a
// refresh has landed. Sources are Substack publications; each is read
// through the publication's OWN public archive API
// (<publication>/api/v1/archive?sort=new&limit=12 — verified live
// 2026-12-10 for all five), because that API is the only surface that
// states each post's audience explicitly: ONLY a post flagged
// audience "everyone" is free to read, and only those are stored.
// "only_paid" / "only_subscribers" / "founding" posts are skipped —
// a paywalled post never surfaces in the app. The headline is the
// post's own title, the snippet its own subtitle capped at 160 chars,
// the URL its canonical URL — all verbatim, nothing rewritten. A
// source whose fetch fails keeps its last good stored post.
// The Transfer Flow (the sixth launch source) has NO feed or archive
// API (thetransferflow.com/feed and /api both 404, verified
// 2026-12-10), so it is deliberately absent here: its card in the app
// links out to the publication with no headline, per the owner's
// no-invented-text rule.
// ---------------------------------------------------------------------------

const INDIE_ARCHIVE_URLS: Record<string, string> = {
  "grace-on-football": "https://www.graceonfootball.com/api/v1/archive?sort=new&limit=12",
  "expecting-goals": "https://www.expectinggoals.com/api/v1/archive?sort=new&limit=12",
  "original-football": "https://originalfootball.substack.com/api/v1/archive?sort=new&limit=12",
  "la-liga-and-beyond": "https://jordthomas15.substack.com/api/v1/archive?sort=new&limit=12",
  bundesletter: "https://bundesletter.substack.com/api/v1/archive?sort=new&limit=12",
};

interface ScannedIndiePost {
  headline: string;
  snippet: string;
  url: string;
  publishedAt: number; // epoch ms
}

// The newest free (audience "everyone") post in an archive API
// response, or null when the response holds none. Snippet = the
// post's own subtitle, hard-capped at 160 characters (the same
// headline + short-snippet + link-out model as News).
export function parseIndiePost(jsonText: string): ScannedIndiePost | null {
  let data: unknown;
  try {
    data = JSON.parse(jsonText);
  } catch {
    return null;
  }
  const posts = (data as { posts?: unknown })?.posts;
  if (!Array.isArray(posts)) return null;
  for (const raw of posts) {
    const p = raw as {
      audience?: unknown;
      title?: unknown;
      subtitle?: unknown;
      canonical_url?: unknown;
      post_date?: unknown;
    };
    if (p?.audience !== "everyone") continue;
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

// Replace each source's stored post with its archive's newest free
// post. Returns the number of sources updated; a failing source keeps
// its last good post, and a source with no free post in its latest 12
// keeps whatever it had (the app then shows its link-out card).
async function scanIndiePosts(db: Db): Promise<number> {
  let updated = 0;
  for (const [sourceId, archiveUrl] of Object.entries(INDIE_ARCHIVE_URLS)) {
    try {
      const post = parseIndiePost(await fetchText(archiveUrl));
      if (!post) continue;
      await replaceAll(db, [
        db.delete(schema.indiePosts).where(eq(schema.indiePosts.sourceId, sourceId)),
        db.insert(schema.indiePosts).values({
          sourceId,
          headline: post.headline,
          snippet: post.snippet,
          url: post.url,
          publishedAt: post.publishedAt,
        }),
      ]);
      updated++;
    } catch {
      // Source unreachable — its last good stored post stays.
    }
  }
  return updated;
}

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
  league: z.string(),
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
  // Phase 3 media scan: how many podcast show lists were replaced
  // with the feed's newest 3 on this run.
  media_podcasts: z.number(),
  // Indie Voices scan: how many sources' latest free post was
  // replaced on this run.
  indie_posts: z.number(),
  refreshed_at: z.string(),
  accuracy_status: z.string(),
  checks_passed: z.number(),
  checks_total: z.number(),
  blocked: z.boolean(),
  primary_source: z.string(),
  // Per-league fixture/standings counts from the published cache, so
  // a refresh summary shows verifiably which leagues actually loaded.
  leagues: z.array(
    z.object({
      league: z.string(),
      fixtures: z.number(),
      standings: z.number(),
      status: z.string(),
      // Lighter workload (2026-12-10): true when this league's status
      // came from a counts-only light check of its cached data, not
      // from a full 9-check refresh.
      light_check: z.boolean().optional(),
    }),
  ),
});

const accuracyResponse = z.object({
  status: z.string(),
  is_stale: z.boolean(),
  last_verified_at: z.string().nullable(),
  last_attempt_at: z.string().nullable(),
  // M9: when the last full refresh actually completed (the stamp the
  // client gates its on-open auto-refresh on).
  last_full_refresh_at: z.string().nullable(),
  // M14: "internal" = verified on internal checks only (recomputed
  // table + official set); "external" = API-Football actually returned
  // data that agreed. Check 8 is self-consistency, not an external check.
  verification_level: z.string(),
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
    league: r.league,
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

const leagueArg = z.enum(["premier-league", "champions-league", "europa-league", "la-liga", "serie-a", "bundesliga", "ligue-1", "primeira-liga"]).optional();




// ---------------------------------------------------------------------------
// The refresh engine behind refreshData and refreshScheduled. One
// implementation, three call shapes: a full refresh (no league —
// every league fetched and checked), a manual per-league refresh
// ({ league } — that league only, fixtures/standings only), and
// the daily scheduled rotation (refreshScheduled passes the day's
// league with scheduledMode set — Phase 1 targets that league
// while the media scan and news/transfers phases still run).
// ---------------------------------------------------------------------------

async function runRefresh(
  ctx: Ctx,
  leagueArgInput: string,
  scheduledMode = false,
): Promise<z.infer<typeof refreshResponse>> {
      const db = getDb(ctx);
      const season = currentSeason();
      const startedAt = new Date().toISOString();
      const nowIso = startedAt;
      // Per-league refresh (2026-12-10): { league } refreshes ONE
      // league only — its source fetch, accuracy checks and publish
      // — well inside any sync cap. The lock is deliberately the
      // SAME global lock: per-league runs are short, so contention
      // is low, and a global lock means a per-league run can never
      // race a full refresh (or another per-league run for the same
      // league) on the shared cache. Media scan and news/transfers
      // NEVER run here — they belong to the full refresh only.
      // last_full_refresh_at is NOT stamped either: the client gates
      // its on-open auto-refresh on that stamp, and a per-league run
      // is not a full refresh. Unknown league ids throw before the
      // lock is ever taken.
      const leagueArg = leagueArgInput;
      const perLeague = leagueArg !== "";
      const targetLeague = perLeague ? (LEAGUES.find((l) => l.id === leagueArg) ?? null) : null;
      if (perLeague && !targetLeague) throw new Error(`Unknown league: ${leagueArg}`);
      const targetLeagues: LeagueConfig[] = perLeague && targetLeague ? [targetLeague] : LEAGUES;
      // Scheduled rotation mode (refreshScheduled, 2026-12-10):
      // Phase 1 targets ONE league — the day's rotation league,
      // full fetch + full 9 checks, the other seven get the
      // counts-only light check below — but the run still carries
      // the full-refresh phases (the Mon/Wed/Fri media scan and
      // Phase 2 news/transfers) and stamps last_full_refresh_at,
      // because on this runtime the daily scheduled run is the
      // only scheduled carrier for them (the Netlify export
      // splits them onto their own scheduled twins). A manual
      // per-league refresh ({ league }) stays fixtures-only.
      const fullPhases = !perLeague || scheduledMode;
      // Refresh lock — a second full refresh must never run while one
      // is in flight: overlapping refreshes racing on the shared cache
      // were the root cause of leagues being counted in one run's
      // summary and then clobbered by another run's writes. The lock
      // is a settings key holding the last-heartbeat instant (epoch
      // ms). Audit fix M5 (2026-12-10): the TTL is 600s — above the
      // worst-case sweep (200 budgeted rounds under the 300s sweep
      // deadline, plus news/transfers) — and the running refresh
      // RENEWS the heartbeat at the top of every league iteration, so
      // a long legitimate run is never mistaken for a dead one; a
      // lock whose heartbeat is older than the TTL is expired and may
      // be taken over (a killed run never wedges the app). The lock is
      // released in a finally block, so a throw anywhere in the body
      // can never leak it. Mirrors the refresh-lock.json Blobs lock in
      // netlify/functions/refresh.js.
      const REFRESH_LOCK_TTL_MS = 600_000;
      // Audit fix M2 (2026-12-10): the lock value carries an owner
      // token ("<epoch ms>:<random>") so release is owner-checked — a
      // late-finishing run can never delete a NEWER run's lock, and a
      // takeover is visible in the settings (last_refresh_lock_owner).
      // The heartbeat renewal below re-stamps the same token.
      const lockToken = Math.random().toString(36).slice(2, 10);
      const lockValue = () => `${Date.now()}:${lockToken}`;
      const releaseRefreshLock = async () => {
        try {
          const current = await getSetting(db, "refresh_lock_started_at");
          if (current && current.endsWith(`:${lockToken}`)) {
            await db.delete(schema.settings).where(eq(schema.settings.key, "refresh_lock_started_at"));
          }
        } catch { /* lock cleanup is best-effort; expiry covers it */ }
      };
      const lockRaw = await getSetting(db, "refresh_lock_started_at");
      const lockStarted = lockRaw ? Number(lockRaw.split(":")[0]) : Number.NaN;
      if (Number.isFinite(lockStarted) && Date.now() - lockStarted < REFRESH_LOCK_TTL_MS) {
        // M2: a second run observed the lock — record the contention
        // (diagnostic only; the in-flight run still publishes).
        try { await setSetting(db, "last_refresh_lock_contention", nowIso); } catch { /* best-effort */ }
        const [aRows, fRowsAll, sRows, tnRows0, ruRows0, coRows0] = await Promise.all([
          db.select().from(schema.articles),
          db.select().from(schema.fixtures),
          db.select().from(schema.standings),
          db.select().from(schema.transferNews),
          db.select().from(schema.rumours),
          db.select().from(schema.completedTransfers),
        ]);
        const fRows = fRowsAll.filter(
          (r) => !r.league.startsWith("staging:") && r.league !== "championship",
        );
        return {
          ok: true,
          articles: aRows.length,
          fixtures: fRows.length,
          standings: sRows.length,
          transfer_news: tnRows0.length,
          rumours: ruRows0.length,
          completed: coRows0.length,
          media_podcasts: 0,
          indie_posts: 0,
          refreshed_at: new Date(lockStarted).toISOString(),
          accuracy_status: "already_running",
          checks_passed: 0,
          checks_total: 0,
          blocked: false,
          primary_source: (await getSetting(db, "primary_source")) ?? "TheSportsDB (working primary)",
          leagues: LEAGUES.map((league) => ({
            league: league.id,
            fixtures: fRows.filter((r) => r.league === league.id).length,
            standings: sRows.filter((r) => r.league === league.id).length,
            status: "already_running",
          })),
        };
      }
      await setSetting(db, "refresh_lock_started_at", lockValue());
      await setSetting(db, "last_refresh_lock_owner", lockToken);
      await setSetting(db, "last_attempt_at", nowIso);
      // Everything below runs under try/finally (audit fix M5): the
      // refresh lock is released however the body ends — success,
      // the all-sources-empty throw, or an unexpected error.
      try {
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
      // Purge non-English readable content (2026-12-10, English-only):
      // Notícias ao Minuto (Portuguese) rows cached before the source
      // was dropped, and the stored episodes of kicker meets DAZN
      // (German), removed from the podcast library the same day.
      try {
        await db.delete(schema.articles).where(eq(schema.articles.source, "Notícias ao Minuto"));
        await db.delete(schema.transferNews).where(eq(schema.transferNews.source, "Notícias ao Minuto"));
        await db.delete(schema.rumours).where(eq(schema.rumours.reportedBy, "Notícias ao Minuto"));
        await db.delete(schema.podcastEpisodes).where(eq(schema.podcastEpisodes.showId, "kicker-meets-dazn"));
      } catch { /* tables may be empty on first run */ }

      const { fd: fdKey, af: afKey } = await configuredKeys(db);

      // Single-write publishing — the fix for the read-modify-write
      // race that lost whole leagues between the refresh summary and
      // the live cache. Nothing is written per league any more:
      // Phase 1 accumulates every league's fixtures/standings in
      // memory and flushLeaguePublishes writes them in ONE batch at
      // the end of the phase; Phase 2 does the same for news and
      // transfers. If this invocation is killed mid-phase, the old
      // cache stays completely untouched. The summary counts below
      // come from these in-memory counts (seeded once from the cache
      // at refresh start, updated on every staged publish), never
      // from re-reading the store after the write.
      const countByLeague = (rows: { league: string }[]) => {
        const m = new Map<string, number>();
        for (const r of rows) m.set(r.league, (m.get(r.league) ?? 0) + 1);
        return m;
      };
      const [initArticles, initFixturesAll, initStandings, initTn, initRu, initCo] = await Promise.all([
        db.select().from(schema.articles),
        db.select().from(schema.fixtures),
        db.select().from(schema.standings),
        db.select().from(schema.transferNews),
        db.select().from(schema.rumours),
        db.select().from(schema.completedTransfers),
      ]);
      const fixtureCounts = countByLeague(
        initFixturesAll.filter((r) => !r.league.startsWith("staging:") && r.league !== "championship"),
      );
      const standingCounts = countByLeague(initStandings);
      const articleCounts = countByLeague(initArticles);
      const tnCounts = countByLeague(initTn);
      const ruCounts = countByLeague(initRu);
      const coCounts = countByLeague(initCo);
      const totalOf = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);

      const pendingLeaguePublishes: { league: LeagueConfig; fixtures: FixtureInsert[]; standings: StandingInsert[] }[] = [];
      // Lighter workload (2026-12-10): results hashes for leagues whose
      // table was freshly computed on this run — flushLeaguePublishes
      // stores them with the publish, so the next run's standings-reuse
      // gate can tell whether any result changed. A league whose table
      // was reused gets no entry here (its stored hash already matches).
      const resultsHashByLeague = new Map<string, string>();
      // Audit fix M3 (2026-12-10): a verified/degraded run must only
      // be RECORDED after its data has actually been published — the
      // old code recorded the run (and the PL verified settings)
      // inside the loop, before flushLeaguePublishes, so a kill
      // between the two left accuracy saying "verified" for data
      // that was never published. Verified runs accumulate here and
      // are recorded in the loop right after the single Phase 1
      // write below. (no_source / loading / blocked runs record
      // nothing publishable, so they still record inline.)
      const pendingRuns: {
        status: string;
        primarySource: string;
        crosscheckSource: string;
        fixtures: FixtureInsert[];
        standings: StandingInsert[];
        checks: AccuracyCheck[];
        league: LeagueConfig;
        primaryError: string;
      }[] = [];
      const stageLeaguePublish = (league: LeagueConfig, fixtures: FixtureInsert[], standings: StandingInsert[]) => {
        pendingLeaguePublishes.push({ league, fixtures, standings });
        if (fixtures.length > 0) fixtureCounts.set(league.id, fixtures.length);
        if (standings.length > 0) standingCounts.set(league.id, standings.length);
      };
      const flushLeaguePublishes = async () => {
        if (pendingLeaguePublishes.length === 0) return;
        const stmts: BatchItem<"sqlite">[] = [];
        for (const p of pendingLeaguePublishes) {
          // Staging for this league is cleared in the same write,
          // before its inserts: staged rows share event ids (the
          // table's primary key) with the rows about to be published.
          stmts.push(db.delete(schema.fixtures).where(eq(schema.fixtures.league, `staging:${p.league.id}`)));
          if (p.fixtures.length > 0) {
            stmts.push(db.delete(schema.fixtures).where(eq(schema.fixtures.league, p.league.id)));
            for (const f of p.fixtures) stmts.push(db.insert(schema.fixtures).values(f));
          }
          if (p.standings.length > 0) {
            stmts.push(db.delete(schema.standings).where(eq(schema.standings.league, p.league.id)));
            for (const st of p.standings) stmts.push(db.insert(schema.standings).values(st));
          }
        }
        await replaceAll(db, stmts);
        for (const p of pendingLeaguePublishes) {
          const freshHash = resultsHashByLeague.get(p.league.id);
          if (freshHash) await setSetting(db, `results_hash_${p.league.id}`, freshHash);
          if (p.fixtures.length > 0) {
            await setSetting(db, `fixtures_updated_${p.league.id}`, nowIso);
            if (p.league.id === "premier-league") await setSetting(db, "fixtures_updated", nowIso);
          }
          if (p.standings.length > 0) {
            await setSetting(db, `standings_updated_${p.league.id}`, nowIso);
            if (p.league.id === "premier-league") await setSetting(db, "standings_updated", nowIso);
          }
        }
        pendingLeaguePublishes.length = 0;
      };

      const pendingNews: { league: LeagueConfig; items: RawArticle[] }[] = [];
      const pendingTransfers: {
        league: LeagueConfig;
        transferNews: RawArticle[];
        rumourItems: RumourItem[];
        completedDeals: CompletedDeal[];
      }[] = [];
      const flushNewsAndTransfers = async () => {
        if (pendingNews.length === 0 && pendingTransfers.length === 0) return;
        const stmts: BatchItem<"sqlite">[] = [];
        for (const p of pendingNews) {
          stmts.push(db.delete(schema.articles).where(eq(schema.articles.league, p.league.id)));
          for (const a of p.items) {
            stmts.push(
              db.insert(schema.articles).values({
                league: p.league.id, id: `${p.league.id}:${a.url}`, headline: a.headline,
                snippet: a.snippet, source: a.source, url: a.url, publishedAt: a.publishedAt,
              }),
            );
          }
        }
        for (const p of pendingTransfers) {
          if (p.transferNews.length > 0) {
            stmts.push(db.delete(schema.transferNews).where(eq(schema.transferNews.league, p.league.id)));
            for (const a of p.transferNews) {
              stmts.push(db.insert(schema.transferNews).values({
                league: p.league.id, id: `${p.league.id}:${a.url}`, headline: a.headline, snippet: a.snippet,
                source: a.source, url: a.url, publishedAt: a.publishedAt,
              }));
            }
          }
          if (p.rumourItems.length > 0) {
            stmts.push(db.delete(schema.rumours).where(eq(schema.rumours.league, p.league.id)));
            for (const a of p.rumourItems) {
              stmts.push(db.insert(schema.rumours).values({
                league: p.league.id, id: `${p.league.id}:${a.url}`, headline: a.headline, snippet: a.snippet,
                source: a.source, reportedBy: a.reportedBy, url: a.url, publishedAt: a.publishedAt,
              }));
            }
          }
          if (p.completedDeals.length > 0) {
            stmts.push(db.delete(schema.completedTransfers).where(eq(schema.completedTransfers.league, p.league.id)));
            for (const d of p.completedDeals) {
              stmts.push(db.insert(schema.completedTransfers).values({
                league: p.league.id,
                id: `${p.league.id}:${d.player}|${d.fromClub}|${d.toClub}|${d.dealDate}`,
                player: d.player, fromClub: d.fromClub, toClub: d.toClub, fee: d.fee,
                dealDate: d.dealDate, dealDateIso: d.dealDateIso, sourceUrl: d.sourceUrl,
              }));
            }
          }
        }
        if (stmts.length > 0) await replaceAll(db, stmts);
        for (const p of pendingNews) {
          articleCounts.set(p.league.id, p.items.length);
          await setSetting(db, `news_updated_${p.league.id}`, nowIso);
          await setSetting(db, "news_updated", nowIso);
        }
        for (const p of pendingTransfers) {
          let changed = false;
          if (p.transferNews.length > 0) { tnCounts.set(p.league.id, p.transferNews.length); changed = true; }
          if (p.rumourItems.length > 0) { ruCounts.set(p.league.id, p.rumourItems.length); changed = true; }
          if (p.completedDeals.length > 0) { coCounts.set(p.league.id, p.completedDeals.length); changed = true; }
          if (changed) {
            await setSetting(db, `transfers_updated_${p.league.id}`, nowIso);
            await setSetting(db, "transfers_updated", nowIso);
          }
        }
        pendingNews.length = 0;
        pendingTransfers.length = 0;
      };

      // One shared budget of TheSportsDB round requests for the whole
      // refresh (see the sweeping notes above collectFixtures helpers).
      // Sweep deadline (audit fix C3): five minutes for the whole
      // refresh's round sweeping — far above the normal ~0.7s/round
      // pace, but a hard stop if a source starts answering slowly.
      const roundBudget: RoundBudget = { left: 200, deadlineAt: Date.now() + 300_000 };
      const loadFixturesFor = async (key: string): Promise<FixtureInsert[]> => {
        const rows = await db.select().from(schema.fixtures).where(eq(schema.fixtures.league, key));
        // Canonicalise on load: rows cached by older builds can carry a
        // legacy spelling ("Brighton and Hove Albion") while fresh fetches
        // canonicalise to the display name ("Brighton"). Without this the
        // merge splits one club into two and the guards block the league.
        return rows.map((r) => ({
          league: r.league, id: r.id, round: r.round,
          homeTeam: canonicalTeamName(r.homeTeam), awayTeam: canonicalTeamName(r.awayTeam),
          homeBadge: r.homeBadge, awayBadge: r.awayBadge, kickoffUtc: r.kickoffUtc,
          venue: r.venue, homeScore: r.homeScore, awayScore: r.awayScore,
        }));
      };
      // Cached standings for one league, from the pre-run snapshot
      // (initStandings) — the table as published by the last run,
      // used by the standings-reuse gate and the light checks.
      const cachedStandingsFor = (leagueId: string): StandingInsert[] =>
        initStandings
          .filter((r) => r.league === leagueId)
          .map((r) => ({
            league: r.league, team: r.team, rank: r.rank, badge: r.badge,
            played: r.played, won: r.won, drawn: r.drawn, lost: r.lost,
            goalsFor: r.goalsFor, goalsAgainst: r.goalsAgainst,
            goalDifference: r.goalDifference, points: r.points,
            form: r.form, zone: r.zone,
          }));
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
      // TheSportsDB collection for one league, used both as the
      // working primary (no football-data.org key / FD returned
      // nothing) and as the fallback when football-data.org data
      // fails a critical accuracy check. A complete published cache
      // only re-fetches its live rounds; an incomplete league keeps
      // accumulating in staging and reports `staged` until a complete
      // set exists.
      // Audit fix C4 (2026-12-10): if live rounds were due but EVERY
      // live fetch failed (a network blip), the intact published rows
      // are returned with liveRefreshFailed set — the checks then run
      // on the published set and pass, and the run records a
      // live_refresh_failed note. Returning [] here used to mark a
      // perfectly good league blocked/stale for a transient fetch
      // failure. An empty result is only critical when there is no
      // published cache at all (the staging path below).
      const collectViaTsdb = async (
        league: LeagueConfig,
      ): Promise<{
        rows: FixtureInsert[];
        staged: boolean;
        fromStaging: boolean;
        liveRefreshFailed: boolean;
      }> => {
        const published = await loadFixturesFor(league.id);
        if (isCompleteSet(published, league)) {
          const live = liveRoundsFor(published);
          const res = await sweepRounds(league, season, published, live, roundBudget).catch(
            () => ({ rows: published, fetchedRounds: 0 }),
          );
          if (live.length > 0 && res.fetchedRounds === 0) {
            return { rows: published, staged: false, fromStaging: false, liveRefreshFailed: true };
          }
          return { rows: res.rows, staged: false, fromStaging: false, liveRefreshFailed: false };
        }
        const stagingRows = await loadFixturesFor(`staging:${league.id}`);
        const base = stagingRows.map((f) => ({ ...f, league: league.id }));
        const res = await sweepRounds(
          league, season, base, missingRoundsFor(base, league), roundBudget,
        ).catch(() => ({ rows: base, fetchedRounds: 0 }));
        await persistStaging(league, res.rows);
        if (isCompleteSet(res.rows, league)) {
          return { rows: res.rows, staged: false, fromStaging: true, liveRefreshFailed: false };
        }
        return { rows: res.rows, staged: true, fromStaging: false, liveRefreshFailed: false };
      };
      const standingsOf = (rows: FixtureInsert[], league: LeagueConfig): StandingInsert[] =>
        computeStandings(
          rows.map((f) => ({
            homeTeam: f.homeTeam, awayTeam: f.awayTeam,
            homeBadge: f.homeBadge ?? "", awayBadge: f.awayBadge ?? "",
            kickoffUtc: f.kickoffUtc, homeScore: f.homeScore ?? null, awayScore: f.awayScore ?? null,
          })),
          league,
        );

      let anyBlocked = false;
      let anyData = false;
      let newsPublished = false;
      let plStatus = "verified";
      let plChecksPassed = 0;
      let plChecksTotal = 0;
      let plPrimary = "TheSportsDB (working primary)";

      // Per-league Phase 1 outcome, reported in the refresh summary
      // so it is verifiable which leagues actually loaded.
      const leagueStatus = new Map<string, string>();
      // Per-league mode: the summary's accuracy fields describe the
      // TARGET league (not the Premier League, which this run never
      // touched). noteTargetOutcome is called at every branch that
      // settles a league, so a per-league summary's accuracy_status /
      // checks / primary_source are that league's own verdict.
      const noteTargetOutcome = (
        league: LeagueConfig,
        status: string,
        checksPassed: number,
        checksTotal: number,
        primary: string,
      ) => {
        if (targetLeague && league.id === targetLeague.id) {
          plStatus = status;
          plChecksPassed = checksPassed;
          plChecksTotal = checksTotal;
          plPrimary = primary;
        }
      };

      // ----------------------------------------------------------------
      // Phase 0 — podcast media scan, FIRST: the rolling 3 latest
      // episodes for every podcast show, straight from each creator's
      // own feed — 3, not 5, since 2026-12-10 (owner choice). It is
      // quick (small feed files, chunked) and independent of the
      // league guards, and running it first means a long league sweep
      // can never starve it — the Mon/Wed/Fri scan always lands. Full
      // and scheduled-rotation runs only, and only on a media scan
      // day (Mon/Wed/Fri, Adelaide): a manual per-league run never
      // scans media — the scan's ~27 feeds would eat the league's
      // window.
      // ----------------------------------------------------------------
      let mediaPodcasts = 0;
      if (fullPhases && isMediaScanDay(new Date(nowIso))) {
      /* Heartbeat before the media scan (2026-12-10 stuck-lock fix):
         the scan fetches ~27 feeds and can run for minutes with no
         per-league heartbeat in between — renew here so a long scan
         is never mistaken for a dead run. (The Netlify lock had the
         same shape of problem compounded by a broken release; the
         Muse release was already owner-based and correct.) */
      await setSetting(db, "refresh_lock_started_at", lockValue());
      try {
        mediaPodcasts = await scanPodcastEpisodes(db);
        if (mediaPodcasts > 0) {
          await setSetting(db, "media_podcasts_updated", nowIso);
        }
      } catch {
        // Media scan is best-effort; stored lists stay as they were.
      }
      }

      // Indie Voices scan — the latest FREE post per independent
      // writer (see scanIndiePosts). Same Mon/Wed/Fri gate as the
      // podcast scan, plus a first-run seed: while the indie table is
      // empty, any full run scans, so the section fills on the first
      // refresh after launch whatever weekday that is, then settles
      // into the Mon/Wed/Fri cadence.
      let indiePostsUpdated = 0;
      if (fullPhases) {
        const indieEmpty =
          (await db.select().from(schema.indiePosts)).length === 0;
        if (isMediaScanDay(new Date(nowIso)) || indieEmpty) {
          await setSetting(db, "refresh_lock_started_at", lockValue());
          try {
            indiePostsUpdated = await scanIndiePosts(db);
            if (indiePostsUpdated > 0) {
              await setSetting(db, "indie_posts_updated", nowIso);
            }
          } catch {
            // Best-effort, as above.
          }
        }
      }

      // ----------------------------------------------------------------
      // Phase 1 — fixtures + standings for the target leagues FIRST
      // (all eight in a full refresh, one in a per-league refresh).
      // One league at a time, each in its own try/catch so one league
      // failing never aborts the others. Passing leagues are STAGED
      // in memory (stageLeaguePublish) and written in a single batch
      // by flushLeaguePublishes after the loop — never written per
      // league. News and transfers are NOT touched here — their slow
      // fetches used to run inside this loop and starved the later
      // leagues; they run in Phase 2.
      // ----------------------------------------------------------------
      let fdCallMade = false;
      for (const league of targetLeagues) {
        try {
          // Lock heartbeat (audit fix M5): renew at every league so
          // a long run's lock never looks expired mid-flight. The
          // owner token is preserved (M2) so a takeover stays visible.
          await setSetting(db, "refresh_lock_started_at", lockValue());
          // Layer 1 — primary fetch. football-data.org covers seven of
          // the eight competitions on its free tier (PL, PD, SA, BL1,
          // FL1, PPL, CL); Europa League is API-Football primary.
          // every league otherwise runs on TheSportsDB round-by-round
          // (the working primary), recorded honestly. Champions
          // League and Europa League both have TheSportsDB coverage
          // (4480 / 4481) since 2026-12-10, so their fallback after
          // API-Football is the TSDB sweep, not "no_source".
          let primarySource = "TheSportsDB (working primary)";
          let fixtures: FixtureInsert[] = [];
          let primaryError = "";
          // Europa League has no football-data.org code (not in the
          // free 12) — it goes straight to the API-Football attempt
          // below; the FD call is skipped, not attempted and failed.
          if (fdKey && league.fdCode) {
            // Free tier is 10 calls/minute: a 1-second pause between
            // league calls keeps a seven-league run inside it (the
            // per-call 429/5xx retry lives in the collector).
            if (fdCallMade) await pause(1000);
            fdCallMade = true;
            try {
              await bumpApiCallCount(db, "fd");
              fixtures = await collectFixturesFootballData(fdKey, league);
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
          // Europa League primary / Champions League fallback
          // (2026-12-10): API-Football is tried BEFORE the TSDB
          // sweep — it is EL's designated primary, and CL's
          // fallback when football-data.org returns nothing. A
          // suspended account returns nothing (or throws), and the
          // sweep below is the fallback; the daily AF cap still
          // applies, so a capped-out day also falls through to the
          // sweep instead of burning quota.
          if (
            fixtures.length === 0 &&
            (league.id === "europa-league" || league.id === "champions-league") &&
            afKey &&
            (await getApiCallCount(db, "af")) < AF_DAILY_LIMIT
          ) {
            try {
              const afFixtures = await collectFixturesApiFootball(afKey, league);
              await bumpApiCallCount(db, "af");
              if (afFixtures.length > 0) {
                fixtures = afFixtures;
                primarySource =
                  league.id === "europa-league"
                    ? "API-Football"
                    : "API-Football (fallback — football-data.org unavailable)";
              }
            } catch { /* AF unavailable — TSDB sweep below */ }
          }
          // `noSource` means this competition has no usable source at
          // all right now (every source tried returned nothing) —
          // there is no data to verify, so this is a structural gap,
          // not a failure.
          let noSource = false;
          let usedTsdb = false;
          if (fixtures.length === 0 && league.tsdbId) {
            const tsdb = await collectViaTsdb(league);
            fixtures = tsdb.rows;
            staged = tsdb.staged;
            fromStaging = tsdb.fromStaging;
            usedTsdb = true;
            if (tsdb.liveRefreshFailed) {
              // C4: the published set is being re-verified as-is —
              // record the blip so it is never mistaken for a
              // verification failure.
              await setSetting(db, `live_refresh_failed_${league.id}`, nowIso);
              await setSetting(
                db,
                `primary_note_${league.id}`,
                "live_refresh_failed — live-round fetch failed; the intact published cache was re-verified and kept",
              );
            }
            if (fdKey) {
              primarySource = "TheSportsDB (fallback — football-data.org unavailable)";
            }
          } else if (fixtures.length === 0 && !league.tsdbId) {
            // Last-resort branch for a competition with no TSDB id
            // (none of the eight right now — CL and EL both have one
            // since 2026-12-10): API-Football fixtures when
            // football-data.org returned nothing. A suspended/empty
            // API-Football account returns no rows, and the league
            // then stays honestly "no_source".
            if (afKey) {
              try {
                const afFixtures = await collectFixturesApiFootball(afKey, league);
                await bumpApiCallCount(db, "af");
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

          // Safety net: every source tried and nothing came back —
          // that is "no_source", never "blocked". (With a TSDB id
          // this is normally unreachable: an empty TSDB sweep
          // reports "loading" via `staged` above. It closes the old
          // hole where a league with no AF key recorded "blocked"
          // for having no data at all.)
          if (fixtures.length === 0 && !staged && !noSource) {
            noSource = true;
            if (!primaryError) {
              primaryError = "Every source returned nothing for this competition";
            }
          }

          // Standings recompute gate (2026-12-10, lighter workload):
          // the table depends only on played results. When this
          // league's results hash matches the stored one AND the
          // cached table has the right row count with sound per-row
          // maths, the published table is reused as-is instead of
          // recomputed — nothing about it can have changed. The hash
          // is stored with the publish (flushLeaguePublishes, via
          // resultsHashByLeague). A reused table is still verified by
          // the full checks: check 8 recomputes from the fixtures and
          // compares, so a stale or wrong cached table fails closed.
          let standings: StandingInsert[] = [];
          let standingsReused = false;
          if (fixtures.length > 0) {
            const newHash = resultsHash(fixtures);
            const cachedTable = cachedStandingsFor(league.id);
            const prevHash = await getSetting(db, `results_hash_${league.id}`);
            const cachedTableSound =
              cachedTable.length === league.teamCount &&
              cachedTable.every(
                (s) =>
                  s.points === 3 * s.won + s.drawn &&
                  s.played === s.won + s.drawn + s.lost &&
                  s.goalDifference === s.goalsFor - s.goalsAgainst,
              );
            if (prevHash === newHash && cachedTableSound) {
              standings = cachedTable;
              standingsReused = true;
            } else {
              standings = standingsOf(fixtures, league);
            }
          }

          // Layers 3 + 4 — official club set and fail-closed guards, per
          // league. The publish decision uses the internal checks only:
          // the API-Football cross-check is advisory (critical: false)
          // and runs AFTER the publish decision, below, so it can never
          // delay a league's publish.
          let checks = fixtures.length > 0 ? runAccuracyChecks(fixtures, standings, league, null) : [];
          let criticalFailed = fixtures.length === 0 || checks.some((c) => c.critical && !c.passed);
          if (fixtures.length > 0) anyData = true;

          // Fallback after a check failure: football-data.org data
          // that fails a critical check is NOT simply discarded. A
          // league with TSDB coverage falls back to the TheSportsDB
          // staging/sweep for that league (Champions League included
          // since 2026-12-10 — its TSDB sweep is league-phase-only);
          // a league with no TSDB id falls back to API-Football
          // fixtures. The FD failure reason is recorded (settings
          // primary_note_<league>, and an informational check on the
          // run when the fallback also fails) — never dropped silently.
          if (criticalFailed && fixtures.length > 0 && primarySource === "Football-Data.org") {
            const fdFailure = checks
              .filter((c) => c.critical && !c.passed)
              .map((c) => `${c.label}: ${c.detail}`)
              .join(" | ");
            await setSetting(db, `primary_note_${league.id}`, `football-data.org failed checks — ${fdFailure}`);
            if (league.id === "premier-league") {
              await setSetting(db, "primary_note", `football-data.org failed checks — ${fdFailure}`);
            }
            let recovered = false;
            if (league.tsdbId && !usedTsdb) {
              const tsdb = await collectViaTsdb(league);
              usedTsdb = true;
              if (tsdb.liveRefreshFailed) {
                await setSetting(db, `live_refresh_failed_${league.id}`, nowIso);
              }
              if (tsdb.staged) {
                // The fallback sweep is still accumulating: the
                // league reads as "loading" with the staged set, and
                // the FD failure stays on record above.
                fixtures = tsdb.rows;
                staged = true;
                fromStaging = false;
                standings = fixtures.length > 0 ? standingsOf(fixtures, league) : [];
                standingsReused = false;
                checks = fixtures.length > 0 ? runAccuracyChecks(fixtures, standings, league, null) : [];
                criticalFailed = false;
                recovered = true;
                primarySource = "TheSportsDB (fallback — football-data.org failed accuracy checks)";
              } else if (tsdb.rows.length > 0) {
                fromStaging = tsdb.fromStaging;
                const tsdbStandings = standingsOf(tsdb.rows, league);
                const tsdbChecks = runAccuracyChecks(tsdb.rows, tsdbStandings, league, null);
                if (!tsdbChecks.some((c) => c.critical && !c.passed)) {
                  fixtures = tsdb.rows;
                  standings = tsdbStandings;
                  standingsReused = false;
                  checks = tsdbChecks;
                  criticalFailed = false;
                  recovered = true;
                  fromStaging = tsdb.fromStaging;
                  primarySource = "TheSportsDB (fallback — football-data.org failed accuracy checks)";
                }
              }
            } else if (!league.tsdbId && afKey) {
              try {
                const afFixtures = await collectFixturesApiFootball(afKey, league);
                await bumpApiCallCount(db, "af");
                if (afFixtures.length > 0) {
                  const afStandings = standingsOf(afFixtures, league);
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
            // Structural gap, not a data failure: record it honestly as
            // "no_source" and do NOT flag the league (or the app) blocked —
            // the "didn't pass verification" banner must only fire for a
            // real verification failure. The published cache (empty for
            // this competition until a source exists) stays as is.
            await recordRun(db, {
              startedAt, status: "no_source", primarySource, crosscheckSource: "Recomputed table from fixtures",
              fixtures, standings, checks, blockedOverwrite: false, league,
            });
            await setSetting(db, `accuracy_status_${league.id}`, "no_source");
            leagueStatus.set(league.id, "no_source");
            noteTargetOutcome(league, "no_source", 0, 0, primarySource);
            continue;
          }

          if (staged) {
            // First sweep still accumulating: record the progress honestly
            // (the check details show how many rounds are still missing)
            // as "loading" — it has not failed anything — and do not touch
            // its published cache. The next refresh resumes the sweep.
            await recordRun(db, {
              startedAt, status: "loading", primarySource, crosscheckSource: "Recomputed table from fixtures",
              fixtures, standings, checks, blockedOverwrite: false, league,
            });
            await setSetting(db, `accuracy_status_${league.id}`, "loading");
            leagueStatus.set(league.id, "loading");
            noteTargetOutcome(league, "loading", checks.filter((c) => c.passed).length, checks.length, primarySource);
            if (league.id === "premier-league") {
              // Audit fix M6: a still-loading Premier League must
              // report "loading" in the summary — it used to fall
              // through as the initialised "verified".
              plStatus = "loading";
              plPrimary = primarySource;
              plChecksPassed = checks.filter((c) => c.passed).length;
              plChecksTotal = checks.length;
            }
            continue;
          }

          if (criticalFailed) {
            // Fail-closed for this league only: its last verified
            // fixtures/standings stay live; the other leagues are unaffected.
            // A complete staged set that failed the checks is discarded —
            // it may have been fetched from a stale source cache, and
            // keeping it would block the league forever.
            if (fromStaging) await clearStaging(league);
            anyBlocked = true;
            await recordRun(db, {
              startedAt, status: "blocked", primarySource, crosscheckSource: "Recomputed table from fixtures",
              fixtures, standings, checks, blockedOverwrite: fixtures.length > 0, league,
            });
            await setSetting(db, `accuracy_status_${league.id}`, "blocked");
            leagueStatus.set(league.id, "blocked");
            noteTargetOutcome(league, "blocked", checks.filter((c) => c.passed).length, checks.length, primarySource);
            if (league.id === "premier-league") {
              plPrimary = primarySource;
              plChecksPassed = checks.filter((c) => c.passed).length;
              plChecksTotal = checks.length;
              plStatus = "blocked";
              await setSetting(db, "accuracy_status", "blocked");
              await setSetting(db, "is_stale", "1");
              await setSetting(db, "primary_source", primarySource);
              await setSetting(db, "crosscheck_source", "Recomputed table from fixtures");
            }
            continue;
          }

          // Passed the guards: stage the publish in memory only. The
          // single write for ALL leagues happens in
          // flushLeaguePublishes after this loop (it also clears this
          // league's staging rows in the same batch, before the
          // inserts — staged rows share event ids, the primary key).
          // Store this league's results hash with the publish, so
          // the next run's standings-reuse gate can tell whether any
          // result changed. A reused table needs no new hash — it
          // already matches the stored one.
          if (!standingsReused) resultsHashByLeague.set(league.id, resultsHash(fixtures));
          stageLeaguePublish(league, fixtures, standings);

          // Advisory API-Football cross-check — AFTER this league's
          // publish decision, bounded to 6s. Its check is critical:
          // false, so it can only annotate the recorded run, never
          // block or delay a publish.
          let finalChecks = checks;
          let crosscheckSource = "Recomputed table from fixtures";
          if (afKey) {
            // M8: today's cached API-Football summary first — a repeat
            // refresh in the same day never re-spends the 100/day quota.
            // M9: once 90 AF calls have been made today, no further AF
            // calls are made until tomorrow (hard stop).
            let external: CrossSummary | null = await getCachedAfSummary(db, league);
            if (!external && (await getApiCallCount(db, "af")) < AF_DAILY_LIMIT) {
              external = await Promise.race([
                fetchApiFootballSummary(afKey, league),
                new Promise<null>((resolve) => setTimeout(() => resolve(null), 6000)),
              ]).catch(() => null);
              if (external) {
                await bumpApiCallCount(db, "af");
                await setCachedAfSummary(db, league, external);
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
          // M3: do NOT record yet — the data is only staged in
          // memory. Recording happens after flushLeaguePublishes.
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
          // One league failing never aborts the other leagues.
          anyBlocked = true;
          leagueStatus.set(league.id, "failed");
          noteTargetOutcome(league, "failed", 0, 0, "TheSportsDB (working primary)");
          // Audit fix M6: a Premier League that threw must report
          // "failed", not the initialised "verified".
          if (league.id === "premier-league") plStatus = "failed";
        }
      }

      // THE single Phase 1 write: every league that passed the guards
      // is written to the fixtures/standings cache in one batch.
      // Until this line ran, the published cache was untouched, so a
      // killed invocation can never half-publish a league set.
      await flushLeaguePublishes();

      // M3: the single Phase 1 write succeeded — NOW record the
      // verified/degraded runs and the PL verified settings, so
      // accuracy can never claim data that was never published.
      // Fixtures + standings were written as one unit above.
      for (const pr of pendingRuns) {
        await recordRun(db, {
          startedAt, status: pr.status, primarySource: pr.primarySource,
          crosscheckSource: pr.crosscheckSource, fixtures: pr.fixtures,
          standings: pr.standings, checks: pr.checks, blockedOverwrite: false,
          league: pr.league,
        });
        noteTargetOutcome(pr.league, pr.status, pr.checks.filter((c) => c.passed).length, pr.checks.length, pr.primarySource);
        await setSetting(db, `accuracy_status_${pr.league.id}`, pr.status);
        await setSetting(db, `primary_source_${pr.league.id}`, pr.primarySource);
        if (pr.league.id === "premier-league") {
          await setSetting(db, "last_verified_at", nowIso);
          await setSetting(db, "accuracy_status", pr.status);
          await setSetting(db, "is_stale", "0");
          await setSetting(db, "primary_source", pr.primarySource);
          await setSetting(db, "crosscheck_source", pr.crosscheckSource);
          if (pr.primaryError) await setSetting(db, "primary_note", pr.primaryError);
        }
      }
      pendingRuns.length = 0;

      // Light checks for the leagues this run did NOT refresh
      // (2026-12-10, lighter workload): in a per-league/rotating run
      // the other seven leagues keep their cached fixtures/standings,
      // and in a full run a league skipped past the deadline does too
      // — each gets a counts-only check over its cached data, no
      // fetch, no recompute. Only a complete cached set is checked;
      // an incomplete one is still staging. A passing light check
      // records a verified run with exactly those 3 checks; a failing
      // one records blocked (the cached table cannot be trusted) and
      // flags the run.
      const lightChecked = new Set<string>();
      for (const league of LEAGUES) {
        if (leagueStatus.has(league.id)) continue;
        const cachedFixtures = await loadFixturesFor(league.id);
        if (cachedFixtures.length !== league.totalFixtures) continue;
        const cachedStandings = cachedStandingsFor(league.id);
        const lightChecks = runLightAccuracyChecks(cachedFixtures, cachedStandings, league);
        const lightPassed = lightChecks.every((c) => c.passed);
        await recordRun(db, {
          startedAt, status: lightPassed ? "verified" : "blocked",
          primarySource: (await getSetting(db, `primary_source_${league.id}`)) ?? "Cached — light counts-only check",
          crosscheckSource: LIGHT_CHECK_SOURCE, fixtures: cachedFixtures, standings: cachedStandings,
          checks: lightChecks, blockedOverwrite: false, league,
        });
        await setSetting(db, `accuracy_status_${league.id}`, lightPassed ? "verified" : "blocked");
        leagueStatus.set(league.id, lightPassed ? "verified" : "blocked");
        lightChecked.add(league.id);
        if (!lightPassed) anyBlocked = true;
      }

      // ----------------------------------------------------------------
      // Phase 2 — news + transfers for all leagues, only after every
      // league's fixtures/standings have been attempted and published.
      // News/transfers can never delay or block fixture publishing.
      // Completed deals are fetched once (BBC's done-deals articles)
      // and filtered per league — fetching them per league would
      // fetch the same articles seven times. Like Phase 1, results
      // accumulate in memory and are written ONCE at the end of the
      // phase (flushNewsAndTransfers).
      // Full and scheduled-rotation runs only: a manual per-league
      // run skips Phase 2 entirely.
      // ----------------------------------------------------------------
      if (fullPhases) {
      // Transfers once a day (2026-12-10, lighter workload): the
      // done-deals fetch and the transfer/rumour feeds run only for
      // leagues whose transfers have not already been scanned today
      // (UTC day). News still refreshes for every league, and a
      // league skipped here keeps its last good transfer lists.
      const transfersDueFor = async (league: LeagueConfig): Promise<boolean> =>
        transfersDueToday(await getSetting(db, `transfers_updated_${league.id}`), nowIso);
      // Done-deals fetch is LAZY (2026-12-10 news fix): it used to run
      // before the loop, so a slow BBC scrape ate the deadline before a
      // single league's news was fetched — now it runs once, on the
      // first league whose transfers are due.
      let allCompletedDeals: TaggedDeal[] | null = null;
      // News freshness guard (2026-12-10): collectNews checks each
      // live-worded item against the Results cache across ALL leagues
      // — a Champions League live blog can surface in Premier League
      // news, so the guard needs every league's played fixtures, not
      // just this league's. Loaded once here, after Phase 1 published.
      const allFixtures: GuardFixture[] = (await Promise.all(LEAGUES.map((l) => loadFixturesFor(l.id))))
        .flat()
        .map((f) => ({
          homeTeam: f.homeTeam, awayTeam: f.awayTeam, kickoffUtc: f.kickoffUtc,
          homeScore: f.homeScore ?? null, awayScore: f.awayScore ?? null,
        }));
      for (const league of LEAGUES) {
        try {
          const transfersDue = await transfersDueFor(league);
          const [news, transferNews, rumourItems] = await Promise.all([
            collectNews(league, allFixtures).catch(() => [] as RawArticle[]),
            transfersDue ? collectTransferNews(league).catch(() => [] as RawArticle[]) : Promise.resolve([] as RawArticle[]),
            transfersDue ? collectRumours(league).catch(() => [] as RumourItem[]) : Promise.resolve([] as RumourItem[]),
          ]);
          if (transfersDue && allCompletedDeals === null) {
            allCompletedDeals = await collectAllCompletedDeals().catch(() => [] as TaggedDeal[]);
          }
          const completedDeals = transfersDue
            ? (allCompletedDeals ?? []).filter((d) => d.leagueIds.includes(league.id))
            : [];
          // News and transfers are independent of the fixture guards:
          // each non-empty list replaces its own league's cache either way.
          if (news.length > 0) {
            pendingNews.push({ league, items: news });
            newsPublished = true;
            anyData = true;
          }
          pendingTransfers.push({ league, transferNews, rumourItems, completedDeals });
        } catch {
          // This league's news/transfers stay as last published; the
          // other leagues are unaffected.
        }
      }
      await flushNewsAndTransfers();
      } // end if (fullPhases) — Phase 2

      // Per-league mode never throws here: a single league coming
      // back with no data (no_source / loading) is that league's own
      // status, not an app-wide failure — the other seven leagues
      // are live and untouched, so stamping the whole app "blocked"
      // would be wrong.
      if (!anyData && fullPhases) {
        await setSetting(db, "accuracy_status", "blocked");
        await setSetting(db, "is_stale", "1");
        throw new Error(
          "The latest didn't load — every source came back empty. Your last verified data is still showing. Try refresh again in a moment.",
        );
      }

      // M9: stamp the successful full refresh — the client gates its
      // on-open auto-refresh on this stamp (only refresh if it is
      // older than 6h and no refresh is running/locked). Per-league
      // runs do NOT stamp it: a per-league run is not a full refresh,
      // and stamping it would suppress the client's next full refresh.
      // News fix (2026-12-10): do NOT stamp when Phase 2 published
      // nothing — a run whose news never landed must not masquerade
      // as a successful full refresh.
      if (fullPhases && newsPublished) {
        await setSetting(db, "last_full_refresh_at", nowIso);
      }
      // Summary counts come from the in-memory published set tracked
      // through this run — not from re-reading the store after the
      // writes — so what the summary reports is exactly what this
      // invocation published (plus what was already live).
      ctx.invalidateQueries();
      return {
        ok: true,
        articles: totalOf(articleCounts),
        fixtures: totalOf(fixtureCounts),
        standings: totalOf(standingCounts),
        transfer_news: totalOf(tnCounts),
        rumours: totalOf(ruCounts),
        completed: totalOf(coCounts),
        media_podcasts: mediaPodcasts,
        indie_posts: indiePostsUpdated,
        refreshed_at: nowIso,
        accuracy_status: anyBlocked ? "blocked" : plStatus,
        checks_passed: plChecksPassed,
        checks_total: plChecksTotal,
        blocked: anyBlocked,
        primary_source: plPrimary,
        leagues: LEAGUES.map((league) => ({
          league: league.id,
          fixtures: fixtureCounts.get(league.id) ?? 0,
          standings: standingCounts.get(league.id) ?? 0,
          // NOTE: in a per-league run, a league this run did not
          // attempt is "unchanged", not "failed" — its cached count
          // above is live data from an earlier run.
          status: leagueStatus.get(league.id) ?? (perLeague || scheduledMode ? "unchanged" : "failed"),
          ...(lightChecked.has(league.id) ? { light_check: true } : {}),
        })),
      };
      } finally {
        await releaseRefreshLock();
      }
}

export const Actions = {
  getNews: defineAction({
    description: "Returns cached spoiler-free news, newest first, merged across all leagues (or one league when `league` is given), and only stories mentioning the chosen club when `team` is given (the tailored team feed). Merged cap is top 30 across leagues; each league's own feed is top 10 (2026-12-10, lighter workload).",
    request: z.object({
      league: leagueArg,
      team: z.string().trim().min(1).max(60).optional(),
    }),
    response: z.object({ articles: z.array(articleOut), updated_at: z.string().nullable() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const all = await db.select().from(schema.articles);
      const rows = (
        args.league ? all.filter((r) => r.league === args.league) : all
      )
        // English-only (2026-12-10): never serve rows from the dropped
        // Portuguese source, even ones cached before it was removed.
        .filter((r) => r.source !== "Notícias ao Minuto")
        .sort((a, b) => b.publishedAt - a.publishedAt);
      // News freshness guard on READ (2026-12-10 news fix): a finished
      // match must never be presented as live, even from a stale cache.
      const guardFixtures: GuardFixture[] = (await db.select().from(schema.fixtures)).map((f) => ({
        homeTeam: f.homeTeam, awayTeam: f.awayTeam, kickoffUtc: f.kickoffUtc,
        homeScore: f.homeScore ?? null, awayScore: f.awayScore ?? null,
      }));
      // The guard works on headline/snippet only; filter by URL so the
      // DB rows keep their id for the response mapping below.
      const keptUrls = new Set(
        dropStaleLiveItems(
          rows.map((r) => ({ headline: r.headline, snippet: r.snippet, source: r.source, url: r.url, publishedAt: r.publishedAt })),
          guardFixtures,
        ).map((a) => a.url),
      );
      const freshRows = rows.filter((r) => keptUrls.has(r.url));
      const filtered = args.team
        ? freshRows.filter((r) => mentionsTeam(`${r.headline} ${r.snippet}`, args.team as string))
        : freshRows;
      return {
        articles: filtered.slice(0, 30).map((r) => ({
          id: r.id,
          headline: r.headline,
          snippet: r.snippet,
          source: r.source,
          url: r.url,
          published_at: new Date(r.publishedAt).toISOString(),
        })),
        // Audit fix: the freshness stamp used to be the global /
        // Premier League stamp even when a league filter was given.
        // A filtered feed now reports its own league's stamp.
        updated_at: args.league
          ? (await getSetting(db, `news_updated_${args.league}`)) ?? (await getSetting(db, "news_updated"))
          : (await getSetting(db, "news_updated")) ?? (await getSetting(db, "news_updated_premier-league")),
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
    description: "Returns every cached fixture and result for the requested league (Premier League by default) for the current season.",
    request: z.object({ league: leagueArg }),
    response: z.object({ fixtures: z.array(fixtureOut), updated_at: z.string().nullable() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const league = args.league ?? "premier-league";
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
    description: "Returns the requested league's table in position order, computed from all played fixtures in the cache (Premier League by default).",
    request: z.object({ league: leagueArg }),
    response: z.object({ standings: z.array(standingOut), updated_at: z.string().nullable() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const league = args.league ?? "premier-league";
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
    description: "Returns the combined all-league Transfers tracker as three separate lists: confirmed transfer news, rumours (each with who reported it), and completed deals from BBC Sport's done-deals list. Transfers are never filtered by league — every league's rows are merged and deduped into one list. (A `league` argument is still accepted for older clients and ignored.)",
    request: z.object({ league: leagueArg }),
    response: z.object({
      news: z.array(articleOut),
      rumours: z.array(rumourOut),
      completed: z.array(completedOut),
      updated_at: z.string().nullable(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      // One combined tracker across ALL leagues: the refresh stores
      // transfer rows per league (the same story can land in several
      // leagues' caches), so reads merge every league and dedupe —
      // news/rumours by article URL, completed deals by
      // player + clubs + date — then cap each list.
      const [newsRows, rumourRows, dealRows] = await Promise.all([
        db.select().from(schema.transferNews).orderBy(desc(schema.transferNews.publishedAt)),
        db.select().from(schema.rumours).orderBy(desc(schema.rumours.publishedAt)),
        db.select().from(schema.completedTransfers).orderBy(desc(schema.completedTransfers.dealDateIso)),
      ]);
      const seenNews = new Set<string>();
      const news = newsRows
        // English-only (2026-12-10): dropped Portuguese source never served.
        .filter((r) => r.source !== "Notícias ao Minuto")
        .filter((r) => (seenNews.has(r.url) ? false : (seenNews.add(r.url), true)))
        .slice(0, 30);
      const seenRumours = new Set<string>();
      const rumours = rumourRows
        .filter((r) => r.reportedBy !== "Notícias ao Minuto")
        .filter((r) => (seenRumours.has(r.url) ? false : (seenRumours.add(r.url), true)))
        .slice(0, 30);
      const seenDeals = new Set<string>();
      const completed = dealRows
        .filter((r) => {
          const key = `${r.player}|${r.fromClub}|${r.toClub}|${r.dealDate}`;
          return seenDeals.has(key) ? false : (seenDeals.add(key), true);
        })
        .slice(0, 80);
      // Freshest per-league transfers stamp wins for the combined list.
      let updatedAt = await getSetting(db, "transfers_updated");
      for (const league of LEAGUES) {
        const stamp = await getSetting(db, `transfers_updated_${league.id}`);
        if (stamp && (!updatedAt || stamp > updatedAt)) updatedAt = stamp;
      }
      return {
        news: news.map((r) => ({
          id: r.id,
          headline: r.headline,
          snippet: r.snippet,
          source: r.source,
          url: r.url,
          published_at: new Date(r.publishedAt).toISOString(),
        })),
        rumours: rumours.map((r) => ({
          id: r.id,
          headline: r.headline,
          snippet: r.snippet,
          source: r.source,
          reported_by: r.reportedBy,
          url: r.url,
          published_at: new Date(r.publishedAt).toISOString(),
        })),
        completed: completed.map((r) => ({
          id: r.id,
          player: r.player,
          from_club: r.fromClub,
          to_club: r.toClub,
          fee: r.fee,
          deal_date: r.dealDate,
          source_url: r.sourceUrl,
        })),
        updated_at: updatedAt,
      };
    },
  }),

  getMediaLibrary: defineAction({
    description: "Returns the podcast library as last scanned by refreshData: the rolling 3 latest episodes per podcast show (2026-12-10), newest first per show. Empty lists until the first scan lands.",
    request: z.object({}),
    response: z.object({
      podcast_episodes: z.array(
        z.object({
          show_id: z.string(),
          episodes: z.array(
            z.object({
              title: z.string(),
              date_iso: z.string(),
              duration_secs: z.number(),
              audio_url: z.string(),
            }),
          ),
        }),
      ),
      updated_at: z.string().nullable(),
    }),
    async handler(ctx) {
      const db = getDb(ctx);
      const [epRows, settingsMap] = await Promise.all([
        db.select().from(schema.podcastEpisodes),
        getAllSettings(db),
      ]);
      const byShow = new Map<string, typeof epRows>();
      for (const r of epRows) {
        // English-only (2026-12-10): the removed German show's stored
        // episodes are never served, even before the next purge runs.
        if (r.showId === "kicker-meets-dazn") continue;
        const list = byShow.get(r.showId) ?? [];
        list.push(r);
        byShow.set(r.showId, list);
      }
      return {
        podcast_episodes: [...byShow.entries()].map(([showId, rows]) => ({
          show_id: showId,
          episodes: rows
            .sort((a, b) => a.position - b.position)
            .map((r) => ({
              title: r.title,
              date_iso: r.dateIso,
              duration_secs: r.durationSecs,
              audio_url: r.audioUrl,
            })),
        })),
        updated_at: settingsMap.get("media_podcasts_updated") ?? null,
      };
    },
  }),

  getIndiePosts: defineAction({
    description: "Returns the Indie Voices posts as last scanned by refreshData: the latest FREE post (audience 'everyone' only, never a paywalled post) per independent writer, headline + the post's own subtitle as snippet + canonical URL, all verbatim from each source's own archive. Sources with no stored post are absent — the client shows their link-out card instead.",
    request: z.object({}),
    response: z.object({
      posts: z.array(
        z.object({
          source_id: z.string(),
          headline: z.string(),
          snippet: z.string(),
          url: z.string(),
          published_at: z.string(),
        }),
      ),
      updated_at: z.string().nullable(),
    }),
    async handler(ctx) {
      const db = getDb(ctx);
      const [rows, settingsMap] = await Promise.all([
        db.select().from(schema.indiePosts),
        getAllSettings(db),
      ]);
      return {
        posts: rows.map((r) => ({
          source_id: r.sourceId,
          headline: r.headline,
          snippet: r.snippet,
          url: r.url,
          published_at: new Date(r.publishedAt).toISOString(),
        })),
        updated_at: settingsMap.get("indie_posts_updated") ?? null,
      };
    },
  }),

  getFollowedTeam: defineAction({
    description: "Returns the team the user follows (null if none picked) and the list of Premier League teams to pick from.",
    request: z.object({}),
    response: z.object({ team: z.string().nullable(), teams: z.array(z.string()) }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.standings)
        .where(eq(schema.standings.league, "premier-league"))
        .orderBy(asc(schema.standings.team));
      const saved = await getSetting(db, "followed_team");
      return { team: saved ?? null, teams: rows.map((r) => r.team) };
    },
  }),

  setFollowedTeam: defineAction({
    description: "Saves the Premier League team the user follows (empty clears it), used for fixture and table highlighting.",
    request: z.object({ team: z.string().trim().max(60) }),
    response: z.object({ ok: z.literal(true), team: z.string() }),
    async handler(ctx, args): Promise<z.infer<typeof setFollowedResponse>> {
      const db = ctx.db<typeof schema>();
      if (args.team) {
        await setSetting(db, "followed_team", args.team);
      } else {
        await db.delete(schema.settings).where(eq(schema.settings.key, "followed_team"));
      }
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
      // Fetch enough runs to cover every league's latest run: a flat
      // small limit across all eight leagues silently drops leagues
      // from the history whenever more than one refresh has run.
      let runs = await db.select().from(schema.accuracyRuns).orderBy(desc(schema.accuracyRuns.finishedAt), desc(schema.accuracyRuns.startedAt)).limit(56);

      // First open after the accuracy system ships: audit every cached
      // league so there is a real verdict on the data already live.
      // (refreshData validates every league on each run.)
      if (runs.length === 0) {
        for (const pl of LEAGUES) {
          const fixtureRows = await db.select().from(schema.fixtures).where(eq(schema.fixtures.league, pl.id));
          const standingRows = await db.select().from(schema.standings).where(eq(schema.standings.league, pl.id)).orderBy(asc(schema.standings.rank));
          if (fixtureRows.length === 0) continue;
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
          // Audit fix: an audit run is labelled with the source that
          // actually published THIS league's cached data (recorded at
          // publish time), not whatever stale global primary_source
          // setting a later refresh left behind.
          const primary =
            (await getSetting(db, `primary_source_${pl.id}`)) ??
            (await getSetting(db, "primary_source")) ??
            "Cached data — source not recorded";
          await recordRun(db, {
            startedAt: new Date().toISOString(),
            status: criticalFailed ? "blocked" : "verified",
            primarySource: primary,
            crosscheckSource: "Recomputed table from fixtures",
            fixtures, standings, checks, blockedOverwrite: false,
            league: pl,
          });
          if (pl.id === "premier-league" && !criticalFailed) {
            await setSetting(db, "accuracy_status", "verified");
            await setSetting(db, "last_verified_at", new Date().toISOString());
          }
        }
        runs = await db.select().from(schema.accuracyRuns).orderBy(desc(schema.accuracyRuns.finishedAt), desc(schema.accuracyRuns.startedAt)).limit(56);
      }

      const settings = await getAllSettings(db);
      // The summary's latest run is the Premier League run when one
      // exists — runs from one refresh share a startedAt, so a flat
      // newest-first pick could be any league.
      const latestRow = runs.find((r) => r.league === "premier-league") ?? runs[0];
      const latest = latestRow ? rowToRun(latestRow) : null;
      // M14: verification level from the latest PL run's external
      // check — API-Football actually returning data that agrees is
      // "external"; "unavailable" means internal checks only.
      const extCheck = latest?.checks.find((c) => c.id === "external_crosscheck");
      const verificationLevel =
        extCheck && !/unavailable/i.test(extCheck.detail) ? "external" : "internal";
      // History = the latest run for EACH league (newest first), so
      // every league is always represented; a single flat slice of
      // the newest few runs hid whole leagues after repeat refreshes.
      const seenLeagues = new Set<string>();
      const history: z.infer<typeof runOut>[] = [];
      for (const r of runs) {
        if (seenLeagues.has(r.league)) continue;
        seenLeagues.add(r.league);
        history.push(rowToRun(r));
      }
      const status = settings.get("accuracy_status") ?? (latest ? latest.status : "unknown");
      const lastVerified = settings.get("last_verified_at") ?? settings.get("fixtures_updated") ?? null;
      return {
        status,
        is_stale: status === "blocked" || settings.get("is_stale") === "1",
        last_verified_at: lastVerified,
        last_attempt_at: settings.get("last_attempt_at") ?? (latest ? latest.started_at : null),
        primary_source: settings.get("primary_source") ?? (latest ? latest.primary_source : "TheSportsDB (working primary)"),
        crosscheck_source: settings.get("crosscheck_source") ?? (latest ? latest.crosscheck_source : "Recomputed table from fixtures"),
        official_source:
          "Premier League: premierleague.com — official 2026-27 club list; other leagues: see history, each run carries its own official_source",
        football_data_configured: (settings.get("api_key_football_data") ?? "").trim().length > 0,
        api_football_configured: (settings.get("api_key_api_football") ?? "").trim().length > 0,
        last_full_refresh_at: settings.get("last_full_refresh_at") ?? null,
        verification_level: verificationLevel,
        latest_run: latest,
        history,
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
      // Audit fix: per-league publish source (see getAccuracyStatus
      // audit above) — the global setting is only the fallback.
      const primaryFor = async (leagueId: string) =>
        (await getSetting(db, `primary_source_${leagueId}`)) ??
        (await getSetting(db, "primary_source")) ??
        "Cached data — source not recorded";
      const primary = await primaryFor("premier-league");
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
        // A league with no cached fixtures has not failed anything:
        // it is still loading (first sweep accumulating, or never
        // attempted) when it HAS a source — TheSportsDB, FD or AF —
        // and "no_source" only when it has no source at all. The old
        // code called an empty TSDB league "blocked", and that stale
        // "blocked" run is what put the "didn't pass verification"
        // banner on the Ligue 1 view even though nothing had been
        // verified or blocked (2026-12-10).
        const status =
          fixtures.length === 0
            ? (league.tsdbId || league.fdCode ? "loading" : "no_source")
            : criticalFailed
              ? "blocked"
              : "verified";
        await recordRun(db, {
          startedAt: new Date().toISOString(),
          status,
          primarySource: await primaryFor(league.id),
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
          id: "none", league: "premier-league", started_at: new Date().toISOString(), finished_at: new Date().toISOString(),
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
    description: "Re-fetches news, fixtures, standings and transfers for all eight leagues through the layered accuracy system (a failed check blocks the overwrite and keeps the last verified cache). Lighter workload (2026-12-10): news is 10 stories per league (same hourly freshness); transfers scan once a day per league; the media scan runs Mon/Wed/Fri only and keeps the 3 most recent episodes/videos per show/channel; leagues not refreshed on a run get a counts-only light check; a league's standings are recomputed only when its played results changed. Also purges any leftover Championship rows and staging data. With { league } set, refreshes ONE league only — its source fetch, accuracy checks and publish — with no media scan, no news/transfers, and no last_full_refresh_at stamp; the other seven leagues are untouched.",
    request: z.object({ league: z.string().optional() }),
    response: refreshResponse,
    handler: async (ctx, args) => runRefresh(ctx, typeof args?.league === "string" ? args.league : ""),
  }),
  refreshScheduled: defineAction({
    description: "The daily scheduled refresh (06:00 Australia/Adelaide, the managed cron in space.json): rotates ONE league per day in popularity order — Premier League, Champions League, Europa League, La Liga, Serie A, Bundesliga, Ligue 1, Primeira Liga — giving that league the full fetch + 9 accuracy checks while the other seven get the counts-only light check, so every league is fully refreshed once per 8-day cycle. The rotation pointer (settings scheduled_rotation_index) is advanced BEFORE the run, so a killed run can never wedge the rotation on one league. The run still carries the Mon/Wed/Fri media scan and the news/transfers phase. Mirrors runScheduledRotation in the Netlify export (refresh.js).",
    request: z.object({}),
    response: refreshResponse,
    handler: async (ctx) => {
      const db = getDb(ctx);
      const raw = await getSetting(db, "scheduled_rotation_index");
      const parsed = raw != null ? Number.parseInt(raw, 10) : Number.NaN;
      const index = Number.isFinite(parsed)
        ? ((parsed % LEAGUES.length) + LEAGUES.length) % LEAGUES.length
        : 0;
      const league = LEAGUES[index] ?? LEAGUES[0];
      if (!league) throw new Error("No leagues configured for the scheduled rotation");
      await setSetting(db, "scheduled_rotation_index", String((index + 1) % LEAGUES.length));
      await setSetting(db, "scheduled_rotation_league", league.id);
      await setSetting(db, "scheduled_rotation_at", new Date().toISOString());
      return runRefresh(ctx, league.id, true);
    },
  }),
} satisfies ActionsModule;

const setFollowedResponse = z.object({ ok: z.literal(true), team: z.string() });
