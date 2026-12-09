/* ChipKick — news-scheduled.js (Netlify export)
 *
 * The scheduled twin of news.js. Netlify refuses HTTP calls to
 * any function that carries a schedule (a browser GET returns
 * 403), so a scheduled function can never be run on demand from a
 * browser. The split that fixes that: THIS file carries the
 * schedule and nothing else — its handler simply runs news.js,
 * the exact same code, the exact same Blobs writes (store
 * "chipkick-football", keys "news.json" / "transfers.json").
 * news.js itself carries no schedule, so it stays a plain HTTP
 * function and opening /.netlify/functions/news in a browser runs
 * the same refresh on demand.
 *
 * Schedule: hourly — news is the only cache that goes stale fast.
 */
import runNews from "./news.js";

export const config = { schedule: "@hourly" };

export default async (req, context) => runNews(req, context);
