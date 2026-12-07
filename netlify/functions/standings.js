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
 * EPL is the only ladder really moving right now, on weekly
 * matchdays, not hourly, so there is no hourly ladder check.
 * This module's default export fetches the four ladders from the
 * same free sources the Muse app uses and writes them as ONE
 * cache JSON to Netlify Blobs (store "chipkickmedia", key
 * "standings.json") with its own fetchedAt, so Ladder shows when
 * this cache was last refreshed. The exported front-end reads
 * ONLY that cache JSON — it never calls these APIs from the
 * browser (CORS, and the football-data.org key must never reach
 * the browser).
 *
 * Sources (no keys, except EPL):
 * - AFL:  Squiggle — https://api.squiggle.com.au/?q=standings;year=2026
 * - AFLW: AFL official API — compseasons first for the AFLW 2026
 *         season_id, then /compseasons/{id}/ladders
 * - BBL:  Cricket Australia — /web/standings?competitionId={id}
 *         (id re-discovered from cricket.com.au's BBL ladder page
 *         when the last known id stops serving the eight BBL teams)
 * - EPL:  football-data.org — GET competitions/PL/standings, with the
 *         key read from the FOOTBALL_DATA_API_KEY Netlify env var
 *         (server-side only, never in code, never sent to the
 *         browser). If the env var is not set, falls back to
 *         TheSportsDB's free public API and computes the ladder
 *         from its per-round results, like the Muse app does.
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

