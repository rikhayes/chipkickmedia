/* ChipKick — news.js (Netlify export)
 *
 * Runs hourly ("@hourly") AND on demand. Netlify refuses HTTP
 * calls to any function that carries a schedule (a browser GET
 * returns 403), so the schedule does NOT live in this file: it
 * lives in news-scheduled.js, a thin scheduled twin that imports
 * this module's default export and runs the exact same code. This
 * file itself is a plain HTTP function, so opening
 * /.netlify/functions/news in a browser runs the refresh
 * immediately and returns a short JSON summary.
 *
 * The refresh itself lives in refresh.js (runNewsRefresh): it
 * re-fetches the spoiler-free news for all eight leagues (BBC Sport,
 * The Guardian, Sky Sports, ESPN and league sources) and the three
 * transfer lists per league, and
 * writes the news.json / transfers.json caches in the Netlify
 * Blobs store "chipkick-football". The exported front-end reads
 * ONLY those caches (via data.js).
 */
import { runNewsRefresh } from "./refresh.js";

export default async () => {
  const startedAt = Date.now();
  try {
    const { updated, failed, alreadyRunning } = await runNewsRefresh();
    return new Response(
      JSON.stringify({
        ok: true,
        updated,
        failed,
        already_running: alreadyRunning === true,
        message: alreadyRunning
          ? "A refresh is already running — no second scan was started; the in-flight run will publish."
          : `News refresh ran in ${Math.round((Date.now() - startedAt) / 100) / 10}s — refreshed: ${updated.join(", ") || "nothing"}${failed.length ? `; failed (last good cache kept): ${failed.join(", ")}` : ""}.`,
      }),
      { status: 200, headers: { "content-type": "application/json", "cache-control": "no-store" } },
    );
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: err instanceof Error ? err.message : "News refresh failed — the last good caches were kept.",
      }),
      { status: 502, headers: { "content-type": "application/json", "cache-control": "no-store" } },
    );
  }
};
