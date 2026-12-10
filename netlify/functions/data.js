/* ChipKick — data.js (Netlify export)
 *
 * The read/action endpoint for the exported static front-end. The
 * Muse app reads the same data through its typed server actions;
 * on Netlify there is no Muse server, so the front-end's action
 * client (netlify/shims/space-sdk-client.js) POSTs { action, args }
 * here and this function answers with the exact response shapes
 * the client already expects. It re-implements the app's 11
 * server actions against the Netlify Blobs caches (store
 * "chipkick-football") that the refresh functions write:
 *
 * - getNews / getFixtures / getStandings / getTransfers /
 *   getTeams / getFollowedTeam / getMediaLibrary / getIndiePosts read ONLY the
 *   Blobs caches (news.json / fixtures.json / standings.json /
 *   transfers.json / media.json / indie_posts.json / settings.json). This function never calls the upstream sports
 *   APIs on a read — refreshing stays with refresh.js (daily 6am
 *   Adelaide, via refresh-scheduled.js) and news.js (hourly, via
 *   news-scheduled.js), and each can also be run on demand with a
 *   browser GET to its own function URL.
 * - refreshData runs the full refresh in-process (the same module
 *   the scheduled twin runs — identical code, identical Blobs
 *   writes, identical fail-closed accuracy guards) and answers
 *   with the Muse action's response shape.
 * - setFollowedTeam persists the followed team in the settings
 *   cache; getAccuracyStatus / runValidation expose and re-run
 *   the layered accuracy checks against the caches. Whether the
 *   football-data.org / API-Football keys are configured is
 *   reported from process.env presence only — the keys themselves
 *   are read only by refresh.js, only from the environment.
 *
 * A cache file that has not been written yet (a brand-new site
 * before its first scheduled run) is refreshed on the spot: the
 * read starts that cache's refresh in-process and waits for it
 * for at most 9 seconds (see refreshWithDeadline — a full fixtures
 * sweep takes far longer than any read may block, and staged
 * progress persists in Blobs either way), then serves whatever
 * the cache holds. Only if the cache is still empty does the read
 * fall back to empty lists with a null updated_at — the app's
 * honest empty state with its own retry, never an error page,
 * and never an endless wait. The app likewise triggers
 * refreshData itself on first load when a cache has never been
 * fetched.
 */
import {
  LEAGUE,
  LEAGUES,
  OFFICIAL_TEAMS_DISPLAY,
  configuredKeys,
  dropStaleLiveItems,
  mentionsTeam,
  newsRefreshLockHeld,
  readCache,
  readRuns,
  readSettings,
  recordRun,
  refreshLockHeld,
  runAccuracyChecks,
  runFullRefresh,
  runNewsRefresh,
  scanIndiePosts,
  runToOut,
  scanMediaLibrary,
  writeSettings,
} from "./refresh.js";

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

/* First-load self-heal: a read that finds NO cache file at all
   runs that cache's refresh in-process — the same modules the
   scheduled twins run, with the same Blobs writes — and then
   re-reads, so the first visitor's feed populates itself instead
   of sitting empty until the next scheduled run. Only a
   completely missing file triggers this; a cache that exists
   (even with a list legitimately empty) is served as-is.
   Concurrent first reads share one in-flight refresh per cache,
   and a failed refresh leaves the honest empty shape. */
const inflightRefreshes = new Map();
function refreshCacheOnce(name, run) {
  if (!inflightRefreshes.has(name)) {
    inflightRefreshes.set(
      name,
      (async () => {
        try {
          await run();
        } catch (e) {
          /* Audit fix (2026-12-10): the failure used to be swallowed
             silently. The empty state still stands, but the reason is
             logged so a failing heal is diagnosable in the logs. */
          console.error(`[heal:${name}] refresh failed: ${e instanceof Error ? e.message : String(e)}`);
        }
        inflightRefreshes.delete(name);
      })(),
    );
  }
  return inflightRefreshes.get(name);
}

/* A read never blocks on the full refresh: it waits at most 9
   seconds — inside the 10s sync cap, so the read itself always
   answers — then serves whatever the cache holds. Once the read
   returns, the platform may freeze this invocation, so the
   in-process refresh is NOT guaranteed to finish in the
   background; the app's own first-load refresh + retry covers the
   rest, and the scheduled scans remain the primary way caches
   fill. */
function refreshWithDeadline(name, run) {
  return Promise.race([
    refreshCacheOnce(name, run),
    new Promise((resolve) => setTimeout(resolve, 9000)),
  ]);
}

