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
 */
import runRefresh from "./refresh.js";

export const config = { schedule: "30 19 * * *" };

export default async (req, context) => runRefresh(req, context);
