/* ChipKickMedia — standings.js (Netlify export)
 *
 * Runs daily at 6am Adelaide time (ACDT, UTC+10:30 — 19:30 UTC
 * the previous day, cron "30 19 * * *") AND on demand. Netlify
 * refuses HTTP calls to any function that carries a schedule
 * (a browser GET returns 403), so the schedule does NOT live in
 * this file: it lives in standings-scheduled.js, a thin scheduled
 * twin that imports this module's default export and runs the
 * exact same code. This file itself is a plain HTTP function, so
 * opening /.netlify/functions/standings in a browser runs the
 * refresh immediately and returns a short JSON success message.
 * This module's default export fetches the 15 ladders from the
 * same sources the Muse app uses and writes them as ONE cache
 * JSON to Netlify Blobs (store "chipkickmedia", key
 * "standings.json") with its own fetchedAt, so Ladder shows when
 * this cache was last refreshed. The exported front-end reads
 * ONLY that cache JSON — it never calls these APIs from the
 * browser (CORS, and the API keys must never reach the browser).
 *
 * Sources:
 * - AFL:  Squiggle — https://api.squiggle.com.au/?q=standings;year=2026
 * - AFLW: AFL official API — compseasons first for the AFLW 2026
 *         season_id, then /compseasons/{id}/ladders
 * - BBL / BBLW: Cricket Australia — /web/standings?competitionId={id}
 *         (ids from the API's own /web/competitions list —
 *         limit=500, since the list pages at 10 by default —
 *         verified 2026-12-08: men's 4691 BBL|16, women's 4687
 *         Weber WBBL|12; cricket.com.au's ladder pages are the
 *         fallback discovery when an id stops serving the eight
 *         teams)
 * - Football-Data leagues (PL, CL only): football-data.org,
 *   key read from the
 *   FOOTBALL_DATA_API_KEY Netlify env var (server-side only,
 *   never in code, never sent to the browser). Requests are
 *   throttled to the free plan's 10/minute. If the env var is
 *   not set, these leagues fall back to TheSportsDB's free
 *   public API (ladder computed from a full-season per-round
 *   sweep of results, dropped rounds retried).
 * - API-Football leagues (A-League Men 188, A-League Women 190 —
 *   corrected 2026-12-08: 189 is the ACT NPL in API-Football,
 *   per TheSportsDB's own league directory cross-reference,
 *   verified live via lookupleague.php —
 *   Scottish Premiership 179): api-football (api-sports.io), key
 *   read from the API_FOOTBALL_KEY Netlify env var. ANY failure
 *   of the API call — missing key, rejection, empty response —
 *   falls back to TheSportsDB (lookuptable.php first, then the
 *   computed sweep; ids 4356 / 4805 / 4330, verified live
 *   2026-12-08); only when the fallback also fails does the
 *   league fail, and the scan JSON then names both reasons. The
 *   A-League is NOT in football-data.org and is never fetched
 *   from there.
 *
 * A fetch that fails keeps that ladder's last cached rows — the
 * cache is only overwritten per-sport on success, never blanked.
 */
import { getStore } from "@netlify/blobs";

/* No schedule config here on purpose — see the header comment.
   The schedule ("30 19 * * *", daily 6am Adelaide = 19:30 UTC the
   previous day) lives in standings-scheduled.js so this function
   stays invocable over HTTP. */

const UA = "ChipKickMedia/1.0 (standings; contact info@heatstreet.com.au)";
const TSDB_BASE = "https://www.thesportsdb.com/api/v1/json/123";
const BBL_TEAMS = [
  "Adelaide Strikers", "Brisbane Heat", "Hobart Hurricanes", "Melbourne Renegades",
  "Melbourne Stars", "Perth Scorchers", "Sydney Sixers", "Sydney Thunder",
];
let lastBblCompetitionId = 4691; // BBL|16, verified 2026-12-07
let lastBblwCompetitionId = 4687; // Weber WBBL|12, verified 2026-12-08 via /web/competitions?limit=500

