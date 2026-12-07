/* ChipKickMedia — fixtures-scheduled.js (Netlify export)
 *
 * The scheduled twin of fixtures.js. Netlify refuses HTTP
 * calls to any function that carries a schedule (a browser GET
 * returns 403), so a scheduled function can never be run on
 * demand from a browser. The split that fixes that: THIS file
 * carries the schedule and nothing else — its handler simply
 * runs fixtures.js, the exact same code, the exact same Blobs
 * write (store "chipkickmedia", key "fixtures.json").
 * fixtures.js itself carries no schedule, so it stays a plain
 * HTTP function and opening /.netlify/functions/fixtures in a
 * browser runs the same refresh on demand.
 *
 * Schedule unchanged: Tuesday and Friday at 6am Adelaide time
 * (ACDT, UTC+10:30 — Monday and Thursday 19:30 UTC).
 */
import runFixtures from "./fixtures.js";

export const config = { schedule: "30 19 * * 1,4" };

export default async (req, context) => runFixtures(req, context);