async function healCache(key, name, run) {
  let cache = await readCache(key);
  if (!cache) {
    /* Refresh lock: while a refresh of this cache is already in
       flight, a heal must never start a second one — the in-flight
       run will publish the cache; this read serves the honest empty
       state and the app's own retry picks the data up moments later.
       News heals check the NEWS lock, not the fixture lock (2026-12-10
       news fix): news no longer waits on a fixture refresh. */
    const lockHeld = name === "news"
      ? (await refreshLockHeld()) || (await newsRefreshLockHeld())
      : await refreshLockHeld();
    if (lockHeld) return null;
    await refreshWithDeadline(name, run);
    cache = await readCache(key);
  }
  return cache;
}

const articleOut = (r) => ({
  id: r.id,
  headline: r.headline,
  snippet: r.snippet,
  source: r.source,
  url: r.url,
  published_at: new Date(r.publishedAt).toISOString(),
});

async function getNews(args) {
  const cache = await healCache("news.json", "news", runNewsRefresh);
  const settings = await readSettings();
  const league = typeof args?.league === "string" ? args.league : "";
  const rows = (Array.isArray(cache?.articles) ? [...cache.articles] : [])
    .filter((r) => !league || r.league === league)
    // English-only (2026-12-10): never serve rows from the dropped
    // Portuguese source, even ones cached before it was removed.
    .filter((r) => r.source !== "Notícias ao Minuto")
    .sort((a, b) => b.publishedAt - a.publishedAt);
  /* News freshness guard on READ (2026-12-10 news fix): a finished
     match must never be presented as live, even from a stale cache —
     the guard used to run only during a refresh, so a cache that was
     never refreshed kept serving a finished match's live blog. The
     cached Results cache is the fixture list; with no fixtures to
     check against, nothing is dropped (keep-on-error). */
  const fixturesCache = await readCache("fixtures.json").catch(() => null);
  const guardFixtures = Array.isArray(fixturesCache?.fixtures) ? fixturesCache.fixtures : [];
  const freshRows = dropStaleLiveItems(rows, guardFixtures);
  const team = typeof args?.team === "string" ? args.team.trim() : "";
  const filtered = team
    ? freshRows.filter((r) => mentionsTeam(`${r.headline} ${r.snippet}`, team))
    : freshRows;
  return {
    articles: filtered.slice(0, 30).map(articleOut),
    /* Audit fix (2026-12-10): the stamp used to be the global
       news_updated first — effectively the Premier League's stamp
       for every league. The requested league's own stamp now wins. */
    updated_at: settings[`news_updated_${league || LEAGUE.id}`] ?? settings.news_updated ?? null,
  };
}

async function getTeams() {
  const cache = await readCache("standings.json");
  const rows = Array.isArray(cache?.standings) ? cache.standings : [];
  return {
    leagues: LEAGUES.map((league) => {
      const cached = rows
        .filter((r) => r.league === league.id)
        .map((r) => r.team)
        .sort((a, b) => a.localeCompare(b));
      return {
        id: league.id,
        label: league.label,
        teams: cached.length > 0 ? cached : [...league.officialTeams].sort(),
      };
    }),
  };
}

async function getFixtures(args) {
  // Honest empty state: an explicitly given league that isn't one of
  // the eight returns an empty list for that league — never Premier
  // League data. Premier League is only the default when no league
  // argument is given at all.
  if (
    typeof args?.league === "string" &&
    args.league !== "" &&
    !LEAGUES.some((l) => l.id === args.league)
  ) {
    return { fixtures: [], updated_at: null };
  }
  const cache = await healCache("fixtures.json", "fixtures", runFullRefresh);
  const settings = await readSettings();
  const league = typeof args?.league === "string" && args.league !== "" ? args.league : LEAGUE.id;
  const rows = (Array.isArray(cache?.fixtures) ? [...cache.fixtures] : [])
    .filter((r) => r.league === league)
    .sort((a, b) => a.round - b.round || a.kickoffUtc.localeCompare(b.kickoffUtc));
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
    updated_at: settings[`fixtures_updated_${league}`] ?? settings.fixtures_updated ?? null,
  };
}

async function getStandings(args) {
  // Same honest-empty rule as getFixtures: unknown league id → empty
  // list, never a Premier League fallback.
  if (
    typeof args?.league === "string" &&
    args.league !== "" &&
    !LEAGUES.some((l) => l.id === args.league)
  ) {
    return { standings: [], updated_at: null };
  }
  const cache = await healCache("standings.json", "fixtures", runFullRefresh);
  const settings = await readSettings();
  const league = typeof args?.league === "string" && args.league !== "" ? args.league : LEAGUE.id;
  const rows = (Array.isArray(cache?.standings) ? [...cache.standings] : [])
    .filter((r) => r.league === league)
    .sort((a, b) => a.rank - b.rank);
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
    updated_at: settings[`standings_updated_${league}`] ?? settings.standings_updated ?? null,
  };
}