async function fetchJson(url, ms = 10000) {
  const res = await fetch(url, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}
const rec = (v) => (v !== null && typeof v === "object" && !Array.isArray(v) ? v : null);
const num = (v, fb = 0) => (typeof v === "number" && Number.isFinite(v) ? v : fb);
const row = (r) => ({ draws: 0, pct: null, nrr: null, gd: null, group: null, winPct: null, gb: null, last10: null, ...r });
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
/* "Now" in Australia/Sydney — the season-year anchor, matching the
   Muse app: July or later starts a new European season. */
function seasonStartYear() {
  const parts = new Intl.DateTimeFormat("en-AU", {
    timeZone: "Australia/Sydney", year: "numeric", month: "numeric",
  }).formatToParts(new Date());
  const year = Number(parts.find((p) => p.type === "year")?.value ?? new Date().getUTCFullYear());
  const month = Number(parts.find((p) => p.type === "month")?.value ?? 1);
  return month >= 7 ? year : year - 1;
}

async function aflLadder() {
  const data = rec(await fetchJson("https://api.squiggle.com.au/?q=standings;year=2026"));
  const list = data?.standings;
  if (!Array.isArray(list) || !list.length) throw new Error("Squiggle returned no AFL standings");
  return list
    .filter((i) => rec(i) && typeof i.name === "string")
    .map((i, ix) => row({
      pos: num(i.rank, ix + 1), team: i.name, played: num(i.played), wins: num(i.wins),
      losses: num(i.losses), draws: num(i.draws), points: num(i.pts),
      pct: Math.round(num(i.percentage) * 10) / 10,
    }))
    .sort((a, b) => a.pos - b.pos);
}

async function aflwSeasonId() {
  const seasons = rec(await fetchJson("https://aflapi.afl.com.au/afl/v2/compseasons?pageSize=200"));
  const list = seasons?.compSeasons;
  if (!Array.isArray(list)) throw new Error("AFL API returned no comp seasons");
  for (const item of list) {
    const cs = rec(item), comp = rec(cs?.competition), season = rec(cs?.season);
    if (comp?.code === "AFLW" && num(season?.year) === 2026 && typeof cs?.name === "string" && cs.name.includes("Season")) {
      return num(cs.id);
    }
  }
  throw new Error("AFLW 2026 season not found in the AFL API");
}

async function aflwLadder() {
  const seasonId = await aflwSeasonId();
  const data = rec(await fetchJson(`https://aflapi.afl.com.au/afl/v2/compseasons/${seasonId}/ladders`));
  const first = Array.isArray(data?.ladders) ? rec(data.ladders[0]) : null;
  const entries = first?.entries;
  if (!Array.isArray(entries) || !entries.length) throw new Error("AFL API returned no AFLW ladder");
  const rows = [];
  for (const item of entries) {
    const e = rec(item), team = rec(e?.team), record = rec(e?.thisSeasonRecord), wl = rec(record?.winLossRecord);
    if (!e || typeof team?.name !== "string" || !record || !wl) continue;
    rows.push(row({
      pos: num(e.position, rows.length + 1), team: team.name,
      played: num(wl.played, num(e.played)), wins: num(wl.wins), losses: num(wl.losses),
      draws: num(wl.draws), points: num(record.aggregatePoints),
      pct: Math.round(num(record.percentage) * 10) / 10,
    }));
  }
  if (!rows.length) throw new Error("AFLW ladder entries were empty");
  return rows.sort((a, b) => a.pos - b.pos);
}

/* Cricket Australia standings for one competition id; `strip` is
   the gender suffix the API appends to team names in that
   competition. Returns null unless the id serves exactly the
   eight Big Bash teams. */
async function caLadderFor(id, strip) {
  const data = rec(await fetchJson(`https://apiv2.cricket.com.au/web/standings?competitionId=${id}`, 15000));
  const list = data?.Standings;
  if (!Array.isArray(list) || list.length < 8) return null;
  const rows = [];
  for (const item of list) {
    const r = rec(item);
    if (!r || typeof r.TeamName !== "string") return null;
    const team = strip === " Men"
      ? r.TeamName.replace(/\s+Men$/, "")
      : r.TeamName.replace(/\s+Women$/, "");
    if (!BBL_TEAMS.includes(team)) return null;
    rows.push(row({
      pos: num(r.Position, rows.length + 1), team, played: num(r.Played), wins: num(r.Won),
      losses: num(r.Lost), draws: num(r.NoResult), points: num(r.Points),
      nrr: Math.round(num(r.NetRunRate) * 1000) / 1000,
    }));
  }
  return rows.sort((a, b) => a.pos - b.pos);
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

async function bblLadder() {
  const first = await caLadderFor(lastBblCompetitionId, " Men").catch(() => null);
  if (first) return first;
  /* Re-discover: the API's competitions list first, then the CA:
     series ids cricket.com.au's BBL ladder page embeds. */
  const ids = new Set(await caCompetitionIds(false).catch(() => []));
  for (const id of await caDiscoverIds("https://www.cricket.com.au/big-bash/ladder").catch(() => [])) ids.add(id);
  /* Capped (fixed 2026-12-08): the competitions list can name
     dozens of historical Big Bash ids, each costing a fetch —
     an uncapped walk could hold its lane for minutes. The list
     is newest-first, so the first few are the live candidates. */
  for (const id of [...ids].slice(0, 6)) {
    if (id === lastBblCompetitionId) continue;
    const rows = await caLadderFor(id, " Men").catch(() => null);
    if (rows) { lastBblCompetitionId = id; return rows; }
  }
  throw new Error("BBL standings not found in the Cricket Australia API");
}

async function bblwLadder() {
  /* The WBBL competition id comes from the API's competitions
     list (the women's Big Bash entry); the men's id is never
     reused here — a WBBL ladder built from men's data would be
     wrong data, not a fallback. */
  if (lastBblwCompetitionId !== null) {
    const hit = await caLadderFor(lastBblwCompetitionId, " Women").catch(() => null);
    if (hit) return hit;
  }
  const ids = new Set(await caCompetitionIds(true).catch(() => []));
  for (const page of ["https://www.cricket.com.au/wbbl/ladder", "https://www.cricket.com.au/wbbl"]) {
    for (const id of await caDiscoverIds(page).catch(() => [])) ids.add(id);
  }
  /* Capped like bblLadder above — newest-first candidates only. */
  for (const id of [...ids].slice(0, 6)) {
    if (id === lastBblCompetitionId) continue;
    const rows = await caLadderFor(id, " Women").catch(() => null);
    if (rows) { lastBblwCompetitionId = id; return rows; }
  }
  throw new Error("WBBL standings not found in the Cricket Australia API");
}

/* football-data.org — the free plan allows 10 requests a
   minute. The old pacer spaced EVERY request 6.2s apart, so a
   sequential 12-league pass needed minutes of throttle sleeps
   alone and died at Netlify's ~30s function limit (the
   2026-12-08 timeouts). Now a token bucket: up to 10 requests
   may burst (a full pass needs ~8), refilling one token every
   6s — the same 10/minute the plan allows, spent in seconds
   instead of minutes. A 429 fails that league only. */
let fdTokens = 10;
let fdLastRefill = Date.now();
let fdChain = Promise.resolve();
async function fdThrottle() {
  const slot = fdChain.then(async () => {
    for (;;) {
      const now = Date.now();
      /* Never sleep past the run's soft deadline (fixed
         2026-12-08, the standings timeout): with the burst
         spent, a refill wait is ~6s per call, and a lane that
         queued behind the other leagues' attempts could sit in
         throttle sleeps long past the platform limit — the run
         then died with no response at all (Netlify's Inactivity
         Timeout). Past the deadline the league fails fast with
         the reason named and the run still returns its JSON. */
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
/* Season-explicit first (the current season's data, not whatever
   the default window returns); an EMPTY response for the resource
   is not accepted — the plain endpoint is tried next, then the
   previous season, and the first non-empty response wins. Only
   when every attempt is empty is the last empty response
   returned, so an out-of-season tournament still resolves empty
   while a season-parameter mismatch cannot fail a league that
   has a table. */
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

function fdLadder(leagueKey, code, outOfSeasonOk) {
  return async () => {
    const key = process.env.FOOTBALL_DATA_API_KEY;
    if (!key) {
      /* No football-data key: TheSportsDB fallback — the
         published table (lookuptable.php), or a table computed
         from the season's results where that is not served (the
         Premier League's original fallback, generalised). */
      if (code === "PL") return tsdbPlLadder();
      if (TSDB_LEAGUES[leagueKey]) return tsdbLeagueLadder(leagueKey);
      if (outOfSeasonOk) return [];
      throw new Error("FOOTBALL_DATA_API_KEY is not set");
    }
    const data = rec(await fdCompetition(code, "standings", key));
    const list = data?.standings;
    if (!Array.isArray(list) || !list.length) {
      if (outOfSeasonOk) return []; // tournament out of season — empty, stamped
      throw new Error(`football-data.org returned no ${code} standings`);
    }
    const rows = [];
    const seen = new Set();
    for (const entry of list) {
      const tableRec = rec(entry);
      /* football-data.org returns THREE tables per group — type
         TOTAL, HOME and AWAY. Only TOTAL is the ladder: taking
         every table stored each team three times (the live EPL
         ladder bug, fixed 2026-12-08). An entry with no type at
         all is taken as the overall table. */
      if (tableRec && typeof tableRec.type === "string" && tableRec.type !== "TOTAL") continue;
      const table = tableRec?.table;
      if (!Array.isArray(table)) continue;
      const group = typeof tableRec?.group === "string" && tableRec.group ? tableRec.group : null;
      for (const t of table) {
        const tr = rec(t), team = rec(tr?.team);
        if (!tr || typeof team?.name !== "string") continue;
        /* A team appears once per group, overall only — the
           first (TOTAL) row wins. */
        const dedupeKey = `${group ?? ""}::${team.name}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        rows.push(row({
          pos: num(tr.position), team: team.name, played: num(tr.playedGames), wins: num(tr.won),
          losses: num(tr.lost), draws: num(tr.draw), points: num(tr.points),
          gd: num(tr.goalDifference), group,
        }));
      }
    }
    if (!rows.length && !outOfSeasonOk) throw new Error(`football-data.org ${code} table was empty`);
    return rows.sort((a, b) => (a.group ?? "").localeCompare(b.group ?? "") || a.pos - b.pos);
  };
}

/* No API key configured — TheSportsDB fallback: sweep ALL rounds
   of the season from the per-round endpoints and compute the
   ladder from the played results (points, then GD, then GF). A
   round whose request fails is retried with backoff, and when
   the league has a known full-season total and the sweep comes
   in under it, the empty rounds get one final re-pass — a
   dropped round is never silently accepted (a fixtures run once
   returned the Premier League with only 150 of 380 games).
   Rounds with no published events yet simply return none. League
   ids and season labels verified live 2026-12-08 against
   TheSportsDB's own directory. seasonKind: "european" = Aug–May
   (2026-2027), "calendar" = the current calendar year. */
const TSDB_LEAGUES = {
  pl: { tsdbId: "4328", seasonKind: "european", maxRound: 38, expectedTotal: 380 },
  /* New leagues 2026-12-08 — ids verified live the same day
     against TheSportsDB's own league directory (lookupleague).
     (The Eredivisie / Brasileirao entries went with those
     leagues in the 2026-12-08 cut.) */
  pd: { tsdbId: "4335", seasonKind: "european", maxRound: 38, expectedTotal: 380 },
  sa: { tsdbId: "4332", seasonKind: "european", maxRound: 38, expectedTotal: 380 },
  bl1: { tsdbId: "4331", seasonKind: "european", maxRound: 34, expectedTotal: 306 },
  fl1: { tsdbId: "4334", seasonKind: "european", maxRound: 34, expectedTotal: 306 },
  ppl: { tsdbId: "4344", seasonKind: "european", maxRound: 34, expectedTotal: 306 },
  elc: { tsdbId: "4329", seasonKind: "european", maxRound: 46, expectedTotal: 552 },
  cl: { tsdbId: "4480", seasonKind: "european", maxRound: 16 },
  alm: { tsdbId: "4356", seasonKind: "european", maxRound: 27 },
  alw: { tsdbId: "4805", seasonKind: "european", maxRound: 23 },
  /* Scottish Premiership — added 2026-12-08. TheSportsDB id
     4330 verified live the same day: lookupleague names it
     "Scottish Premier League" (alternate "Scotland Premiership,
     SPFL") and cross-references API-Football league 179, and
     lookuptable.php serves its full 2026-2027 table. 38 rounds
     (33 + the 5 split rounds) of 6 games = 228. */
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
   SERIALISED (fixed 2026-12-08): the old pacer let concurrent
   workers read the same next-slot time and fire together in
   bursts, spiking far past the soft limit — the key then
   answered empty and whole sweeps came back with no games.
   The slots are now chained: one request every 300ms. */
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

/* The current run's soft deadline (epoch ms, 0 = none), set by
   the run below. Sweeps stop starting new rounds at it and
   FAIL their league (the last cached ladder stays) instead of
   overrunning the run — a ladder computed from a partial sweep
   would be wrong, so a cut sweep is an honest failure, never a
   silently truncated table. The football-data throttle also
   refuses to sleep past it (see fdThrottle). */
let sweepDeadlineAt = 0;
let runDeadlineAt = 0;

async function tsdbRoundGames(def, season, round) {
  await tsdbPace();
  const data = rec(await fetchJson(`${TSDB_BASE}/eventsround.php?id=${def.tsdbId}&r=${round}&s=${season}`, 15000));
  const list = data?.events;
  if (!Array.isArray(list)) return [];
  const games = [];
  for (const item of list) {
    const e = rec(item);
    if (!e || typeof e.strHomeTeam !== "string" || typeof e.strAwayTeam !== "string") continue;
    if (e.strPostponed === "yes" || e.strStatus === "Postponed") continue;
    const hg = e.intHomeScore === null || e.intHomeScore === undefined ? null : Number(e.intHomeScore);
    const ag = e.intAwayScore === null || e.intAwayScore === undefined ? null : Number(e.intAwayScore);
    games.push({
      id: typeof e.idEvent === "string" ? e.idEvent : `${e.strHomeTeam}-${e.strTimestamp}`,
      homeTeam: e.strHomeTeam, awayTeam: e.strAwayTeam,
      homeGoals: Number.isFinite(hg) ? hg : null,
      awayGoals: Number.isFinite(ag) ? ag : null,
    });
  }
  return games;
}

async function tsdbSweep(leagueKey, def) {
  const cached = tsdbGamesCache.get(leagueKey);
  if (cached && Date.now() - cached.at < 10 * 60 * 1000) return cached.games;
  const season = tsdbSeasonFor(def);
  const byId = new Map();
  const emptyRounds = [];
  const rounds = [];
  for (let r = 1; r <= def.maxRound; r += 1) rounds.push(r);
  let next = 0;
  let aborted = false;
  const workers = Array.from({ length: 5 }, async () => {
    while (next < rounds.length) {
      if (sweepDeadlineAt && Date.now() > sweepDeadlineAt) { aborted = true; break; }
      const r = rounds[next++];
      if (r === undefined) break;
      /* Up to three attempts per round — an empty response can
         mean the shared key soft-limited that call, not a
         genuinely unpublished round (see tsdbPace). */
      let games = [];
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (attempt > 0) await sleep(800 * attempt);
        games = await tsdbRoundGames(def, season, r).catch(() => []);
        if (games.length > 0) break;
      }
      if (games.length === 0) emptyRounds.push(r);
      for (const g of games) byId.set(g.id, g);
    }
  });
  await Promise.all(workers);
  if (aborted) {
    /* Stopped at the run's soft deadline: fail the league (its
       last cached ladder stays) rather than computing a ladder
       from a partial sweep — the stalest-first order retries
       this league first on the next run. */
    throw new Error("TheSportsDB sweep stopped at the refresh deadline");
  }
  if (def.expectedTotal !== undefined && byId.size < def.expectedTotal) {
    for (const r of emptyRounds) {
      const games = await tsdbRoundGames(def, season, r).catch(() => []);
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

function computeTsdbLadder(games) {
  const table = new Map();
  const bump = (team, gf, ga, res) => {
    const t = table.get(team) ?? { team, played: 0, wins: 0, losses: 0, draws: 0, points: 0, gf: 0, ga: 0 };
    t.played += 1; t.gf += gf; t.ga += ga;
    if (res === "W") { t.wins += 1; t.points += 3; } else if (res === "D") { t.draws += 1; t.points += 1; } else t.losses += 1;
    table.set(team, t);
  };
  let any = false;
  for (const g of games) {
    if (g.homeGoals === null || g.awayGoals === null) continue;
    any = true;
    bump(g.homeTeam, g.homeGoals, g.awayGoals, g.homeGoals > g.awayGoals ? "W" : g.homeGoals < g.awayGoals ? "L" : "D");
    bump(g.awayTeam, g.awayGoals, g.homeGoals, g.awayGoals > g.homeGoals ? "W" : g.awayGoals < g.homeGoals ? "L" : "D");
  }
  if (!any || table.size === 0) throw new Error("TheSportsDB returned no matches to compute a ladder from");
  return [...table.values()]
    .sort((a, b) => b.points - a.points || (b.gf - b.ga) - (a.gf - a.ga) || b.gf - a.gf || a.team.localeCompare(b.team))
    .map((t, ix) => row({
      pos: ix + 1, team: t.team, played: t.played, wins: t.wins, losses: t.losses,
      draws: t.draws, points: t.points, gd: t.gf - t.ga,
    }));
}

/* TheSportsDB publishes the table itself (lookuptable.php) —
   ONE request per league instead of a 34–46-round sweep.
   CAUTION (verified live 2026-12-08): on the free public key
   lookuptable.php TRUNCATES every table to its top 5 rows (the
   Premier League's included), so a short table is never served
   as a ladder — every league this fallback serves has at least
   11 teams, so only a table of 10+ rows is accepted whole. The
   truncated table still earns its keep as the cross-check for
   the computed sweep (see tsdbLeagueLadder). `fresh` marks a
   table updated within the last 4 days — only a fresh table is
   trusted as a cross-check. The Champions League's league-phase
   table is not served there at all. */
async function tsdbTableLadder(def) {
  const season = tsdbSeasonFor(def);
  await tsdbPace();
  const data = rec(await fetchJson(`${TSDB_BASE}/lookuptable.php?l=${def.tsdbId}&s=${season}`, 10000));
  const list = data?.table;
  if (!Array.isArray(list) || !list.length) return null;
  const rows = [];
  let freshest = 0;
  for (const item of list) {
    const r = rec(item);
    if (!r || typeof r.strTeam !== "string") continue;
    const updated = typeof r.dateUpdated === "string" ? new Date(r.dateUpdated).getTime() : NaN;
    if (Number.isFinite(updated) && updated > freshest) freshest = updated;
    rows.push(row({
      pos: num(Number(r.intRank), rows.length + 1), team: r.strTeam,
      played: num(Number(r.intPlayed)), wins: num(Number(r.intWin)),
      losses: num(Number(r.intLoss)), draws: num(Number(r.intDraw)),
      points: num(Number(r.intPoints)), gd: num(Number(r.intGoalDifference)),
      group: typeof r.strGroup === "string" && r.strGroup && r.strGroup !== r.strLeague ? r.strGroup : null,
    }));
  }
  if (!rows.length) return null;
  rows.sort((a, b) => (a.group ?? "").localeCompare(b.group ?? "") || a.pos - b.pos);
  return { rows, fresh: freshest > 0 && Date.now() - freshest < 4 * 24 * 3600 * 1000 };
}

/* A computed ladder is only trustworthy if the sweep actually
   saw the whole season: when the shared free key soft-limits,
   whole rounds come back empty and the computed table silently
   undercounts every team (seen live 2026-12-08: a Scottish
   Premiership ladder 7 rounds short). The published table —
   even truncated to 5 rows — is TheSportsDB's own count, so the
   computed rows for those teams must agree with it on played
   and points; a disagreement fails the league honestly (its
   last cached ladder stays) instead of storing a wrong ladder. */
function verifyComputedLadder(rows, published, leagueKey) {
  const byTeam = new Map(rows.map((r) => [r.team, r]));
  for (const p of published) {
    const c = byTeam.get(p.team);
    /* A one-round lag between the events and the published
       table is normal (the table updates after the round), so a
       small disagreement is tolerated — the computed table is
       the fresher one. Anything bigger means rounds went
       missing from the sweep. */
    if (!c || Math.abs(c.played - p.played) > 1 || Math.abs(c.points - p.points) > 3) {
      throw new Error(
        `TheSportsDB sweep for ${leagueKey} is incomplete — computed table disagrees with the published table (${p.team}: computed P${c?.played ?? 0} Pts${c?.points ?? 0}, published P${p.played} Pts${p.points})`,
      );
    }
  }
}

async function tsdbLeagueLadder(leagueKey) {
  const def = TSDB_LEAGUES[leagueKey];
  const published = await tsdbTableLadder(def).catch(() => null);
  if (published && published.rows.length >= 10) return published.rows;
  const rows = computeTsdbLadder(await tsdbSweep(leagueKey, def));
  if (published && published.fresh) verifyComputedLadder(rows, published.rows, leagueKey);
  return rows;
}

async function tsdbPlLadder() {
  return tsdbLeagueLadder("pl");
}

/* API-Football (api-sports.io) — the two leagues football-data.org
   does not carry. Free tier is 100 requests/day; the scan rule
   (standings daily, fixtures Tue/Fri) keeps usage at ~3/day.
   A missing key or a 429 fails that league only. */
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
/* The A-Leagues start in the Australian winter/spring of
   seasonStartYear. */
function afSeasonFor(leagueKey) {
  return seasonStartYear();
}

function afLadder(leagueKey, leagueId) {
  return async () => {
    const key = process.env.API_FOOTBALL_KEY;
    let apiError = null;
    if (key) {
      const season = afSeasonFor(leagueKey);
      try {
        let rows = await afLadderFor(leagueId, season, key).catch(() => null);
        if (!rows) rows = await afLadderFor(leagueId, season - 1, key).catch(() => null);
        if (!rows) rows = await afLadderFor(leagueId, season + 1, key);
        return rows;
      } catch (e) {
        apiError = e;
      }
    }
    /* TheSportsDB fallback — on ANY API-Football failure, not
       just a missing key (fixed 2026-12-08: with the key present
       but the free plan rejecting / emptying the current season,
       these leagues failed outright even though TheSportsDB
       serves their tables — lookuptable.php first, verified live
       for the A-Leagues 4356 / 4805 and the Scottish Premiership
       4330, then the computed sweep). Only when the fallback also
       fails does the league fail, with both reasons named. */
    if (TSDB_LEAGUES[leagueKey]) {
      try {
        return await tsdbLeagueLadder(leagueKey);
      } catch (e) {
        throw new Error(
          `API-Football failed (${apiError ? sanitiseError(apiError) : "API_FOOTBALL_KEY is not set"}); TheSportsDB fallback also failed (${sanitiseError(e)})`,
        );
      }
    }
    if (apiError) throw apiError;
    throw new Error("API_FOOTBALL_KEY is not set");
  };
}

async function afLadderFor(leagueId, season, key) {
  const data = await apiFootball(`standings?league=${leagueId}&season=${season}`, key);
  const league = rec((data?.response ?? [])[0]);
  const table = league?.standings;
  if (!Array.isArray(table) || !table.length) {
    throw new Error(`API-Football returned no standings for league ${leagueId}`);
  }
  const rows = [];
  for (const group of table) {
    if (!Array.isArray(group)) continue;
    for (const item of group) {
      const e = rec(item), team = rec(e?.team), all = rec(e?.all);
      if (!e || typeof team?.name !== "string" || !all) continue;
      rows.push(row({
        pos: num(e.rank), team: team.name, played: num(all.played), wins: num(all.win),
        losses: num(all.lose), draws: num(all.draw), points: num(e.points),
        gd: num(e.goalsDiff),
        group: typeof e.group === "string" && e.group ? e.group : null,
      }));
    }
  }
  if (!rows.length) throw new Error(`API-Football standings for league ${leagueId} were empty`);
  return rows.sort((a, b) => (a.group ?? "").localeCompare(b.group ?? "") || a.pos - b.pos);
}

const FD_CODES = [
  ["pl", "PL", "English Premier League — 2026/27 Live Ladder", "https://www.premierleague.com/en/tables/premier-league", false],
  ["pd", "PD", "LaLiga — Live Ladder", "https://www.laliga.com/en-GB", false],
  ["sa", "SA", "Serie A — Live Ladder", "https://www.legaseriea.it/en", false],
  ["bl1", "BL1", "Bundesliga — Live Ladder", "https://www.bundesliga.com/en/bundesliga/table", false],
  ["fl1", "FL1", "Ligue 1 — Live Ladder", "https://ligue1.com", false],
  ["ppl", "PPL", "Primeira Liga — Live Ladder", "https://www.ligaportugal.pt", false],
  ["elc", "ELC", "Championship — Live Ladder", "https://www.efl.com", false],
  ["cl", "CL", "Champions League — Live Ladder", "https://www.uefa.com/uefachampionsleague", false],
];
const AF_LEAGUES = [
  ["alm", 188, "A-League Men — Live Ladder", "https://aleagues.com.au"],
  ["alw", 190, "A-League Women — Live Ladder", "https://aleagues.com.au"],
  /* Added 2026-12-08 — same API-Football bucket as the A-Leagues. */
  ["scot", 179, "Scottish Premiership — Live Ladder", "https://spfl.co.uk"],
];

const LADDERS = [
  { key: "afl", label: "AFL — 2026 Final Ladder", officialUrl: "https://www.afl.com.au/ladder", fetch: aflLadder },
  { key: "aflw", label: "AFLW — 2026 Final Ladder", officialUrl: "https://www.afl.com.au/aflw/ladder", fetch: aflwLadder },
  { key: "bbl", label: "BBL — 2026/27 Live Ladder", officialUrl: "https://www.cricket.com.au/big-bash/ladder", fetch: bblLadder },
  { key: "bblw", label: "BBLW — 2026/27 Live Ladder", officialUrl: "https://www.cricket.com.au/big-bash/ladder", fetch: bblwLadder },
  ...FD_CODES.map(([key, code, label, officialUrl, oos]) => ({ key, label, officialUrl, fetch: fdLadder(key, code, oos) })),
  ...AF_LEAGUES.map(([key, id, label, officialUrl]) => ({ key, label, officialUrl, fetch: afLadder(key, id) })),
];

/* ------------------------------------------------------------------
   The run — rebuilt 2026-12-08 after the Netlify timeouts.
   The old run fetched every ladder strictly one after another,
   behind per-source pacers (6.2s between football-data calls,
   full-season TheSportsDB sweeps), and wrote the cache once at
   the end: at 26 leagues it needed minutes, Netlify killed it
   at ~30s (504 / 502 in the observability logs), and NOTHING
   was saved — the caches just stayed stale, which is why the
   Premier League read as "season complete" in the app. Now:
   - leagues fetch in PARALLEL lanes (4 at a time; the sources
     are independent, and each source's own pacer still applies);
   - the cache is written after EVERY league lands (writes are
     serialised through one chain), so progress already made
     survives even a hard kill;
   - a soft deadline at 24s stops new fetches starting — the
     run always returns its JSON well inside the function
     limit, listing any league it could not reach as deferred
     (its last cached ladder stays, and the stalest-first order
     means the next run starts with it);
   - a finished league (off season — see below) is skipped, not
     scanned, and reported under `skipped`.
   One league failing never blanks or crashes the run: it keeps
   its last cached ladder and is named in `failed`, exactly like
   the news function reports its feeds.

   HARDENED 2026-12-08 (the live timeout / crash fix): the shape
   above was not enough — the run still died twice with no JSON
   (first an Inactivity Timeout, then a platform crash). The
   holes, and their fixes:
   - the soft deadline was only checked BETWEEN leagues, so one
     slow fetcher could hold the whole run hostage: a Cricket
     Australia discovery walk over dozens of candidate ids, a
     football-data throttle queue sleeping ~6s per refill behind
     the other lanes, a TheSportsDB sweep with no deadline at
     all. Now EVERY fetch is hard-capped by a race against the
     time left to the deadline (withFetchTimeout below), the
     throttle refuses to sleep past the deadline, the sweep
     stops starting rounds at it and fails its league honestly,
     and the discovery walks are capped;
   - nothing wrapped the run itself, so any unexpected throw
     outside a league's own try/catch (the Blobs prologue, a
     malformed cache) escaped as a bare platform crash page.
     The default export now catches everything and ALWAYS
     returns the JSON report, with the reason named. */

/* Off season (2026-12-08 scan rule): a league whose cached
   fixture set has no upcoming games, at least one result, and a
   newest result over a week old is finished — no standings or
   fixtures scans until its next season (the fixtures run's
   weekly probe is what reactivates it). Its NEWS still
   refreshes hourly. A set with no results at all (a cache that
   never loaded) never counts as finished, so a mid-season
   league can never be labelled off season by a broken cache.
   INCOMPLETE-CACHE GUARD (fixed 2026-12-08, the EPL loop): a
   set holding fewer games than the league's known full-season
   total (TSDB_LEAGUES' expectedTotal — the Premier League's
   380) NEVER counts as finished either. The live EPL cache
   held 90 games (Matchdays 1–9, newest result 3 Nov), which
   satisfied the plain test, so this run skipped the league and
   the fixtures run skipped it too — the stale cache sealed
   itself in. An incomplete cache triggers a scan, not a skip. */
const OFF_SEASON_GRACE_MS = 7 * 24 * 3600 * 1000;
function fixtureSetOffSeason(set, key, now = Date.now()) {
  if (!set || !Array.isArray(set.upcoming) || !Array.isArray(set.results)) return false;
  if (set.upcoming.length > 0 || set.results.length === 0) return false;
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

/* One league's fetch, hard-capped: the race bounds it to the
   smaller of 20s and the time left to the run's soft deadline.
   The losing fetch keeps running in the background (its result
   is simply never read — the worker has moved on, and only the
   worker writes the cache), so it cannot block the run's JSON
   or overwrite the league's last cached ladder. */
async function withFetchTimeout(promise, key, deadline) {
  const budget = Math.max(0, Math.min(20000, deadline - Date.now()));
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Fetch for ${key} timed out after ${Math.round(budget / 100) / 10}s — its last cached ladder stays`)),
          budget,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/* The default export wraps the run so the function ALWAYS
   answers with its JSON report — see the hardening note above. */
export default async (cycleAt) => {
  try {
    return await runRefresh(cycleAt);
  } catch (e) {
    return new Response(
      JSON.stringify({
        ok: false, function: "standings",
        message: `Standings refresh failed before it could run: ${sanitiseError(e)}`,
        updated: [], failed: [], errors: { run: sanitiseError(e) }, skipped: [], deferred: [],
        ranAt: new Date().toISOString(),
      }),
      { headers: { "content-type": "application/json" } },
    );
  }
};

async function runRefresh(cycleAt) {
  const stamp = typeof cycleAt === "string" ? cycleAt : new Date().toISOString();
  const startedAt = Date.now();
  const deadline = startedAt + RUN_DEADLINE_MS;
  runDeadlineAt = deadline;
  sweepDeadlineAt = deadline;
  const store = getStore("chipkickmedia");
  const prev = (await store.get("standings.json", { type: "json" }).catch(() => null)) ?? { ladders: [] };
  const byKey = new Map((prev.ladders ?? []).map((l) => [l.key, l]));
  /* A cache written by the old export carries the Premier League
     under "epl" — keep serving it as "pl" until the first refresh
     under the new key lands. */
  const legacyEpl = byKey.get("epl");
  if (legacyEpl && !byKey.has("pl")) byKey.set("pl", { ...legacyEpl, key: "pl" });
  /* Off-season skips, decided from the fixtures cache in the
     same store. */
  const fixturesCache = (await store.get("fixtures.json", { type: "json" }).catch(() => null)) ?? { sets: [] };
  const fixtureByKey = new Map((fixturesCache.sets ?? []).map((s) => [s.key, s]));
  const updated = [], failed = [], skipped = [], deferred = [];
  /* Why each failed league failed (sanitised, secret-free) — the
     scan report says the reason, not just the league name. */
  const errors = {};
  /* Stalest first (never-fetched before everything): if a pass
     is cut short, the next pass starts where this one stopped
     instead of starving the same late ladders every time. */
  const orderedLadders = [...LADDERS].sort(
    (a, b) =>
      String(byKey.get(a.key)?.fetchedAt ?? "").localeCompare(String(byKey.get(b.key)?.fetchedAt ?? "")),
  );
  const active = [];
  for (const def of orderedLadders) {
    if (fixtureSetOffSeason(fixtureByKey.get(def.key), def.key)) skipped.push(def.key);
    else active.push(def);
  }
  /* Incremental cache writes, serialised: every league that
     lands is persisted immediately, so a hard kill loses
     nothing already fetched. */
  let writeChain = Promise.resolve();
  const persist = () => {
    writeChain = writeChain
      .then(() => store.setJSON("standings.json", { ladders: LADDERS.map((d) => byKey.get(d.key)).filter(Boolean) }))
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
        const result = await withFetchTimeout(def.fetch(), def.key, deadline);
        /* A fetcher may return { rows, label } instead of bare
           rows when its data needs its own label. */
        const rows = Array.isArray(result) ? result : result.rows;
        const label = Array.isArray(result) ? def.label : (result.label ?? def.label);
        byKey.set(def.key, { key: def.key, label, officialUrl: def.officialUrl, rows, fetchedAt: stamp, updatedAt: stamp });
        updated.push(def.key);
        await persist();
      } catch (e) {
        failed.push(def.key); // last cached ladder stays in place
        errors[def.key] = sanitiseError(e);
      }
    }
  });
  await Promise.all(workers);
  runDeadlineAt = 0;
  sweepDeadlineAt = 0;
  await persist();
  /* Short success message for manual browser runs — counts only,
     never any secret or env var value. */
  return new Response(
    JSON.stringify({
      ok: true, function: "standings",
      message: `Standings refresh ran in ${Math.round((Date.now() - startedAt) / 100) / 10}s — Refreshed ${updated.length} ladder(s); ${failed.length} failed${skipped.length ? `; ${skipped.length} off season (skipped)` : ""}${deferred.length ? `; ${deferred.length} deferred to the next run` : ""}.`,
      updated, failed, errors, skipped, deferred, ranAt: stamp,
    }),
    { headers: { "content-type": "application/json" } },
  );
}
