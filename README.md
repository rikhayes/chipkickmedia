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

## Deploying to Netlify

The Netlify export uses the scheduled functions in
`netlify/functions/` (see `netlify.toml`):

- `news.js` — hourly (`@hourly`); writes `news.json` to Netlify Blobs.
- `standings.js` — daily 6am Adelaide; writes `standings.json`.
- `fixtures.js` — Tue & Fri 6am Adelaide; writes `fixtures.json`.
- `request-invoice.js` — sends Support invoice-request emails via the
  Gmail API.

The exported front-end reads only those Blobs caches — it never calls
upstream APIs from the browser.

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
