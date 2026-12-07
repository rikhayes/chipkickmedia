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
 * hourly fixtures check. This
 * module's default export fetches the four fixture sets from the
 * same free sources the Muse app uses and writes them as ONE
 * cache JSON to Netlify Blobs (store "chipkickmedia", key
 * "fixtures.json") with its own fetchedAt, so Fixtures shows when
 * this cache was last refreshed. The exported front-end reads
 * ONLY that cache JSON — it never calls these APIs from the
 * browser. Kick-off times are stored as UTC ISO strings; the
 * front-end renders them in Australian Eastern time, as the Muse
 * app does.
 *
 * Sources (no keys, except EPL):
 * - AFL:  Squiggle — https://api.squiggle.com.au/?q=games;year=2027
 *         (complete=100 rows are results, the rest upcoming)
 * - AFLW: AFL official API — compseasons resolves the newest AFLW
 *         season, then /matches?compSeasonId={id}&pageSize=200
 *         (the compseasons/{id}/fixtures path 404s; matches is the
 *         working equivalent on the same API)
 * - BBL:  Cricket Australia — /web/fixtures?competitionId={id} with
 *         isCompleted=false/true and limit=200 (the endpoint pages
 *         at 10 by default and its page-size parameter is `limit`;
 *         limit=200 returns the full 44-game BBL season including
 *         the finals, whose unresolved sides are labelled TBC).
 *         Team names resolve through /web/teams; the API exposes no
 *         venue names for BBL games, so BBL rows carry an empty
 *         venue rather than an invented one. The competitionId is
 *         the same one standings.js uses, re-discovered from the
 *         CA: series ids on cricket.com.au's BBL ladder page.
 * - EPL:  football-data.org — GET competitions/PL/matches, key from
 *         the FOOTBALL_DATA_API_KEY Netlify env var (server-side
 *         only, never in code, never sent to the browser). If the
 *         env var is not set, falls back to TheSportsDB's free
 *         public per-round endpoints, like the Muse app.
 *
 * Each set is Upcoming first (soonest first), then Results (newest
 * first), grouped by Round (AFL/AFLW/EPL) or Date (BBL). A fetch
 * that fails keeps that set's last cached games — never blank.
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