async function getTransfers() {
  // One combined all-league tracker — Transfers never filters by
  // league. Rows are stored per league (the same story can land in
  // several leagues' caches), so reads merge every league and dedupe:
  // news/rumours by article URL, completed deals by player+clubs+date.
  const cache = await healCache("transfers.json", "news", runNewsRefresh);
  const settings = await readSettings();
  const dedupe = (rows, keyOf) => {
    const seen = new Set();
    return rows.filter((r) => {
      const key = keyOf(r);
      return seen.has(key) ? false : (seen.add(key), true);
    });
  };
  const news = dedupe(
    (Array.isArray(cache?.news) ? [...cache.news] : [])
      // English-only (2026-12-10): dropped Portuguese source never served.
      .filter((r) => r.source !== "Notícias ao Minuto")
      .sort((a, b) => b.publishedAt - a.publishedAt),
    (r) => r.url,
  ).slice(0, 30);
  const rumours = dedupe(
    (Array.isArray(cache?.rumours) ? [...cache.rumours] : [])
      .filter((r) => r.reportedBy !== "Notícias ao Minuto")
      .sort((a, b) => b.publishedAt - a.publishedAt),
    (r) => r.url,
  ).slice(0, 30);
  const completed = dedupe(
    (Array.isArray(cache?.completed) ? [...cache.completed] : []).sort((a, b) =>
      String(b.dealDateIso ?? "").localeCompare(String(a.dealDateIso ?? "")),
    ),
    (r) => `${r.player}|${r.fromClub}|${r.toClub}|${r.dealDate}`,
  ).slice(0, 80);
  const updatedStamps = Object.keys(settings)
    .filter((k) => k === "transfers_updated" || k.startsWith("transfers_updated_"))
    .map((k) => settings[k])
    .filter((v) => typeof v === "string")
    .sort();
  return {
    news: news.map(articleOut),
    rumours: rumours.map((r) => ({ ...articleOut(r), reported_by: r.reportedBy })),
    completed: completed.map((r) => ({
      id: r.id,
      player: r.player,
      from_club: r.fromClub,
      to_club: r.toClub,
      fee: r.fee,
      deal_date: r.dealDate,
      source_url: r.sourceUrl,
    })),
    updated_at: updatedStamps[updatedStamps.length - 1] ?? null,
  };
}

async function getFollowedTeam() {
  const settings = await readSettings();
  const cache = await readCache("standings.json");
  const rows = Array.isArray(cache?.standings) ? cache.standings : [];
  // Premier League teams only, alphabetical, deduplicated — no team
  // is preselected: null until a fan picks one.
  const teams = [...new Set(
    rows.filter((r) => r.league === "premier-league").map((r) => r.team),
  )].sort((a, b) => a.localeCompare(b));
  return { team: settings.followed_team ?? null, teams };
}

async function setFollowedTeam(args) {
  const team = typeof args?.team === "string" ? args.team.trim() : "";
  if (team.length > 60) throw new Error("Team name too long.");
  const settings = await readSettings();
  if (team) {
    settings.followed_team = team;
  } else {
    delete settings.followed_team;
  }
  await writeSettings(settings);
  return { ok: true, team };
}

async function loadCachedFixturesAndStandings(leagueId) {
  const [fixturesCache, standingsCache] = await Promise.all([
    readCache("fixtures.json"),
    readCache("standings.json"),
  ]);
  const fixtures = (Array.isArray(fixturesCache?.fixtures) ? fixturesCache.fixtures : []).filter(
    (r) => !leagueId || r.league === leagueId,
  );
  const standings = (Array.isArray(standingsCache?.standings) ? [...standingsCache.standings] : [])
    .filter((r) => !leagueId || r.league === leagueId)
    .sort((a, b) => a.rank - b.rank);
  return { fixtures, standings };
}

