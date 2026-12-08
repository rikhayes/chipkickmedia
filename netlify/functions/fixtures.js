/* ChipKickMedia — fixtures.js (Netlify export)
 *
 * Runs twice a week only — Tuesday and Friday at 6am Adelaide
 * time (ACDT, UTC+10:30 — Monday and Thursday 19:30 UTC, cron
 * "30 19 * * 1,4") — AND on demand. Netlify refuses HTTP calls
 * to any function that carries a schedule (a browser GET
 * returns 403), so the schedule does NOT live in this file: it
 * lives in fixtures-scheduled.js, a thin scheduled twin that
 * imports this module's default export and runs the exact same
 * code. This file itself is a plain HTTP function, so opening
 * /.netlify/functions/fixtures in a browser runs the refresh
 * immediately and returns a short JSON success message. No
 * hourly fixtures check. This module's default export fetches
 * the 15 fixture sets from the same sources the Muse app uses
 * and writes them as ONE cache JSON to Netlify Blobs (store
 * "chipkickmedia", key "fixtures.json") with its own fetchedAt,
 * so Fixtures shows when this cache was last refreshed. The
 * exported front-end reads ONLY that cache JSON — it never
 * calls these APIs from the browser. Kick-off times are stored
 * as UTC ISO strings; the front-end renders them in Melbourne
 * time, as the Muse app does.
 *
 * Sources:
 * - AFL:  Squiggle — https://api.squiggle.com.au/?q=games;year=2027
 *         (complete=100 rows are results, the rest upcoming)
 * - AFLW: AFL official API — compseasons resolves the newest AFLW
 *         season, then /matches?compSeasonId={id}&pageSize=200
 * - BBL / BBLW: Cricket Australia — /web/fixtures?competitionId={id}
 *         with isCompleted=false/true and limit=200 (the endpoint
 *         pages at 10 by default and its page-size parameter is
 *         `limit`; limit=200 returns the full season including the
 *         finals, whose unresolved sides are labelled TBC). Team
 *         names resolve through /web/teams; the API exposes no
 *         venue names, so rows carry an empty venue rather than an
 *         invented one. The competition ids come from the API's
 *         own /web/competitions list (limit=500 — the list pages
 *         at 10 by default, which hid the Big Bash from it),
 *         verified 2026-12-08: men's 4691 (BBL|16), women's 4687
 *         (Weber WBBL|12); the CA: series ids on cricket.com.au's
 *         ladder pages are the fallback discovery, and the
 *         women's competition is told apart by tour name.
 * - Football-Data leagues (PL, CL only): football-data.org — GET
 *   competitions/{code}/matches?season={year} (the full season in
 *   one response — every matchday, no 9-matchday cap; an empty
 *   season response falls back to the plain endpoint, then the
 *   previous season), key from the FOOTBALL_DATA_API_KEY Netlify
 *   env var (server-side only, never in code, never sent to the
 *   browser), throttled to the free plan's 10/minute. If the env
 *   var is not set, these leagues fall back to TheSportsDB's free
 *   public per-round endpoints — ALL rounds of the season with
 *   dropped rounds retried, so PL fixtures run to Matchday 38
 *   (380 games).
 * - API-Football leagues (A-League Men 188, A-League Women 190 —
 *   corrected 2026-12-08: 189 is the ACT NPL in API-Football,
 *   per TheSportsDB's own league directory cross-reference,
 *   verified live via lookupleague.php —
 *   Scottish Premiership 179): api-football, key from the
 *   API_FOOTBALL_KEY Netlify env var. ANY failure of the API
 *   call — missing key, rejection, empty response — falls back
 *   to the same TheSportsDB sweep (ids 4356 / 4805 / 4330,
 *   verified live 2026-12-08); only when the fallback also
 *   fails does the league fail, with both reasons named in the
 *   scan JSON. The A-League is NOT in football-data.org and is
 *   never fetched from there.
 *
 * Each set is Upcoming first (soonest first), then Results
 * (newest first), grouped by Round / Matchday (AFL/AFLW/football)
 * or Date (BBL/BBLW). A fetch that fails keeps that set's last
 * cached games — never blank.
 */
import { getStore } from "@netlify/blobs";

/* No schedule config here on purpose — see the header comment.
   The schedule ("30 19 * * 1,4", Tue & Fri 6am Adelaide = Mon &
   Thu 19:30 UTC) lives in fixtures-scheduled.js so this function
   stays invocable over HTTP. */

const UA = "ChipKickMedia/1.0 (fixtures; contact info@heatstreet.com.au)";
const TSDB_BASE = "https://www.thesportsdb.com/api/v1/json/123";
const BBL_TEAMS = [
  "Adelaide Strikers", "Brisbane Heat", "Hobart Hurricanes", "Melbourne Renegades",
  "Melbourne Stars", "Perth Scorchers", "Sydney Sixers", "Sydney Thunder",
];
let lastBblCompetitionId = 4691; // BBL|16, verified 2026-12-07
let lastBblwCompetitionId = 4687; // Weber WBBL|12, verified 2026-12-08 via /web/competitions?limit=500
let lastWbblFixtureCompetitionId = 4687;