async function fetchJson(url, ms = 20000) {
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
const split = (games) => ({
  upcoming: games.filter((g) => !g.played).sort((a, b) => a.startUtc.localeCompare(b.startUtc)),
  results: games.filter((g) => g.played).sort((a, b) => b.startUtc.localeCompare(a.startUtc)),
});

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

async function bblFixturesFor(id) {
  const [upRes, doneRes] = await Promise.all([
    fetchJson(`https://apiv2.cricket.com.au/web/fixtures?competitionId=${id}&isCompleted=false&limit=200`, 15000).catch(() => null),
    fetchJson(`https://apiv2.cricket.com.au/web/fixtures?competitionId=${id}&isCompleted=true&limit=200`, 15000).catch(() => null),
  ]);
  const upList = rec(upRes)?.Fixtures, doneList = rec(doneRes)?.Fixtures;
  if (!Array.isArray(upList) || !Array.isArray(doneList)) return null;
  const all = [...upList, ...doneList];
  if (!all.length) return null;
  const tour = rec(rec(all[0])?.Tour);
  if (typeof tour?.Name !== "string" || !tour.Name.includes("Big Bash")) return null;
  const teamsData = rec(await fetchJson("https://apiv2.cricket.com.au/web/teams", 15000).catch(() => null));
  const teamList = teamsData?.Teams;
  if (!Array.isArray(teamList)) return null;
  const names = new Map();
  for (const t of teamList) {
    const r = rec(t);
    if (r && typeof r.Name === "string") names.set(num(r.Id), r.Name.replace(/\s+Men$/, ""));
  }
  const dateFmt = new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Melbourne", weekday: "short", day: "numeric", month: "short" });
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
      id: `bbl-${num(f.Id)}`,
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

async function bblFixtures() {
  const first = await bblFixturesFor(lastBblCompetitionId).catch(() => null);
  if (first) return first;
  const res = await fetch("https://www.cricket.com.au/big-bash/ladder", {
    headers: { "user-agent": UA }, signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Cricket Australia ladder page unavailable (HTTP ${res.status})`);
  const html = await res.text();
  const ids = [...new Set([...html.matchAll(/CA:(\d+)/g)].map((m) => Number(m[1])))];
  for (const id of ids) {
    if (id === lastBblCompetitionId) continue;
    const data = await bblFixturesFor(id).catch(() => null);
    if (data) { lastBblCompetitionId = id; return data; }
  }
  throw new Error("BBL fixtures not found in the Cricket Australia API");
}

async function footballData(path, key) {
  const res = await fetch(`https://api.football-data.org/v4/${path}`, {
    headers: { "X-Auth-Token": key, "user-agent": UA }, signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`football-data.org unavailable (HTTP ${res.status})`);
  return res.json();
}

async function eplFixtures() {
  const key = process.env.FOOTBALL_DATA_API_KEY;
  if (key) {
    const data = rec(await footballData("competitions/PL/matches", key));
    const list = data?.matches;
    if (!Array.isArray(list) || !list.length) throw new Error("football-data.org returned no EPL matches");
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
      games.push({
        id: `epl-${num(m.id)}`, group: `Round ${num(m.matchday)}`,
        homeTeam: home.name, awayTeam: away.name,
        startUtc: start.toISOString(), venue: "", played,
        homeScore: hg !== null ? String(hg) : null,
        awayScore: ag !== null ? String(ag) : null,
        resultText: null,
      });
    }
    if (!games.length) throw new Error("football-data.org EPL matches were empty");
    return split(games);
  }
  /* No key — TheSportsDB fallback: per-round endpoints, anchored on
     the next round, rounds 1 to three past it (as in the Muse app). */
  const now = new Date();
  const startYear = now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  const season = `${startYear}-${startYear + 1}`;
  let anchor = null;
  const nextData = rec(await fetchJson(`${TSDB_BASE}/eventsnextleague.php?id=4328`, 15000).catch(() => null));
  if (Array.isArray(nextData?.events) && nextData.events.length) {
    const r = numOrNull(rec(nextData.events[0])?.intRound);
    if (r !== null) anchor = r;
  }
  if (anchor === null) {
    const pastData = rec(await fetchJson(`${TSDB_BASE}/eventspastleague.php?id=4328`, 15000).catch(() => null));
    if (Array.isArray(pastData?.events) && pastData.events.length) {
      const r = numOrNull(rec(pastData.events[0])?.intRound);
      if (r !== null) anchor = r + 1;
    }
  }
  if (anchor === null) throw new Error("TheSportsDB returned no EPL anchor round");
  const lastRound = Math.min(38, anchor + 3);
  const byId = new Map();
  for (let r = 1; r <= lastRound; r += 1) {
    const data = rec(await fetchJson(`${TSDB_BASE}/eventsround.php?id=4328&r=${r}&s=${season}`, 15000).catch(() => null));
    const list = data?.events;
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const e = rec(item);
      if (!e || typeof e.strHomeTeam !== "string" || typeof e.strAwayTeam !== "string") continue;
      const ts = typeof e.strTimestamp === "string" ? e.strTimestamp : "";
      const start = new Date(ts.endsWith("Z") ? ts : `${ts}Z`);
      if (Number.isNaN(start.getTime())) continue;
      const postponed = e.strPostponed === "yes" || e.strStatus === "Postponed";
      const hg = postponed ? null : numOrNull(e.intHomeScore);
      const ag = postponed ? null : numOrNull(e.intAwayScore);
      const id = `epl-${typeof e.idEvent === "string" ? e.idEvent : `${e.strHomeTeam}-${ts}`}`;
      byId.set(id, {
        id, group: `Round ${numOrNull(e.intRound) ?? 0}`,
        homeTeam: e.strHomeTeam, awayTeam: e.strAwayTeam,
        startUtc: start.toISOString(),
        venue: typeof e.strVenue === "string" ? e.strVenue : "",
        played: hg !== null && ag !== null,
        homeScore: hg !== null ? String(hg) : null,
        awayScore: ag !== null ? String(ag) : null,
        resultText: null,
      });
    }
  }
  const games = [...byId.values()];
  if (!games.length) throw new Error("TheSportsDB returned no EPL matches");
  return split(games);
}

const SETS = [
  { key: "afl", label: "AFL — 2027 Fixtures", fetch: aflFixtures },
  { key: "aflw", label: "AFLW — Fixtures & Results", fetch: aflwFixtures },
  { key: "bbl", label: "BBL — 2026/27 Fixtures", fetch: bblFixtures },
  { key: "epl", label: "EPL — 2026/27 Fixtures", fetch: eplFixtures },
];

export default async (cycleAt) => {
  const stamp = typeof cycleAt === "string" ? cycleAt : new Date().toISOString();
  const store = getStore("chipkickmedia");
  const prev = (await store.get("fixtures.json", { type: "json" }).catch(() => null)) ?? { sets: [] };
  const byKey = new Map((prev.sets ?? []).map((s) => [s.key, s]));
  const updated = [], failed = [];
  for (const def of SETS) {
    try {
      const data = await def.fetch();
      byKey.set(def.key, { key: def.key, label: def.label, ...data, fetchedAt: stamp, updatedAt: stamp });
      updated.push(def.key);
    } catch {
      failed.push(def.key); // last cached fixtures stay in place
    }
  }
  const out = { sets: SETS.map((d) => byKey.get(d.key)).filter(Boolean) };
  await store.setJSON("fixtures.json", out);
  /* Short success message for manual browser runs — counts only,
     never any secret or env var value. */
  return new Response(
    JSON.stringify({ ok: true, function: "fixtures", message: "Fixtures refresh ran — fixtures.json written to Blobs.", updated, failed, ranAt: stamp }),
    { headers: { "content-type": "application/json" } },
  );
};