async function getAccuracyStatus() {
  let runs = await readRuns();
  const settings = await readSettings();

  /* First open after the accuracy system ships: audit the existing
     cache so there is a real verdict on the data already live.
     (refreshData validates on each run.) */
  /* Audit fix M4 (2026-12-10): this audit path records runs and writes
     settings — if a full refresh currently holds the lock, skip it
     entirely; the in-flight refresh records the runs itself, and two
     writers read-modify-writing settings/accuracy.json lose each
     other's work. */
  if (runs.length === 0 && !(await refreshLockHeld())) {
    for (const league of LEAGUES) {
      const { fixtures, standings } = await loadCachedFixturesAndStandings(league.id);
      if (fixtures.length === 0) continue;
      const checks = runAccuracyChecks(fixtures, standings, league, null);
      const criticalFailed = checks.some((c) => c.critical && !c.passed);
      /* Audit fix (2026-12-10): the cached data's own per-league
         primary source first, not the global setting (a league's
         source is whatever published its cache). */
      const primary = settings[`primary_source_${league.id}`] ?? settings.primary_source ?? "TheSportsDB (working primary)";
      await recordRun({
        startedAt: new Date().toISOString(),
        status: criticalFailed ? "blocked" : "verified",
        primarySource: primary,
        crosscheckSource: "Recomputed table from fixtures",
        fixtures,
        standings,
        checks,
        blockedOverwrite: false,
        league,
      });
      if (league.id === LEAGUE.id && !criticalFailed) {
        settings.accuracy_status = "verified";
        settings.last_verified_at = new Date().toISOString();
        await writeSettings(settings);
      }
    }
    runs = await readRuns();
  }

  const latest = runs[0] ? runToOut(runs[0]) : null;
  const status = settings.accuracy_status ?? (latest ? latest.status : "unknown");
  const { fd, af } = configuredKeys();
  return {
    status,
    is_stale: status === "blocked" || settings.is_stale === "1",
    last_verified_at: settings.last_verified_at ?? settings.fixtures_updated ?? null,
    /* Audit fix M9 (2026-12-10): the client gates its first-load
       auto-refresh on this stamp — a full refresh only fires when
       none has succeeded in the last 6 hours. */
    last_full_refresh_at: settings.last_full_refresh_at ?? null,
    last_attempt_at: settings.last_attempt_at ?? (latest ? latest.started_at : null),
    primary_source: settings.primary_source ?? (latest ? latest.primary_source : "TheSportsDB (working primary)"),
    crosscheck_source: settings.crosscheck_source ?? (latest ? latest.crosscheck_source : "Recomputed table from fixtures"),
    /* Audit fix (2026-12-10): the top-level official_source used to
       be the Premier League's source for every caller. It stays for
       shape compatibility; official_sources carries every league's
       own source (each run in history already carries its own). */
    official_source: LEAGUE.officialSource,
    official_sources: Object.fromEntries(LEAGUES.map((l) => [l.id, l.officialSource])),
    football_data_configured: fd.length > 0,
    api_football_configured: af.length > 0,
    latest_run: latest,
    /* History = the latest run for EACH league (runs are stored
       newest-first), so every league is always represented; a single
       flat slice of the newest few runs hid whole leagues (CL,
       Ligue 1, Serie A) after repeat refreshes. */
    history: (() => {
      const seen = new Set();
      const out = [];
      for (const run of runs) {
        if (seen.has(run.league)) continue;
        seen.add(run.league);
        out.push(runToOut(run));
      }
      return out;
    })(),
    official_teams: [...OFFICIAL_TEAMS_DISPLAY],
  };
}

async function runValidation() {
  const settings = await readSettings();
  const primary = settings.primary_source ?? "TheSportsDB (working primary)";
  let plRun = null;
  let plStatus = "verified";
  for (const league of LEAGUES) {
    const { fixtures, standings } = await loadCachedFixturesAndStandings(league.id);
    const checks = runAccuracyChecks(fixtures, standings, league, null);
    const criticalFailed = checks.some((c) => c.critical && !c.passed);
    /* A league with no cached fixtures has not failed anything:
       it is still loading (first sweep accumulating, or never
       attempted) when it HAS a source — TheSportsDB, FD or AF —
       and "no_source" only when it has no source at all. The old
       code called an empty TSDB league "blocked", and that stale
       "blocked" run is what put the "didn't pass verification"
       banner on the Ligue 1 view even though nothing had been
       verified or blocked (2026-12-10). */
    const status =
      fixtures.length === 0
        ? (league.tsdbId || league.fdCode ? "loading" : "no_source")
        : criticalFailed
          ? "blocked"
          : "verified";
    const run = await recordRun({
      startedAt: new Date().toISOString(),
      status,
      primarySource: primary,
      crosscheckSource: "Recomputed table from fixtures",
      fixtures,
      standings,
      checks,
      blockedOverwrite: false,
      league,
    });
    const patch = { [`accuracy_status_${league.id}`]: status };
    if (league.id === LEAGUE.id) {
      plRun = run;
      plStatus = status;
      if (!criticalFailed) {
        patch.accuracy_status = "verified";
        patch.last_verified_at = new Date().toISOString();
        patch.is_stale = "0";
      } else {
        patch.accuracy_status = "blocked";
        patch.is_stale = "1";
      }
    }
    Object.assign(settings, patch);
  }
  await writeSettings(settings);
  return { run: plRun, status: plStatus };
}