async function fetchJson(url, ms = 10000) {
  const res = await fetch(url, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}
const rec = (v) => (v !== null && typeof v === "object" && !Array.isArray(v) ? v : null);
const num = (v, fb = 0) => (typeof v === "number" && Number.isFinite(v) ? v : fb);
const numOrNull = (v) => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") { const n = Number(v); return Number.isFinite(n) ? n : null; }
  return null;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/* A failure's message for the scan report (FIX 2026-12-08): the
   real reason a league failed, with any configured API key value
   scrubbed out and the length capped — the scan JSON names WHY,
   never a secret. */
function sanitiseError(e) {
  let msg = e instanceof Error ? e.message : String(e);
  for (const secret of [process.env.API_FOOTBALL_KEY, process.env.FOOTBALL_DATA_API_KEY]) {
    if (secret) msg = msg.split(secret).join("[key removed]");
  }
  return msg.slice(0, 300);
}
const split = (games) => ({
  upcoming: games.filter((g) => !g.played).sort((a, b) => a.startUtc.localeCompare(b.startUtc)),
  results: games.filter((g) => g.played).sort((a, b) => b.startUtc.localeCompare(a.startUtc)),
});
function seasonStartYear() {
  const parts = new Intl.DateTimeFormat("en-AU", {
    timeZone: "Australia/Sydney", year: "numeric", month: "numeric",
  }).formatToParts(new Date());
  const year = Number(parts.find((p) => p.type === "year")?.value ?? new Date().getUTCFullYear());
  const month = Number(parts.find((p) => p.type === "month")?.value ?? 1);
  return month >= 7 ? year : year - 1;
}

async function aflFixtures() {
  const data = rec(await fetchJson("https://api.squiggle.com.au/?q=games;year=2027"));
  const list = data?.games;
  if (!Array.isArray(list) || !list.length) throw new Error("Squiggle returned no AFL games");
  const games = [];
  for (const item of list) {
    const g = rec(item);
    if (!g || typeof g.hteam !== "string" || typeof g.ateam !== "string") continue;
    const unix = num(g.unixtime);
    if (!unix) continue;
    const played = num(g.complete) >= 100;
    games.push({
      id: `afl-${num(g.id)}`,
      group: typeof g.roundname === "string" && g.roundname ? g.roundname : `Round ${num(g.round)}`,
      homeTeam: g.hteam, awayTeam: g.ateam,
      startUtc: new Date(unix * 1000).toISOString(),
      venue: typeof g.venue === "string" ? g.venue : "",
      played,
      homeScore: played ? `${num(g.hgoals)}.${num(g.hbehinds)} (${num(g.hscore)})` : null,
      awayScore: played ? `${num(g.agoals)}.${num(g.abehinds)} (${num(g.ascore)})` : null,
      resultText: null,
    });
  }
  if (!games.length) throw new Error("Squiggle AFL games were empty");
  return split(games);
}

async function aflwFixtures() {
  const seasons = rec(await fetchJson("https://aflapi.afl.com.au/afl/v2/compseasons?pageSize=200"));
  const list = seasons?.compSeasons;
  if (!Array.isArray(list)) throw new Error("AFL API returned no comp seasons");
  let seasonId = null, bestYear = -1;
  for (const item of list) {
    const cs = rec(item), comp = rec(cs?.competition), season = rec(cs?.season);
    if (comp?.code === "AFLW" && typeof cs?.name === "string" && cs.name.includes("Season")) {
      const year = num(season?.year);
      if (year > bestYear) { bestYear = year; seasonId = num(cs.id); }
    }
  }
  if (!seasonId) throw new Error("AFLW season not found in the AFL API");
  const data = rec(await fetchJson(`https://aflapi.afl.com.au/afl/v2/matches?compSeasonId=${seasonId}&pageSize=200`));
  const matches = data?.matches;
  if (!Array.isArray(matches) || !matches.length) throw new Error("AFL API returned no AFLW matches");
  const games = [];
  for (const item of matches) {
    const m = rec(item), home = rec(m?.home), away = rec(m?.away);
    const homeTeam = rec(home?.team), awayTeam = rec(away?.team);
    const venue = rec(m?.venue), round = rec(m?.round);
    if (!m || typeof homeTeam?.name !== "string" || typeof awayTeam?.name !== "string") continue;
    const rawStart = typeof m.utcStartTime === "string" ? m.utcStartTime : "";
    const start = new Date(rawStart.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
    if (Number.isNaN(start.getTime())) continue;
    const played = m.status === "CONCLUDED";
    const hs = rec(home?.score), as = rec(away?.score);
    games.push({
      id: `aflw-${num(m.id)}`,
      group: typeof round?.name === "string" && round.name ? round.name : "Fixture",
      homeTeam: homeTeam.name, awayTeam: awayTeam.name,
      startUtc: start.toISOString(),
      venue: typeof venue?.name === "string" ? venue.name : "",
      played,
      homeScore: played && hs ? `${num(hs.goals)}.${num(hs.behinds)} (${num(hs.totalScore)})` : null,
      awayScore: played && as ? `${num(as.goals)}.${num(as.behinds)} (${num(as.totalScore)})` : null,
      resultText: null,
    });
  }
  if (!games.length) throw new Error("AFLW matches were empty");
  return split(games);
}

/* Cricket Australia fixtures for one competition. `women` picks
   the tour-name test (the women's tour names "Women" / "WBBL",
   the men's "Big Bash") and the cache id prefix. */
async function caFixturesFor(id, women) {
  if (women && id === lastBblCompetitionId) return null; // men's id never serves women's fixtures
  const [upRes, doneRes] = await Promise.all([
    fetchJson(`https://apiv2.cricket.com.au/web/fixtures?competitionId=${id}&isCompleted=false&limit=200`, 15000).catch(() => null),
    fetchJson(`https://apiv2.cricket.com.au/web/fixtures?competitionId=${id}&isCompleted=true&limit=200`, 15000).catch(() => null),
  ]);
  const upList = rec(upRes)?.Fixtures, doneList = rec(doneRes)?.Fixtures;
  if (!Array.isArray(upList) || !Array.isArray(doneList)) return null;
  const all = [...upList, ...doneList];
  if (!all.length) return null;
  const tour = rec(rec(all[0])?.Tour);
  if (typeof tour?.Name !== "string") return null;
  if (women ? !/women|wbbl/i.test(tour.Name) : !tour.Name.includes("Big Bash")) return null;
  const teamsData = rec(await fetchJson("https://apiv2.cricket.com.au/web/teams", 15000).catch(() => null));
  const teamList = teamsData?.Teams;
  if (!Array.isArray(teamList)) return null;
  const names = new Map();
  for (const t of teamList) {
    const r = rec(t);
    if (r && typeof r.Name === "string") names.set(num(r.Id), r.Name.replace(/\s+(Men|Women)$/, ""));
  }
  const dateFmt = new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Melbourne", weekday: "short", day: "numeric", month: "short" });
  const prefix = women ? "bblw" : "bbl";
  const toGame = (item, played) => {
    const f = rec(item);
    if (!f) return null;
    const home = names.get(num(f.HomeTeamId)), away = names.get(num(f.AwayTeamId));
    const name = typeof f.Name === "string" ? f.Name : "";
    if ((home && !BBL_TEAMS.includes(home)) || (away && !BBL_TEAMS.includes(away))) return null;
    const isNamedFinal = name !== "" && !/^Match \d+$/.test(name);
    if ((!home || !away) && !isNamedFinal) return null;
    const start = new Date(typeof f.StartDateTime === "string" ? f.StartDateTime : "");
    if (Number.isNaN(start.getTime())) return null;
    return {
      id: `${prefix}-${num(f.Id)}`,
      group: name && !/^Match \d+$/.test(name) ? `${dateFmt.format(start)} · ${name}` : dateFmt.format(start),
      homeTeam: home ?? "TBC", awayTeam: away ?? "TBC",
      startUtc: start.toISOString(), venue: "", played,
      homeScore: null, awayScore: null,
      resultText: played && typeof f.ResultText === "string" && f.ResultText ? f.ResultText : null,
    };
  };
  const games = [
    ...upList.map((i) => toGame(i, false)),
    ...doneList.map((i) => toGame(i, true)),
  ].filter(Boolean);
  return games.length ? split(games) : null;
}

async function caDiscoverIds(pageUrl) {
  const res = await fetch(pageUrl, {
    headers: { "user-agent": UA }, signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Cricket Australia page unavailable (HTTP ${res.status})`);
  const html = await res.text();
  return [...new Set([...html.matchAll(/CA:(\d+)/g)].map((m) => Number(m[1])))];
}

/* Big Bash competition ids (newest season first) from the Cricket
   Australia API's own competitions list. The list pages at 10 by
   default and its page-size parameter is `limit` — without
   limit=500 the Big Bash competitions never appear in it at all,
   which is why the women's competition was never found on the
   scraped pages. The women's entry is flagged
   IsWomensCompetition (verified 2026-12-08: 4687, Weber WBBL|12). */
async function caCompetitionIds(women) {
  const data = rec(await fetchJson("https://apiv2.cricket.com.au/web/competitions?limit=500", 20000).catch(() => null));
  const list = data?.Competitions;
  if (!Array.isArray(list)) return [];
  const found = [];
  for (const item of list) {
    const c = rec(item), tour = rec(c?.Tour);
    const name = typeof c?.Name === "string" ? c.Name : "";
    const tourName = typeof tour?.Name === "string" ? tour.Name : "";
    if (!name.includes("Big Bash") && !tourName.includes("Big Bash")) continue;
    if ((c?.IsWomensCompetition === true) !== women) continue;
    const id = num(c?.Id);
    if (id) found.push({ id, start: typeof c?.StartDateTime === "string" ? c.StartDateTime : "" });
  }
  return found.sort((a, b) => b.start.localeCompare(a.start)).map((m) => m.id);
}

async function bblFixtures() {
  const first = await caFixturesFor(lastBblCompetitionId, false).catch(() => null);
  if (first) return first;
  const ids = new Set(await caCompetitionIds(false).catch(() => []));
  for (const id of await caDiscoverIds("https://www.cricket.com.au/big-bash/ladder").catch(() => [])) ids.add(id);
  /* Capped (fixed 2026-12-08, mirroring standings.js): the
     candidate list can name dozens of historical ids, each
     costing two fetches — the list is newest-first, so the
     first few are the live candidates. */
  for (const id of [...ids].slice(0, 6)) {
    if (id === lastBblCompetitionId) continue;
    const data = await caFixturesFor(id, false).catch(() => null);
    if (data) { lastBblCompetitionId = id; return data; }
  }
  throw new Error("BBL fixtures not found in the Cricket Australia API");
}

async function bblwFixtures() {
  if (lastWbblFixtureCompetitionId !== null) {
    const hit = await caFixturesFor(lastWbblFixtureCompetitionId, true).catch(() => null);
    if (hit) return hit;
  }
  if (lastBblwCompetitionId !== null) {
    const viaLadder = await caFixturesFor(lastBblwCompetitionId, true).catch(() => null);
    if (viaLadder) { lastWbblFixtureCompetitionId = lastBblwCompetitionId; return viaLadder; }
  }
  const ids = new Set(await caCompetitionIds(true).catch(() => []));
  for (const page of ["https://www.cricket.com.au/wbbl/ladder", "https://www.cricket.com.au/wbbl"]) {
    for (const id of await caDiscoverIds(page).catch(() => [])) ids.add(id);
  }
  /* Capped like bblFixtures above — newest-first candidates only. */
  for (const id of [...ids].slice(0, 6)) {
    const data = await caFixturesFor(id, true).catch(() => null);
    if (data) { lastWbblFixtureCompetitionId = id; return data; }
  }
  throw new Error("BBLW fixtures not found in the Cricket Australia API");
}

/* football-data.org — the free plan allows 10 requests a
   minute, spent as a token bucket (burst 10, refill one every
   6s) instead of the old 6.2s-per-request pacer whose sleeps
   alone overran Netlify's ~30s function limit (2026-12-08). */
let fdTokens = 10;
let fdLastRefill = Date.now();
let fdChain = Promise.resolve();
async function fdThrottle() {
  const slot = fdChain.then(async () => {
    for (;;) {
      const now = Date.now();
      /* Never sleep past the run's soft deadline (fixed
         2026-12-08, mirroring standings.js): a refill wait is
         ~6s per call once the burst is spent, and a lane queued
         behind the other leagues' attempts could otherwise sit
         in throttle sleeps past the platform limit and the run
         would die with no JSON. Past the deadline the league
         fails fast with the reason named. */
      if (runDeadlineAt && now > runDeadlineAt) {
        throw new Error("football-data.org throttle wait passed the refresh deadline");
      }
      fdTokens = Math.min(10, fdTokens + (now - fdLastRefill) / 6000);
      fdLastRefill = now;
      if (fdTokens >= 1) { fdTokens -= 1; return; }
      await sleep(Math.ceil((1 - fdTokens) * 6000));
    }
  });
  fdChain = slot.catch(() => {});
  return slot;
}
async function footballData(path, key) {
  await fdThrottle();
  const res = await fetch(`https://api.football-data.org/v4/${path}`, {
    headers: { "X-Auth-Token": key, "user-agent": UA }, signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`football-data.org unavailable (HTTP ${res.status})`);
  return res.json();
}
/* Season-explicit first; an EMPTY response for the resource is
   not accepted — the plain endpoint (the API's own current-season
   default) is tried next, then the previous season, and the first
   non-empty response wins. Only when every attempt is empty is
   the last empty response returned, so an out-of-season
   tournament still resolves empty while a season-parameter
   mismatch can no longer fail a league that has fixtures. */
async function fdCompetition(code, resource, key) {
  const season = seasonStartYear();
  const attempts = [
    `competitions/${code}/${resource}?season=${season}`,
    `competitions/${code}/${resource}`,
    `competitions/${code}/${resource}?season=${season - 1}`,
  ];
  let last = null;
  for (const path of attempts) {
    const data = rec(await footballData(path, key).catch(() => null));
    if (!data) continue;
    last = data;
    const payload = data.matches ?? data.standings;
    if (Array.isArray(payload) && payload.length > 0) return data;
  }
  return last;
}

function fdFixtures(leagueKey, code, outOfSeasonOk) {
  return async () => {
    const key = process.env.FOOTBALL_DATA_API_KEY;
    if (!key) {
      /* No football-data key: TheSportsDB fallback — the full
         season's per-round sweep for every league it carries
         (the Premier League's original fallback, generalised). */
      if (code === "PL") return tsdbPlFixtures();
      const def = TSDB_LEAGUES[leagueKey];
      if (def) return tsdbLeagueFixtures(leagueKey, def);
      if (outOfSeasonOk) return { upcoming: [], results: [] };
      throw new Error("FOOTBALL_DATA_API_KEY is not set");
    }
    let data = null;
    try {
      data = rec(await fdCompetition(code, "matches", key));
    } catch (e) {
      if (!outOfSeasonOk) throw e;
    }
    const list = data?.matches;
    if (!Array.isArray(list) || !list.length) {
      if (outOfSeasonOk) return { upcoming: [], results: [] };
      throw new Error(`football-data.org returned no ${code} matches`);
    }
    const games = [];
    for (const item of list) {
      const m = rec(item), home = rec(m?.homeTeam), away = rec(m?.awayTeam);
      if (!m || typeof home?.name !== "string" || typeof away?.name !== "string") continue;
      const start = new Date(typeof m.utcDate === "string" ? m.utcDate : "");
      if (Number.isNaN(start.getTime())) continue;
      const played = m.status === "FINISHED";
      const fullTime = rec(rec(m.score)?.fullTime);
      const hg = played ? numOrNull(fullTime?.home) : null;
      const ag = played ? numOrNull(fullTime?.away) : null;
      const stage = typeof m.stage === "string" ? m.stage.replace(/_/g, " ") : "";
      const group = num(m.matchday) > 0
        ? `Matchday ${num(m.matchday)}`
        : stage
          ? stage.charAt(0) + stage.slice(1).toLowerCase()
          : "Matchday";
      games.push({
        id: `${leagueKey}-${num(m.id)}`, group,
        homeTeam: home.name, awayTeam: away.name,
        startUtc: start.toISOString(), venue: "", played,
        homeScore: hg !== null ? String(hg) : null,
        awayScore: ag !== null ? String(ag) : null,
        resultText: null,
      });
    }
    if (!games.length && !outOfSeasonOk) throw new Error(`football-data.org ${code} matches were empty`);
    return split(games);
  };
}

/* No API key configured — TheSportsDB fallback: per-round
   endpoints for ALL rounds of the season (the old code stopped a
   few rounds past the next one, which is what capped fixtures at
   Matchday 9 early in the season; a later run still came back
   with only 150 of the Premier League's 380 games because dropped
   rounds were never retried). A round whose request fails is
   retried with backoff, and when the league has a known
   full-season total and the sweep comes in under it, the empty
   rounds get one final re-pass — a dropped round is never
   silently accepted. Rounds the source has not published yet
   return no events and stay empty. League ids and season labels
   verified live 2026-12-08 against TheSportsDB's own directory.
   seasonKind: "european" = Aug–May (2026-2027), "calendar" = the
   current calendar year. */
const TSDB_LEAGUES = {
  pl: { tsdbId: "4328", seasonKind: "european", maxRound: 38, expectedTotal: 380 },
  /* New leagues 2026-12-08 — ids verified live the same day
     against TheSportsDB's own league directory (lookupleague).
     Brasileirao is a calendar-year season. WC / EC have no
     TheSportsDB fallback: out-of-season tournaments. */
  pd: { tsdbId: "4335", seasonKind: "european", maxRound: 38, expectedTotal: 380 },
  sa: { tsdbId: "4332", seasonKind: "european", maxRound: 38, expectedTotal: 380 },
  bl1: { tsdbId: "4331", seasonKind: "european", maxRound: 34, expectedTotal: 306 },
  fl1: { tsdbId: "4334", seasonKind: "european", maxRound: 34, expectedTotal: 306 },
  ppl: { tsdbId: "4344", seasonKind: "european", maxRound: 34, expectedTotal: 306 },
  elc: { tsdbId: "4329", seasonKind: "european", maxRound: 46, expectedTotal: 552 },
  cl: { tsdbId: "4480", seasonKind: "european", maxRound: 16 },
  alm: { tsdbId: "4356", seasonKind: "european", maxRound: 27 },
  alw: { tsdbId: "4805", seasonKind: "european", maxRound: 23 },
  /* Scottish Premiership — added 2026-12-08, id 4330 verified
     live (lookupleague: "Scottish Premier League", SPFL;
     eventsround serves its 2026-2027 rounds). 38 rounds
     (33 + 5 split rounds) of 6 games = 228. */
  scot: { tsdbId: "4330", seasonKind: "european", maxRound: 38, expectedTotal: 228 },
};
const tsdbGamesCache = new Map();

function tsdbSeasonFor(def) {
  if (def.seasonKind === "european") {
    const startYear = seasonStartYear();
    return `${startYear}-${startYear + 1}`;
  }
  if (def.seasonKind === "calendar") return String(new Date().getUTCFullYear());
  return def.seasonKind;
}

/* TheSportsDB's free public key is shared and soft-limits under
   sustained load (HTTP 200 with no events after ~200 requests in
   a window — verified live 2026-12-08), so every round request
   takes a slot on one global pacer (~200/minute sustained).
   SERIALISED (fixed 2026-12-08): the old pacer let every
   concurrent worker read the same next-slot time, sleep the same
   wait and fire together — bursts of 5+ simultaneous requests,
   each caller re-stamping the same next slot — so the effective
   rate spiked far past the soft limit in bursts, the key
   started answering empty, and whole league sweeps (A-League
   Women, Scottish Premiership in the live 2026-12-08 scan) came
   back with zero games even though their rounds are published.
   The slots are now chained, exactly like the Muse actions'
   pacer: one request leaves every 300ms, never a burst. */
let tsdbPaceChain = Promise.resolve();
let tsdbNextAt = 0;
async function tsdbPace() {
  const slot = tsdbPaceChain.then(async () => {
    const wait = tsdbNextAt - Date.now();
    if (wait > 0) await sleep(wait);
    tsdbNextAt = Date.now() + 300;
  });
  tsdbPaceChain = slot.catch(() => {});
  return slot;
}

async function tsdbRoundGames(def, season, round, prefix) {
  await tsdbPace();
  const data = rec(await fetchJson(`${TSDB_BASE}/eventsround.php?id=${def.tsdbId}&r=${round}&s=${season}`, 15000));
  const list = data?.events;
  if (!Array.isArray(list)) return [];
  const games = [];
  for (const item of list) {
    const e = rec(item);
    if (!e || typeof e.strHomeTeam !== "string" || typeof e.strAwayTeam !== "string") continue;
    const ts = typeof e.strTimestamp === "string" ? e.strTimestamp : "";
    const start = new Date(ts.endsWith("Z") ? ts : `${ts}Z`);
    if (Number.isNaN(start.getTime())) continue;
    const postponed = e.strPostponed === "yes" || e.strStatus === "Postponed";
    const hg = postponed ? null : numOrNull(e.intHomeScore);
    const ag = postponed ? null : numOrNull(e.intAwayScore);
    const id = `${prefix}-${typeof e.idEvent === "string" ? e.idEvent : `${e.strHomeTeam}-${ts}`}`;
    games.push({
      id, group: `Matchday ${numOrNull(e.intRound) ?? 0}`,
      homeTeam: e.strHomeTeam, awayTeam: e.strAwayTeam,
      startUtc: start.toISOString(),
      venue: typeof e.strVenue === "string" ? e.strVenue : "",
      played: hg !== null && ag !== null,
      homeScore: hg !== null ? String(hg) : null,
      awayScore: ag !== null ? String(ag) : null,
      resultText: null,
      _hg: hg, _ag: ag,
    });
  }
  return games;
}

/* The current run's soft deadline (epoch ms, 0 = none), set by
   the run below. A sweep that reaches it stops starting new
   rounds and returns what it has — the run merges those games
   into the cached set, so the season grows run by run instead
   of the sweep eating the whole function budget (the
   2026-12-08 timeouts). runDeadlineAt is the same instant for
   the football-data throttle (see fdThrottle). */
let sweepDeadlineAt = 0;
let runDeadlineAt = 0;

/* Rounds each league's cached fixture set already holds (league
   key → Set of round numbers), filled by the run from the Blobs
   cache before its workers start. The sweep fetches rounds that
   are missing from the cache FIRST (see tsdbSweep). */
const tsdbPrevRounds = new Map();

async function tsdbSweep(leagueKey, def) {
  const cached = tsdbGamesCache.get(leagueKey);
  if (cached && Date.now() - cached.at < 10 * 60 * 1000) return cached.games;
  const season = tsdbSeasonFor(def);
  const prefix = leagueKey === "pl" ? "pl" : leagueKey;
  const byId = new Map();
  const emptyRounds = [];
  const rounds = [];
  for (let r = 1; r <= def.maxRound; r += 1) rounds.push(r);
  /* Missing rounds first (fixed 2026-12-08, mirroring
     server/src/actions.ts): the sweep spends its paced request
     budget on rounds NOT in the cached set before re-checking
     any that are. A-League Men / Women can never skip cached
     rounds (no uniform per-round count), so sweeping in round
     order re-fetched rounds 1–16 every run and the pacer /
     deadline ran out before rounds 17+ were ever reached —
     their fixture sets never completed. Missing-first ordering
     plus the run's merge completes the season in one run even
     if the re-check tail is cut short. (Verified live
     2026-12-08: the missing rounds are published — ALM round
     17 serves 6 events, ALW round 14 serves 5.) */
  const held = tsdbPrevRounds.get(leagueKey);
  if (held && held.size > 0) {
    const missing = rounds.filter((r) => !held.has(r));
    const kept = rounds.filter((r) => held.has(r));
    rounds.length = 0;
    rounds.push(...missing, ...kept);
  }
  let next = 0;
  const workers = Array.from({ length: 5 }, async () => {
    while (next < rounds.length) {
      if (sweepDeadlineAt && Date.now() > sweepDeadlineAt) break;
      const r = rounds[next++];
      if (r === undefined) break;
      /* Up to three attempts per round — an empty response can
         mean the shared key soft-limited that call, not a
         genuinely unpublished round (see tsdbPace). */
      let games = [];
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (attempt > 0) await sleep(800 * attempt);
        games = await tsdbRoundGames(def, season, r, prefix).catch(() => []);
        if (games.length > 0) break;
      }
      if (games.length === 0) emptyRounds.push(r);
      for (const g of games) byId.set(g.id, g);
    }
  });
  await Promise.all(workers);
  if (def.expectedTotal !== undefined && byId.size < def.expectedTotal && !(sweepDeadlineAt && Date.now() > sweepDeadlineAt)) {
    for (const r of emptyRounds) {
      const games = await tsdbRoundGames(def, season, r, prefix).catch(() => []);
      for (const g of games) byId.set(g.id, g);
    }
  }
  const games = [...byId.values()];
  /* An incomplete sweep is cached only briefly (the timestamp is
     backdated), so the next refresh retries it instead of
     serving a truncated season for the full cache window. */
  const complete = def.expectedTotal === undefined || games.length >= def.expectedTotal;
  tsdbGamesCache.set(leagueKey, { at: Date.now() - (complete ? 0 : 9 * 60 * 1000), games });
  return games;
}

async function tsdbLeagueFixtures(leagueKey, def) {
  const games = await tsdbSweep(leagueKey, def);
  if (!games.length) throw new Error(`TheSportsDB returned no matches for league ${def.tsdbId}`);
  return split(games.map(({ _hg, _ag, ...g }) => g));
}

async function tsdbPlFixtures() {
  return tsdbLeagueFixtures("pl", TSDB_LEAGUES.pl);
}

/* API-Football — the two leagues football-data.org does not
   carry. A missing key or a 429 fails that league only. */
let afLastAt = 0;
async function afThrottle() {
  const wait = afLastAt + 1200 - Date.now();
  if (wait > 0) await sleep(wait);
  afLastAt = Date.now();
}
async function apiFootball(path, key) {
  await afThrottle();
  const res = await fetch(`https://v3.football.api-sports.io/${path}`, {
    headers: { "x-apisports-key": key, "user-agent": UA }, signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`API-Football unavailable (HTTP ${res.status})`);
  const data = rec(await res.json());
  const errs = rec(data?.errors);
  const resp = data?.response;
  if (errs && Object.keys(errs).length > 0 && (!Array.isArray(resp) || resp.length === 0)) {
    throw new Error(`API-Football error: ${Object.values(errs).join("; ")}`);
  }
  return data;
}
function afSeasonFor(leagueKey) {
  return seasonStartYear();
}

function afFixtures(leagueKey, leagueId) {
  return async () => {
    const key = process.env.API_FOOTBALL_KEY;
    if (!key) {
      /* No API-Football key: TheSportsDB fallback — the full
         season's per-round sweep (see TSDB_LEAGUES). */
      const def = TSDB_LEAGUES[leagueKey];
      if (def) return tsdbLeagueFixtures(leagueKey, def);
      throw new Error("API_FOOTBALL_KEY is not set");
    }
    try {
      return await afFixturesFromApi(leagueKey, leagueId, key);
    } catch (e) {
      /* TheSportsDB fallback — on ANY API-Football failure, not
         just a missing key (fixed 2026-12-08: with the key
         present but the free plan rejecting / emptying the
         current season, these leagues failed outright even
         though TheSportsDB serves their full seasons — the
         per-round sweep, ids 4356 / 4805 / 4330 verified live).
         Only when the fallback also fails does the league fail,
         with both reasons named. */
      const def = TSDB_LEAGUES[leagueKey];
      if (def) {
        try {
          return await tsdbLeagueFixtures(leagueKey, def);
        } catch (e2) {
          throw new Error(
            `API-Football failed (${sanitiseError(e)}); TheSportsDB fallback also failed (${sanitiseError(e2)})`,
          );
        }
      }
      throw e;
    }
  };
}

async function afFixturesFromApi(leagueKey, leagueId, key) {
    const season = afSeasonFor(leagueKey);
    const games = [];
    const seen = new Set();
    /* Current season first; if it lists nothing yet, the next
       season is tried so a league between seasons still shows
       its openers, and the previous season last, so a
       season-parameter mismatch cannot fail a league that has
       fixtures. */
    for (const s of [season, season + 1, season - 1]) {
      if (games.length > 0) break;
      const data = rec(await apiFootball(`fixtures?league=${leagueId}&season=${s}`, key).catch(() => null));
      const resp = Array.isArray(data?.response) ? data.response : [];
      for (const item of resp) {
        const f = rec(item);
        const fixture = rec(f?.fixture), teams = rec(f?.teams);
        const home = rec(teams?.home), away = rec(teams?.away);
        const goals = rec(f?.goals), league = rec(f?.league);
        const status = rec(fixture?.status);
        if (!fixture || typeof home?.name !== "string" || typeof away?.name !== "string") continue;
        const start = new Date(typeof fixture.date === "string" ? fixture.date : "");
        if (Number.isNaN(start.getTime())) continue;
        const short = typeof status?.short === "string" ? status.short : "";
        const played = ["FT", "AET", "PEN"].includes(short);
        const id = `${leagueKey}-${num(fixture.id)}`;
        if (seen.has(id)) continue;
        seen.add(id);
        const venue = rec(fixture.venue);
        games.push({
          id,
          group: typeof league?.round === "string" && league.round ? league.round : "Fixture",
          homeTeam: home.name, awayTeam: away.name,
          startUtc: start.toISOString(),
          venue: typeof venue?.name === "string" ? venue.name : "",
          played,
          homeScore: played && goals ? String(num(goals.home)) : null,
          awayScore: played && goals ? String(num(goals.away)) : null,
          resultText: null,
        });
      }
    }
    if (!games.length) throw new Error(`API-Football returned no fixtures for league ${leagueId}`);
    return split(games);
}

const FD_CODES = [
  ["pl", "PL", "English Premier League — 2026/27 Fixtures", false],
  ["pd", "PD", "LaLiga — Fixtures", false],
  ["sa", "SA", "Serie A — Fixtures", false],
  ["bl1", "BL1", "Bundesliga — Fixtures", false],
  ["fl1", "FL1", "Ligue 1 — Fixtures", false],
  ["ppl", "PPL", "Primeira Liga — Fixtures", false],
  ["elc", "ELC", "Championship — Fixtures", false],
  ["cl", "CL", "Champions League — Fixtures", false],
];
const AF_LEAGUES = [
  ["alm", 188, "A-League Men — Fixtures"],
  ["alw", 190, "A-League Women — Fixtures"],
  /* Added 2026-12-08 — same API-Football bucket as the A-Leagues. */
  ["scot", 179, "Scottish Premiership — Fixtures"],
];

const SETS = [
  { key: "afl", label: "AFL — 2027 Fixtures", fetch: aflFixtures },
  { key: "aflw", label: "AFLW — Fixtures & Results", fetch: aflwFixtures },
  { key: "bbl", label: "BBL — 2026/27 Fixtures", fetch: bblFixtures },
  { key: "bblw", label: "BBLW — 2026/27 Fixtures", fetch: bblwFixtures },
  ...FD_CODES.map(([key, code, label, oos]) => ({ key, label, fetch: fdFixtures(key, code, oos) })),
  ...AF_LEAGUES.map(([key, id, label]) => ({ key, label, fetch: afFixtures(key, id) })),
];

/* Union-merge two fixture sets by game id (the fresh version of
   a game wins) — used when a football league's fresh fetch comes
   back SMALLER than its cache, which on the TheSportsDB fallback
   means the shared key soft-limited part of the sweep: the
   rounds that landed are merged in, so the cached season grows
   run by run instead of shrinking. */
function mergeSets(prevSet, freshData) {
  const byId = new Map();
  for (const g of [...(prevSet.upcoming ?? []), ...(prevSet.results ?? [])]) byId.set(g.id, g);
  for (const g of [...freshData.upcoming, ...freshData.results]) byId.set(g.id, g);
  return split([...byId.values()]);
}
const FOOTBALL_KEYS = new Set([...FD_CODES.map(([k]) => k), ...AF_LEAGUES.map(([k]) => k)]);

/* ------------------------------------------------------------------
   The run — rebuilt 2026-12-08 after the Netlify timeouts, on
   the same pattern as standings.js: parallel lanes (4),
   incremental cache writes after every set lands, a soft
   deadline at 24s so the JSON always returns inside the ~30s
   function limit, per-league failure isolation (the last cached
   set stays and the league is named in `failed`), and the
   off-season rule: a finished league is skipped — with ONE
   probe a week allowed through, which is how its next season
   gets spotted. Leagues the deadline cut off are `deferred`;
   the stalest-first order starts the next run with them. */

const OFF_SEASON_GRACE_MS = 7 * 24 * 3600 * 1000;
function fixtureSetOffSeason(set, key, now = Date.now()) {
  if (!set || !Array.isArray(set.upcoming) || !Array.isArray(set.results)) return false;
  if (set.upcoming.length > 0 || set.results.length === 0) return false;
  /* Known-incomplete cache: never off season (fixed 2026-12-08,
     the EPL loop — mirrored from server/src/actions.ts). A
     football league holding fewer games than its known
     full-season total (TSDB_LEAGUES' expectedTotal — the
     Premier League's 380) has a partial cache, not a finished
     season: the live EPL cache held 90 games (Matchdays 1–9),
     satisfied the plain test below, and every scan then
     skipped the league as off season, sealing the stale cache
     in place. An incomplete cache triggers a refresh, never
     a skip. */
  const expected = TSDB_LEAGUES[key]?.expectedTotal;
  if (expected !== undefined && set.upcoming.length + set.results.length < expected) return false;
  let newest = 0;
  for (const g of set.results) {
    const t = new Date(g?.startUtc ?? "").getTime();
    if (Number.isFinite(t) && t > newest) newest = t;
  }
  return newest > 0 && now - newest > OFF_SEASON_GRACE_MS;
}

const RUN_DEADLINE_MS = 24000;

/* One league's fetch, hard-capped (added 2026-12-08, mirroring
   standings.js): the race bounds it to the smaller of 20s and
   the time left to the run's soft deadline, so a single slow
   fetcher can no longer hold the whole run's response hostage
   past the platform limit. The losing fetch keeps running in
   the background; its result is never read and only the worker
   writes the cache, so the league's last cached set stays. */
async function withFetchTimeout(promise, key, deadline) {
  const budget = Math.max(0, Math.min(20000, deadline - Date.now()));
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Fetch for ${key} timed out after ${Math.round(budget / 100) / 10}s — its last cached set stays`)),
          budget,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/* The run itself is runFixtures below; the default export wraps
   it so the function ALWAYS answers with its JSON report
   (hardened 2026-12-08, the standings crash fix): an unexpected
   throw anywhere in the prologue — a Blobs store failure, a
   malformed cache file — used to escape as a bare platform
   crash page with no JSON at all. Now it is reported in the
   same shape as a normal run, with the reason named. */
export default async (cycleAt) => {
  try {
    return await runFixtures(cycleAt);
  } catch (e) {
    return new Response(
      JSON.stringify({
        ok: false, function: "fixtures",
        message: `Fixtures refresh failed before it could run: ${sanitiseError(e)}`,
        updated: [], failed: [], errors: { run: sanitiseError(e) }, skipped: [], deferred: [],
        ranAt: new Date().toISOString(),
      }),
      { headers: { "content-type": "application/json" } },
    );
  }
};

async function runFixtures(cycleAt) {
  const stamp = typeof cycleAt === "string" ? cycleAt : new Date().toISOString();
  const startedAt = Date.now();
  const deadline = startedAt + RUN_DEADLINE_MS;
  sweepDeadlineAt = deadline;
  runDeadlineAt = deadline;
  const store = getStore("chipkickmedia");
  const prev = (await store.get("fixtures.json", { type: "json" }).catch(() => null)) ?? { sets: [] };
  const byKey = new Map((prev.sets ?? []).map((s) => [s.key, s]));
  /* A cache written by the old export carries the Premier League
     under "epl" — keep serving it as "pl" until the first refresh
     under the new key lands. */
  const legacyEpl = byKey.get("epl");
  if (legacyEpl && !byKey.has("pl")) byKey.set("pl", { ...legacyEpl, key: "pl" });
  const updated = [], failed = [], skipped = [], deferred = [];
  /* Why each failed league failed (sanitised, secret-free) — the
     scan report says the reason, not just the league name. */
  const errors = {};
  /* Stalest first (never-fetched before everything): if a pass
     is cut short, the next pass starts where this one stopped
     instead of starving the same late sets every time. */
  const stalest = [...SETS].sort(
    (a, b) =>
      String(byKey.get(a.key)?.fetchedAt ?? "").localeCompare(String(byKey.get(b.key)?.fetchedAt ?? "")),
  );
  /* The API-Football leagues (A-League Men, A-League Women,
     Scottish Premiership) go first, stalest first among
     themselves (fixed 2026-12-08, mirroring refreshFixtures in
     server/src/actions.ts): when their API-Sports calls fail
     they depend entirely on the shared TheSportsDB pacer, and
     their partial merges kept re-stamping their caches as
     fresh — so stalest-first alone queued them behind the
     football-data leagues' sweeps and the deadline expired
     before a lane ever reached them. First claim on the pacer,
     plus the sweep's missing-rounds-first order, lets their
     seasons complete before the wider sweeps start. */
  const afKeys = new Set(AF_LEAGUES.map(([k]) => k));
  const orderedSets = [
    ...stalest.filter((s) => afKeys.has(s.key)),
    ...stalest.filter((s) => !afKeys.has(s.key)),
  ];
  /* Rounds already held per league, for the sweeps'
     missing-rounds-first order. */
  tsdbPrevRounds.clear();
  for (const s of SETS) {
    const prevSet = byKey.get(s.key);
    if (!prevSet) continue;
    const heldRounds = new Set();
    for (const g of [...(prevSet.upcoming ?? []), ...(prevSet.results ?? [])]) {
      const m = /^Matchday (\d+)$/.exec(g?.group ?? "");
      if (m) heldRounds.add(Number(m[1]));
    }
    if (heldRounds.size > 0) tsdbPrevRounds.set(s.key, heldRounds);
  }
  const active = [];
  for (const def of orderedSets) {
    const prevSet = byKey.get(def.key);
    /* Off season: skip unless the weekly probe is due (the set
       was last fetched over a week ago) — the probe is what
       spots the next season. */
    if (
      fixtureSetOffSeason(prevSet, def.key) &&
      prevSet?.fetchedAt &&
      startedAt - new Date(prevSet.fetchedAt).getTime() < OFF_SEASON_GRACE_MS
    ) {
      skipped.push(def.key);
    } else {
      active.push(def);
    }
  }
  let writeChain = Promise.resolve();
  const persist = () => {
    writeChain = writeChain
      .then(() => store.setJSON("fixtures.json", { sets: SETS.map((d) => byKey.get(d.key)).filter(Boolean) }))
      .catch(() => {});
    return writeChain;
  };
  let next = 0;
  const workers = Array.from({ length: Math.min(4, active.length) }, async () => {
    while (next < active.length) {
      const def = active[next++];
      if (!def) break;
      if (Date.now() > deadline) { deferred.push(def.key); continue; }
      try {
        let data = await withFetchTimeout(def.fetch(), def.key, deadline);
        /* A fetcher may carry its own label on the data. */
        const label = data.label ?? def.label;
        const prevSet = byKey.get(def.key);
        if (prevSet && FOOTBALL_KEYS.has(def.key)) {
          const freshTotal = data.upcoming.length + data.results.length;
          const prevTotal = (prevSet.upcoming?.length ?? 0) + (prevSet.results?.length ?? 0);
          if (freshTotal < prevTotal) data = mergeSets(prevSet, data);
        }
        byKey.set(def.key, { key: def.key, ...data, label, fetchedAt: stamp, updatedAt: stamp });
        updated.push(def.key);
        await persist();
      } catch (e) {
        failed.push(def.key); // last cached fixtures stay in place
        errors[def.key] = sanitiseError(e);
      }
    }
  });
  await Promise.all(workers);
  sweepDeadlineAt = 0;
  runDeadlineAt = 0;
  await persist();
  /* Short success message for manual browser runs — counts only,
     never any secret or env var value. */
  return new Response(
    JSON.stringify({
      ok: true, function: "fixtures",
      message: `Fixtures refresh ran in ${Math.round((Date.now() - startedAt) / 100) / 10}s — Refreshed ${updated.length} set(s); ${failed.length} failed${skipped.length ? `; ${skipped.length} off season (skipped)` : ""}${deferred.length ? `; ${deferred.length} deferred to the next run` : ""}.`,
      updated, failed, errors, skipped, deferred, ranAt: stamp,
    }),
    { headers: { "content-type": "application/json" } },
  );
}
