/* ChipKickMedia — Netlify export shim for "@hatch/space-sdk/client".
 *
 * Used ONLY by the Netlify static build (client/build-netlify.mjs
 * redirects the SDK client import here). The Muse build never sees
 * this file — it bundles the real SDK, whose action client talks to
 * the Muse server actions.
 *
 * On Netlify there is no Muse server. This shim's action client
 * speaks to the Netlify functions instead, with the same call
 * shape the app already uses (api.getNews({}), api.getStandings({}),
 * api.requestInvoice({...}), …):
 * - Read actions go to netlify/functions/data.js, which serves the
 *   Blobs caches written by the scheduled functions (standings.json
 *   / fixtures.json / news.json) plus the podcast-episode and
 *   radio-station lookups, which are fetched server-side there.
 * - requestInvoice posts to netlify/functions/request-invoice.js,
 *   the existing Gmail-API invoice function.
 * Errors are thrown as plain Errors carrying the function's own
 * message, which is what the app's mutation onError renders.
 */
import "./space-sdk-styles.css";
import { QueryClient } from "@tanstack/react-query";

export const spaceQueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    },
  },
});

/* The audit-settle probe the Muse shell reads — a no-op count on
   Netlify, where there is no shell audit. Kept so any code that
   installs it behaves the same in both builds. */
if (typeof window !== "undefined" && typeof window.__hatchAuditSettle !== "function") {
  window.__hatchAuditSettle = () =>
    spaceQueryClient.isFetching() + spaceQueryClient.isMutating();
}

export class SpaceActionError extends Error {
  status;
  constructor(message, status) {
    super(message);
    this.name = "SpaceActionError";
    this.status = status;
  }
}

export function setFailureNoticeText() {
  /* No Muse failure-notice host on Netlify; mutations in this app
     all render their own onError messages next to their controls. */
}

async function postJson(url, payload) {
  let res;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      /* Hard timeout: without one, a stalled function invocation
         or a dead connection on flaky mobile data leaves the
         fetch pending forever — React Query never settles, and
         the app sat on its "Loading…" screen indefinitely (the
         stuck first-load bug, 2026-12-08). 20 seconds is far
         beyond any healthy read of the Blobs caches; the refresh
         actions are the only slow calls, and when one times out
         the app's first-load error state offers a Try again while
         the scheduled scans keep filling the caches. */
      signal: AbortSignal.timeout(20000),
    });
  } catch (err) {
    if (err && (err.name === "TimeoutError" || err.name === "AbortError")) {
      throw new SpaceActionError("The server took too long to respond — please try again.", 0);
    }
    throw new SpaceActionError("Could not reach the server — please try again.", 0);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      body && typeof body.error === "string" && body.error
        ? body.error
        : "Something went wrong — please try again.";
    throw new SpaceActionError(message, res.status);
  }
  return body;
}

export function createActionClient() {
  return new Proxy(
    {},
    {
      get(_target, action) {
        if (typeof action !== "string") return undefined;
        return async (args = {}) => {
          if (action === "requestInvoice") {
            await postJson("/.netlify/functions/request-invoice", args);
            return { ok: true };
          }
          return postJson("/.netlify/functions/data", { action, args });
        };
      },
    },
  );
}