/* Podcasts media library — reads ONLY the media.json cache the
   refresh writes (rolling 3 latest episodes per podcast show).
   Podcasts only since 2026-12-10 (owner request): the YouTube /
   Watch library was removed, so there is no youtube_videos field
   and no channel list anywhere in this function. A missing cache
   self-heals with one media scan, bounded like every other read. */
async function getMediaLibrary() {
  const cache = await healCache("media.json", "media", async () => {
    await scanMediaLibrary(new Date().toISOString());
  });
  const settings = await readSettings();
  const shows = cache?.shows ?? {};
  return {
    podcast_episodes: Object.entries(shows)
      // English-only (2026-12-10): the removed German show never served.
      .filter(([show_id]) => show_id !== "kicker-meets-dazn")
      .map(([show_id, episodes]) => ({
        show_id,
        episodes: Array.isArray(episodes) ? episodes : [],
      })),
    updated_at: settings.media_podcasts_updated ?? cache?.updatedAt ?? null,
  };
}

/* Indie Voices — reads ONLY the indie_posts.json cache the refresh
   writes (latest FREE post per independent writer, audience
   "everyone" only — never a paywalled post). Same response shape
   as the Muse getIndiePosts action. A missing cache self-heals
   with one indie scan, bounded like every other read; a source
   with no stored post is absent, and the client shows its
   link-out card instead — no headline is ever invented. */
async function getIndiePosts() {
  const cache = await healCache("indie_posts.json", "indie", async () => {
    await scanIndiePosts(new Date().toISOString());
  });
  const settings = await readSettings();
  const posts = Array.isArray(cache?.posts) ? cache.posts : [];
  return {
    posts: posts.map((r) => ({
      source_id: r.source_id,
      headline: r.headline,
      snippet: r.snippet,
      url: r.url,
      published_at: r.published_at,
    })),
    updated_at: settings.indie_posts_updated ?? cache?.updatedAt ?? null,
  };
}

export default async (req) => {
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });
  let body;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "Invalid request" });
  }
  const action = typeof body?.action === "string" ? body.action : "";
  const args = body?.args && typeof body.args === "object" ? body.args : {};
  try {
    switch (action) {
      case "getNews":
        return json(200, await getNews(args));
      case "getTeams":
        return json(200, await getTeams());
      case "getFixtures":
        return json(200, await getFixtures(args));
      case "getStandings":
        return json(200, await getStandings(args));
      case "getTransfers":
        return json(200, await getTransfers());
      case "getMediaLibrary":
        return json(200, await getMediaLibrary());
      case "getIndiePosts":
        return json(200, await getIndiePosts());
      case "getFollowedTeam":
        return json(200, await getFollowedTeam());
      case "setFollowedTeam":
        return json(200, await setFollowedTeam(args));
      case "getAccuracyStatus":
        return json(200, await getAccuracyStatus());
      case "runValidation":
        return json(200, await runValidation());
      case "refreshData":
        /* 2026-12-10 force diagnosis: this action used to call
           runFullRefresh() unconditionally, so every app open whose
           auto-refresh fired — plus every heal — raced the lock
           alongside the browser instant scan, the scheduled run
           and the hourly news refresh. If a run is already in
           flight, answer already_running here instead of joining
           the race; the in-flight run will publish. (The App
           already gates on last_full_refresh_at, but that stamp
           is null until a full refresh has ever completed, so
           every open fired while the app was stuck.) */
        if (await refreshLockHeld()) {
          return json(200, {
            ok: true,
            already_running: true,
            message: "A refresh is already running — no second scan was started; the in-flight run will publish.",
          });
        }
        /* Per-league refresh (2026-12-10): refreshData({ league })
           refreshes one league only. Unknown ids are a 400, never
           a silent full refresh. */
        if (typeof args?.league === "string" && args.league !== "") {
          if (!LEAGUES.some((l) => l.id === args.league)) {
            return json(400, { error: `Unknown league: ${args.league}` });
          }
          return json(200, await runFullRefresh(args.league));
        }
        return json(200, await runFullRefresh());
      default:
        return json(404, { error: "Unknown action" });
    }
  } catch (err) {
    return json(502, { error: err instanceof Error ? err.message : "Something went wrong — please try again." });
  }
};
