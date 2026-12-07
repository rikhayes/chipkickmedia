# ChipKickMedia

ChipKickMedia is a sports news, fixtures, standings, podcasts and live
radio app for AFL, AFLW, BBL and EPL, owned and run by
**Heat Street Productions** (the parent company for ChipKickMedia).
Business contact for all enquiries: **info@heatstreet.com.au**.

- **Home** — pick one team per league (or Skip); Home shows one line
  per picked team with its next game in Melbourne time
  (Australia/Melbourne). Picks and the picker's open/closed state are
  saved on-device.
- **News** — headline + short snippet + source + time + a link to the
  original article on the publisher's own site. Stories come only from
  official publisher RSS feeds on an allowlist, pass paywall and
  readability filters, and are refreshed hourly. No full articles, no
  publisher photos, nothing republished.
- **Podcasts** — independent shows streamed in-app from the creators'
  own public RSS feeds (plays count on the creators' stats). Each
  show lists its 5 most recent episodes, with a "View full library"
  link to its Apple Podcasts page.
- **Radio** — ABC Sport only, playing the ABC's official stream direct
  from the broadcaster to the listener's device. No audio is hosted,
  recorded or proxied by the app, and no ads are stripped.
- **Support** — voluntary, PayID only (info@heatstreet.com.au) from
  the supporter's own bank app. No payment processor, no amounts in
  the app, nothing tracked. An optional Request Invoice form emails
  Heat Street Productions; payment is still made by PayID.

## Running locally

The app is a TypeScript web artifact (React client + typed server
actions + SQLite via Drizzle). With Bun installed:

```sh
bun install
```

The client lives in `client/`, server actions in `server/src/`, the
schema in `server/src/schema.ts`, and migrations in `drizzle/`.

To build the Netlify static front-end locally (the same build
Netlify runs):

```sh
bun run build:netlify
```

That writes the publishable site to `client/dist-netlify/`.

## Deploying to Netlify

Import this repository in Netlify (Add new site → Import an
existing project → GitHub → `rikhayes/chipkickmedia`). Everything
Netlify needs is already in `netlify.toml` — no build settings to
type in:

- **Build command:** `bun run build:netlify`
- **Publish directory:** `client/dist-netlify`
- **Functions directory:** `netlify/functions`

How the export works: the Muse-only `@hatch/space-sdk` package is
not listed in `package.json` at all — an earlier optional `file:`
dependency still made Bun try to extract its tarball on Netlify
and fail the install, so it was removed entirely; there is also no
committed `bun.lock` (the local Bun's lockfile version is newer
than Netlify's Bun can parse), so installs resolve fresh. The Netlify build
(`client/build-netlify.mjs`) bundles the same client with its two
SDK imports redirected to the shims in `netlify/shims/`, whose
action client talks to the Netlify functions instead of Muse
server actions. There is no Muse server or SQLite on Netlify.

The Netlify functions in `netlify/functions/`:

- `news.js` — hourly (`@hourly`); writes `news.json` to Netlify Blobs.
- `standings.js` — daily 6am Adelaide; writes `standings.json`.
- `fixtures.js` — Tue & Fri 6am Adelaide; writes `fixtures.json`.
- `news-scheduled.js` / `standings-scheduled.js` /
  `fixtures-scheduled.js` — thin scheduled twins carrying the
  three schedules above (unchanged) and running the main
  functions' exact code. The schedules live on the twins because
  Netlify refuses HTTP calls to any function carrying a schedule
  (browser GET = 403); with no schedule on the main functions, a
  browser GET to `/.netlify/functions/news` (or `standings` /
  `fixtures`) runs that refresh on demand and returns a short
  JSON success message.
- `data.js` — the front-end's read endpoint: serves the Blobs
  caches above (standings / fixtures / news), the podcast episodes
  (fetched server-side from the creators' own RSS feeds) and the
  ABC Sport radio station. It never calls the upstream sports APIs.
- `request-invoice.js` — sends Support invoice-request emails via
  the Gmail API.

The exported front-end reads only those Blobs caches via `data.js`
— it never calls upstream APIs from the browser. On a brand-new
site the caches are empty until the first scheduled run, so the
app shows its empty states; any of the three refreshes can also
be run straight away by opening its function URL in a browser —
`/.netlify/functions/standings`, `/.netlify/functions/fixtures`,
`/.netlify/functions/news` — which runs it immediately and
returns a short JSON success message.

### Environment variables (set in Netlify site settings, never in code)

- `FOOTBALL_DATA_API_KEY` — football-data.org token for the EPL
  ladder and fixtures. Without it, the EPL falls back to
  TheSportsDB's free endpoints.
- `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN` —
  Gmail API credentials used by `request-invoice.js` to send invoice
  requests to info@heatstreet.com.au. Without them the function
  returns 503 rather than pretending to send.

## Data sources

- AFL / AFLW ladders and fixtures: Squiggle's public API and the
  AFL's own API. BBL: Cricket Australia's API. EPL: football-data.org
  (licensed, key above) with TheSportsDB fallback. Scores, fixtures
  and standings are facts, shown with source credit and a link to the
  official ladder.
- News: official publisher RSS feeds only (allowlist in
  `server/src/actions.ts` and `netlify/functions/news.js`).
- Radio: the ABC Sport station list is resolved server-side through
  the Radio Browser directory; audio streams direct from the ABC.

## Legal notes

News headlines and snippets belong to their publishers; the app shows
headline + snippet + source + link only. Radio belongs to the
broadcaster. Podcasts belong to their creators and play from the
creators' own feeds. The app carries a full About page (Hamburger →
Settings → About the App) with the news, radio, scores, sponsor,
affiliate, support and privacy disclosures and the takedown contact:
info@heatstreet.com.au.
