/* ChipKick — refresh-scheduled.js (Netlify export)
 *
 * The scheduled twin of refresh.js. Netlify refuses HTTP calls
 * to any function that carries a schedule (a browser GET returns
 * 403), so a scheduled function can never be run on demand from a
 * browser. The split that fixes that: THIS file carries the
 * schedule and nothing else — its handler simply runs refresh.js,
 * the exact same code, the exact same Blobs writes (store
 * "chipkick-football"). refresh.js itself carries no schedule, so
 * it stays a plain HTTP function and opening
 * /.netlify/functions/refresh in a browser runs the same full
 * refresh on demand.
 *
 * Schedule: daily at 6am Adelaide time (ACDT, UTC+10:30 — 19:30
 * UTC the previous day).
 *
 * Rotation (2026-12-10, Rik): the scheduled run refreshes ONE
 * league per day, rotating in popularity order — Premier League,
 * Champions League, Europa League, La Liga, Serie A, Bundesliga,
 * Ligue 1, Primeira Liga — so over 8 days every league gets a
 * full refresh, and per-league runs a day apart can never collide
 * on the lock the way back-to-back full runs did. The pointer
 * lives in settings (scheduled_rotation_index) and is advanced
 * before the run by runScheduledRotation() in refresh.js; the
 * hourly news refresh stays separate. A rotating run never does
 * the Podcasts media scan (per-league runs never do) — media
 * is scanned 3x/week (Mon/Wed/Fri, Adelaide) by the
 * media-scheduled.js twin at 06:30, keeping the 3 most recent
 * episodes per podcast show (and the latest Indie Voices free
 * post per writer) — or by a manual full refresh
 * (open /.netlify/functions/refresh with no ?league= parameter)
 * on a scan day, or with ?media=1 on any day.
 * Manual staggered scans use ?league=<id> in the same order,
 * spaced a minute or two apart, never back-to-back.
 */
import { runScheduledRotation } from "./refresh.js";

export const config = { schedule: "30 19 * * *" };

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

export default async () => {
  const startedAt = Date.now();
  try {
    const summary = await runScheduledRotation();
    return json(200, {
      ...summary,
      message: `Scheduled rotation refreshed ${summary.scheduled_league} in ${Math.round((Date.now() - startedAt) / 100) / 10}s — ${summary.fixtures} fixtures, ${summary.standings} table rows; accuracy: ${summary.accuracy_status} (${summary.checks_passed}/${summary.checks_total} checks, primary: ${summary.primary_source}). Next: ${summary.scheduled_rotation_next}.`,
    });
  } catch (err) {
    return json(502, {
      error: err instanceof Error ? err.message : "Scheduled rotation refresh failed — the last good caches were kept.",
    });
  }
};
