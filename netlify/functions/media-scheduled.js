/* ChipKick — media-scheduled.js (Netlify export)
 *
 * The scheduled twin for the Podcasts media scan. Netlify
 * refuses HTTP calls to any function that carries a schedule (a
 * browser GET returns 403), so the schedule lives here and nowhere
 * else — its handler simply runs runMediaScan() from refresh.js,
 * the exact same scan code and the exact same Blobs write (store
 * "chipkick-football", key "media.json"). refresh.js itself carries
 * no schedule, so it stays a plain HTTP function.
 *
 * Schedule: Mon / Wed / Fri at 06:30 Adelaide time (owner choice,
 * 2026-12-10 — the media scan runs 3x/week, not daily, and each
 * scan keeps only the 3 most recent episodes per podcast show).
 * The Indie Voices scan runs in the same invocation (same
 * Mon/Wed/Fri cadence). Podcasts only since 2026-12-10: the
 * YouTube/Watch scan was removed. 06:30 ACDT (UTC+10:30) is
 * 20:00 UTC the previous day,
 * so the cron is "0 20 * * 0,2,4" (Sun/Tue/Thu UTC = Mon/Wed/Fri
 * Adelaide). The 30-minute offset from the 06:00 rotating refresh
 * keeps the two runs off the same global lock. NOTE (same accepted
 * drift as the other crons): in winter (AEST, UTC+9:30) this fires
 * at 05:30 Adelaide instead of 06:30 — the scan still runs 3x/week.
 *
 * A manual full refresh (/.netlify/functions/refresh with no
 * ?league=) also scans media (and indies) on Mon/Wed/Fri scan days,
 * and ?media=1 forces it on any day; per-league and rotating runs
 * never scan media.
 */
import { runMediaScan } from "./refresh.js";

export const config = { schedule: "0 20 * * 0,2,4" };

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

export default async () => {
  const startedAt = Date.now();
  try {
    const summary = await runMediaScan();
    return json(200, {
      ...summary,
      message: summary.already_running
        ? "A refresh is already running — no media scan was started; the in-flight run will publish."
        : `Media scan ran in ${Math.round((Date.now() - startedAt) / 100) / 10}s — ${summary.media_podcasts} podcast lists updated (3 most recent each), ${summary.indie_posts} Indie Voices posts updated.`,
    });
  } catch (err) {
    return json(502, {
      error: err instanceof Error ? err.message : "Media scan failed — the last good media cache was kept.",
    });
  }
};
