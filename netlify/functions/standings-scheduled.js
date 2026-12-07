/* ChipKickMedia — standings-scheduled.js (Netlify export)
 *
 * The scheduled twin of standings.js. Netlify refuses HTTP
 * calls to any function that carries a schedule (a browser GET
 * returns 403), so a scheduled function can never be run on
 * demand from a browser. The split that fixes that: THIS file
 * carries the schedule and nothing else — its handler simply
 * runs standings.js, the exact same code, the exact same Blobs
 * write (store "chipkickmedia", key "standings.json").
 * standings.js itself carries no schedule, so it stays a plain
 * HTTP function and opening /.netlify/functions/standings in a
 * browser runs the same refresh on demand.
 *
 * Schedule unchanged: daily at 6am Adelaide time (ACDT,
 * UTC+10:30 — 19:30 UTC the previous day).
 */
import runStandings from "./standings.js";

export const config = { schedule: "30 19 * * *" };

export default async (req, context) => runStandings(req, context);