async function fetchJson(url, ms = 20000) {
  const res = await fetch(url, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}
const rec = (v) => (v !== null && typeof v === "object" && !Array.isArray(v) ? v : null);
const num = (v, fb = 0) => (typeof v === "number" && Number.isFinite(v) ? v : fb);
const row = (r) => ({ draws: 0, pct: null, nrr: null, gd: null, group: null, winPct: null, gb: null, last10: null, ...r });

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

async function bblLadderFor(id) {
  const data = rec(await fetchJson(`https://apiv2.cricket.com.au/web/standings?competitionId=${id}`, 15000));
  const list = data?.Standings;
  if (!Array.isArray(list) || list.length < 8) return null;
  const rows = [];
  for (const item of list) {
    const r = rec(item);
    if (!r || typeof r.TeamName !== "string") return null;
    const team = r.TeamName.replace(/\s+Men$/, "");
    if (!BBL_TEAMS.includes(team)) return null;
    rows.push(row({
      pos: num(r.Position, rows.length + 1), team, played: num(r.Played), wins: num(r.Won),
      losses: num(r.Lost), draws: num(r.NoResult), points: num(r.Points),
      nrr: Math.round(num(r.NetRunRate) * 1000) / 1000,
    }));
  }
  return rows.sort((a, b) => a.pos - b.pos);
}

async function bblLadder() {
  const first = await bblLadderFor(lastBblCompetitionId).catch(() => null);
  if (first) return first;
  /* Re-discover: cricket.com.au's BBL ladder page embeds series ids. */
  const res = await fetch("https://www.cricket.com.au/big-bash/ladder", {
    headers: { "user-agent": UA }, signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Cricket Australia ladder page unavailable (HTTP ${res.status})`);
  const html = await res.text();
  const ids = [...new Set([...html.matchAll(/CA:(\d+)/g)].map((m) => Number(m[1])))];
  for (const id of ids) {
    const rows = await bblLadderFor(id).catch(() => null);
    if (rows) { lastBblCompetitionId = id; return rows; }
  }
  throw new Error("BBL standings not found in the Cricket Australia API");
}

async function footballData(path, key) {
  const res = await fetch(`https://api.football-data.org/v4/${path}`, {
    headers: { "X-Auth-Token": key, "user-agent": UA }, signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`football-data.org unavailable (HTTP ${res.status})`);
  return res.json();
}

async function eplLadder() {
  const key = process.env.FOOTBALL_DATA_API_KEY;
  if (key) {
    const data = rec(await footballData("competitions/PL/standings", key));
    const list = data?.standings;
    const table = Array.isArray(list) ? rec(list.find((s) => rec(s)?.type === "TOTAL") ?? list[0])?.table : null;
    if (!Array.isArray(table) || !table.length) throw new Error("football-data.org EPL table was empty");
    return table
      .filter((t) => rec(t) && rec(t.team) && typeof t.team.name === "string")
      .map((t) => row({
        pos: num(t.position), team: t.team.name, played: num(t.playedGames), wins: num(t.won),
        losses: num(t.lost), draws: num(t.draw), points: num(t.points), gd: num(t.goalDifference),
      }))
      .sort((a, b) => a.pos - b.pos);
  }
  /* No key configured — TheSportsDB fallback: compute the ladder
     from the season's played rounds (points, then GD, then GF).
     Rounds run from 1 to three past the next round, anchored on
     TheSportsDB's next/past league endpoints, as in the Muse app. */
  const season = (() => {
    const n = new Date();
    const y = n.getUTCMonth() >= 6 ? n.getUTCFullYear() : n.getUTCFullYear() - 1;
    return `${y}-${y + 1}`;
  })();
  let anchor = null;
  const nextData = rec(await fetchJson(`${TSDB_BASE}/eventsnextleague.php?id=4328`, 15000).catch(() => null));
  if (Array.isArray(nextData?.events) && nextData.events.length) {
    const r = Number(rec(nextData.events[0])?.intRound);
    if (Number.isFinite(r)) anchor = r;
  }
  if (anchor === null) {
    const pastData = rec(await fetchJson(`${TSDB_BASE}/eventspastleague.php?id=4328`, 15000).catch(() => null));
    if (Array.isArray(pastData?.events) && pastData.events.length) {
      const r = Number(rec(pastData.events[0])?.intRound);
      if (Number.isFinite(r)) anchor = r + 1;
    }
  }
  if (anchor === null) throw new Error("TheSportsDB returned no EPL anchor round");
  const table = new Map();
  const bump = (team, gf, ga, res) => {
    const t = table.get(team) ?? { team, played: 0, wins: 0, losses: 0, draws: 0, points: 0, gf: 0, ga: 0 };
    t.played += 1; t.gf += gf; t.ga += ga;
    if (res === "W") { t.wins += 1; t.points += 3; } else if (res === "D") { t.draws += 1; t.points += 1; } else t.losses += 1;
    table.set(team, t);
  };
  let any = false;
  const lastRound = Math.min(38, anchor + 3);
  for (let round = 1; round <= lastRound; round += 1) {
    const data = rec(await fetchJson(`${TSDB_BASE}/eventsround.php?id=4328&r=${round}&s=${season}`).catch(() => null));
    const events = data?.events;
    if (!Array.isArray(events)) continue;
    for (const ev of events) {
      const e = rec(ev);
      if (!e || typeof e.strHomeTeam !== "string" || typeof e.strAwayTeam !== "string") continue;
      if (e.strPostponed === "yes" || e.strStatus === "Postponed") continue;
      if (e.intHomeScore === null || e.intHomeScore === undefined || e.intAwayScore === null || e.intAwayScore === undefined) continue;
      const hs = Number(e.intHomeScore), as = Number(e.intAwayScore);
      if (!Number.isFinite(hs) || !Number.isFinite(as)) continue;
      any = true;
      bump(e.strHomeTeam, hs, as, hs > as ? "W" : hs < as ? "L" : "D");
      bump(e.strAwayTeam, as, hs, as > hs ? "W" : as < hs ? "L" : "D");
    }
  }
  if (!any || table.size === 0) throw new Error("TheSportsDB returned no EPL matches");
  return [...table.values()]
    .sort((a, b) => b.points - a.points || (b.gf - b.ga) - (a.gf - a.ga) || b.gf - a.gf || a.team.localeCompare(b.team))
    .map((t, ix) => row({
      pos: ix + 1, team: t.team, played: t.played, wins: t.wins, losses: t.losses,
      draws: t.draws, points: t.points, gd: t.gf - t.ga,
    }));
}

const LADDERS = [
  { key: "afl", label: "AFL — 2026 Final Ladder", officialUrl: "https://www.afl.com.au/ladder", fetch: aflLadder },
  { key: "aflw", label: "AFLW — 2026 Final Ladder", officialUrl: "https://www.afl.com.au/aflw/ladder", fetch: aflwLadder },
  { key: "bbl", label: "BBL — 2026/27 Live Ladder", officialUrl: "https://www.cricket.com.au/big-bash/ladder", fetch: bblLadder },
  { key: "epl", label: "EPL — 2026/27 Live Ladder", officialUrl: "https://www.premierleague.com/en/tables/premier-league", fetch: eplLadder },
];

export default async (cycleAt) => {
  const stamp = typeof cycleAt === "string" ? cycleAt : new Date().toISOString();
  const store = getStore("chipkickmedia");
  const prev = (await store.get("standings.json", { type: "json" }).catch(() => null)) ?? { ladders: [] };
  const byKey = new Map((prev.ladders ?? []).map((l) => [l.key, l]));
  const updated = [], failed = [];
  for (const def of LADDERS) {
    try {
      const rows = await def.fetch();
      byKey.set(def.key, { key: def.key, label: def.label, officialUrl: def.officialUrl, rows, fetchedAt: stamp, updatedAt: stamp });
      updated.push(def.key);
    } catch {
      failed.push(def.key); // last cached ladder stays in place
    }
  }
  const out = { ladders: LADDERS.map((d) => byKey.get(d.key)).filter(Boolean) };
  await store.setJSON("standings.json", out);
  /* Short success message for manual browser runs — counts only,
     never any secret or env var value. */
  return new Response(
    JSON.stringify({ ok: true, function: "standings", message: "Standings refresh ran — standings.json written to Blobs.", updated, failed, ranAt: stamp }),
    { headers: { "content-type": "application/json" } },
  );
};
