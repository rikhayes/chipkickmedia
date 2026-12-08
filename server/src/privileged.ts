import { definePrivilegedContracts, definePrivilegedHandlers, z } from "@hatch/space-sdk";

/* Host-only capabilities for the ChipKickMedia server. Action code
   never reads the process environment directly; it declares these
   contracts and calls ctx.executePrivileged, and the handlers here
   run in the privileged bundle. */

export const contracts = definePrivilegedContracts({
  /* The football-data.org API key for the EPL ladders and fixtures.
     The key lives only in the server environment
     (FOOTBALL_DATA_API_KEY — the Netlify env var when the app is
     exported there); it is never in app code and never reaches the
     browser. Returns null when no key is configured, in which case
     the EPL fetchers use TheSportsDB's free public API instead. */
  getFootballDataKey: {
    request: z.object({}),
    response: z.object({ key: z.string().nullable() }),
  },
  /* The API-Football key for the two leagues football-data.org
     does not carry (A-League Men, A-League Women). Same rule as
     above: the key lives only in the server environment
     (API_FOOTBALL_KEY — the Netlify env var when the app is
     exported there), never in app code, never sent to the
     browser. Returns null when no key is configured, in which
     case the A-League leagues are skipped and every other league
     is unaffected. */
  getApiFootballKey: {
    request: z.object({}),
    response: z.object({ key: z.string().nullable() }),
  },
});

export const handlers = definePrivilegedHandlers(contracts, {
  getFootballDataKey: () => {
    const raw = process.env.FOOTBALL_DATA_API_KEY;
    const key = typeof raw === "string" && raw.trim() ? raw.trim() : null;
    return { key };
  },
  getApiFootballKey: () => {
    const raw = process.env.API_FOOTBALL_KEY;
    const key = typeof raw === "string" && raw.trim() ? raw.trim() : null;
    return { key };
  },
});
