/* ChipKickMedia — data.js (Netlify export)
 *
 * The read endpoint for the exported static front-end. The Muse
 * app reads the same data through its typed server actions; on
 * Netlify there is no Muse server, so the front-end's action
 * client (netlify/shims/space-sdk-client.js) POSTs { action, args }
 * here and this function answers with the exact response shapes
 * the client already expects:
 *
 * - getStandings / getFixtures / getNews read ONLY the Blobs
 *   caches the refresh functions write (store "chipkickmedia":
 *   standings.json / fixtures.json / news.json). This function
 *   never calls the upstream sports APIs — refreshing stays with
 *   standings.js (daily 6am Adelaide), fixtures.js (Tue & Fri 6am
 *   Adelaide) and news.js (hourly), exactly as scheduled via
 *   their *-scheduled.js twins, and each can also be run on
 *   demand with a browser GET to its own function URL.
 * - refreshStandings / refreshFixtures / refreshNews /
 *   refreshAllCaches run the three refresh functions in-process
 *   (the same modules the scheduled twins run — identical code,
 *   identical Blobs writes) and answer with the Muse actions'
 *   { updated, failed } shape. This backs the app's "Refresh now"
 *   button, so a brand-new site can fill its caches on demand
 *   instead of waiting for the first scheduled scan.
 * - getPodcastEpisodes / getPodcastLatestEpisodes fetch the shows'
 *   own public RSS feeds server-side (the browser cannot, CORS)
 *   and return the latest episodes; audio itself streams direct
 *   from the creators' own hosts to the listener, never through
 *   Netlify.
 * - getRadioStations returns the single station, ABC Sport,
 *   confirmed server-side through the Radio Browser directory
 *   (directory only — not a rebroadcast licence) with the
 *   build-time-verified ABC stream as fallback, mirroring the
 *   Muse app. Audio streams direct from the ABC to the device.
 * - listArticles / listArchivedArticles / getArticle return the
 *   empty results the Muse app also returns: every in-house
 *   ChipKickMedia-written article was removed on 2026-12-07, so
 *   Home shows only the official external news.
 *
 * A cache file that has not been written yet (a brand-new site
 * before its first scheduled run) is refreshed on the spot: the
 * read runs that cache's refresh function in-process first, then
 * serves what it wrote, so a first load populates itself. Only if
 * that refresh also fails does the read fall back to empty ladders
 * / fixture sets / sports with a null updatedAt — the app's honest
 * empty state with its own retry, never an error page. The app
 * likewise triggers refreshAllCaches itself on first load when a
 * cache has never been fetched.
 */
import { getStore } from "@netlify/blobs";
import runStandings from "./standings.js";
import runFixtures from "./fixtures.js";
import runNews from "./news.js";

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

const LADDER_META = [
  { key: "afl", label: "AFL — 2026 Final Ladder", officialUrl: "https://www.afl.com.au/ladder" },
  { key: "aflw", label: "AFLW — 2026 Final Ladder", officialUrl: "https://www.afl.com.au/aflw/ladder" },
  { key: "bbl", label: "BBL — 2026/27 Live Ladder", officialUrl: "https://www.cricket.com.au/big-bash/ladder" },
  { key: "epl", label: "EPL — 2026/27 Live Ladder", officialUrl: "https://www.premierleague.com/en/tables/premier-league" },
];
const FIXTURE_META = [
  { key: "afl", label: "AFL — 2027 Fixtures" },
  { key: "aflw", label: "AFLW — Fixtures & Results" },
  { key: "bbl", label: "BBL — 2026/27 Fixtures" },
  { key: "epl", label: "EPL — 2026/27 Fixtures" },
];
const NEWS_KEYS = ["afl", "aflw", "bbl", "epl"];

async function readCache(key) {
  try {
    const store = getStore("chipkickmedia");
    return await store.get(key, { type: "json" });
  } catch {
    return null;
  }
}

/* The scheduled writers stamp each entry with fetchedAt (and,
   since the export prep, updatedAt as well); the client shape
   calls it updatedAt. Accept either, prefer updatedAt. */
const stampOf = (entry) => entry?.updatedAt ?? entry?.fetchedAt ?? null;

/* First-load self-heal: a read that finds NO cache file at all
   (a brand-new site whose Blobs are still empty, before the first
   scheduled scan) runs that cache's refresh in-process — the same
   modules the scheduled twins run, with the same Blobs writes —
   and then re-reads, so the first visitor's feed populates itself
   instead of sitting empty until the next scheduled run. Only a
   completely missing file triggers this; a cache that exists (even
   with a sport legitimately holding no stories) is served as-is.
   Concurrent first reads share one in-flight refresh per cache,
   and a failed refresh leaves the honest empty shape — the app's
   own first-load retry state takes over from there. */
const inflightRefreshes = new Map();
function refreshCacheOnce(name, run) {
  if (!inflightRefreshes.has(name)) {
    inflightRefreshes.set(
      name,
      (async () => {
        try {
          await callRefresh(run);
        } catch {
          /* the refresh failed — the empty state stands */
        }
        inflightRefreshes.delete(name);
      })(),
    );
  }
  return inflightRefreshes.get(name);
}

async function getStandings() {
  let cache = await readCache("standings.json");
  if (!cache) {
    await refreshCacheOnce("standings", runStandings);
    cache = await readCache("standings.json");
  }
  const byKey = new Map((cache?.ladders ?? []).map((l) => [l.key, l]));
  return {
    ladders: LADDER_META.map((meta) => {
      const entry = byKey.get(meta.key);
      const rows = Array.isArray(entry?.rows)
        ? entry.rows.map((r) => ({
            ...r,
            pct: r.pct ?? null,
            nrr: r.nrr ?? null,
            gd: r.gd ?? null,
            group: r.group ?? null,
            winPct: r.winPct ?? null,
            gb: r.gb ?? null,
            last10: r.last10 ?? null,
          }))
        : [];
      return {
        key: meta.key,
        label: entry?.label ?? meta.label,
        officialUrl: entry?.officialUrl ?? meta.officialUrl,
        updatedAt: stampOf(entry),
        rows,
      };
    }),
  };
}

async function getFixtures() {
  let cache = await readCache("fixtures.json");
  if (!cache) {
    await refreshCacheOnce("fixtures", runFixtures);
    cache = await readCache("fixtures.json");
  }
  const byKey = new Map((cache?.sets ?? []).map((s) => [s.key, s]));
  return {
    sets: FIXTURE_META.map((meta) => {
      const entry = byKey.get(meta.key);
      return {
        key: meta.key,
        label: entry?.label ?? meta.label,
        updatedAt: stampOf(entry),
        upcoming: Array.isArray(entry?.upcoming) ? entry.upcoming : [],
        results: Array.isArray(entry?.results) ? entry.results : [],
      };
    }),
  };
}

async function getNews() {
  let cache = await readCache("news.json");
  if (!cache) {
    await refreshCacheOnce("news", runNews);
    cache = await readCache("news.json");
  }
  const byKey = new Map((cache?.sports ?? []).map((s) => [s.key, s]));
  return {
    sports: NEWS_KEYS.map((key) => {
      const entry = byKey.get(key);
      const items = (Array.isArray(entry?.items) ? entry.items : []).map((item, i) => ({
        /* The Muse shape carries a numeric id per story; the Blobs
           cache does not store one, so the position in the sport's
           list stands in — it is only used as a render key. */
        id: i + 1,
        tier: typeof item.tier === "number" ? item.tier : 1,
        headline: item.headline,
        excerpt: item.excerpt ?? "",
        imageUrl: null, // text-only cards — no publisher photos, ever
        sourceName: item.sourceName,
        url: item.url,
        publishedAt: item.publishedAt,
      }));
      return { key, updatedAt: stampOf(entry), items };
    }),
  };
}

/* ------------------------------------------------------------------ */
/* Podcasts — the same independent shows and the same RSS parsing   */
/* as the Muse app's podcast actions (server/src/actions.ts). Feed  */
/* URLs were resolved via the Apple Podcasts directory and verified */
/* to serve real episodes with direct audio enclosures. Episodes    */
/* play from the creators' own feeds; nothing is re-hosted.         */
/* ------------------------------------------------------------------ */

const PODCAST_FEEDS = {
  backchat: "https://feeds.megaphone.fm/PCPYT1227727649",
  "junktime-afl": "https://feeds.acast.com/public/shows/dac4772b-9ec4-457c-9eff-aebd3e9f4383",
  "how-goods-footy": "https://feeds.acast.com/public/shows/e2498e48-c302-4768-a83b-71efc52502f1",
  "dan-does-footy": "https://www.omnycontent.com/d/playlist/d3d56d8d-11c9-411a-aade-af8f001be4a7/2799a765-2d0d-4c71-bfbe-b11100610430/692a7f13-ed62-4422-a93c-b11100625824/podcast.rss",
  "through-the-banner": "https://anchor.fm/s/25a962ec/podcast/rss",
  "zero-hanger": "https://anchor.fm/s/11321096c/podcast/rss",
  "hawk-talk": "https://feeds.acast.com/public/shows/61f4d262b5ab510012ce59c5",
  "true-bloods": "https://feeds.acast.com/public/shows/63cef7e2b03a6e0012034f2a",
  "purple-reign": "https://feeds.megaphone.fm/PCPYT6677208694",
  "saints-tv": "https://feeds.megaphone.fm/PCPYT1336597132",
  "don-the-stat": "https://feed.podbean.com/donthestat/feed.xml",
  "the-deebrief": "https://feeds.megaphone.fm/PCPYT5331066689",
  "the-roar-deal": "https://anchor.fm/s/ced77b4c/podcast/rss",
  "richmond-tiger-talk": "https://feed.podbean.com/richo/feed.xml",
  crowvid: "https://www.spreaker.com/show/5430387/episodes/feed",
  eaglenation: "https://feeds.soundcloud.com/users/soundcloud:users:339363292/sounds.rss",
  "feral-cats": "https://rss.pdrl.fm/1924ec/feeds.libsyn.com/173303/rss/?redirect=false",
  "baggers-chat": "https://anchor.fm/s/64a62e94/podcast/rss",
  "hashtag-kangaroos": "https://anchor.fm/s/6c2138f8/podcast/rss",
  "never-surrender": "https://anchor.fm/s/e74491ec/podcast/rss",
  "the-salty-bulldog": "https://anchor.fm/s/4af540d4/podcast/rss",
  "turnover-the-tape": "https://rss.buzzsprout.com/1727183.rss",
  "pies-nation": "https://feeds.megaphone.fm/PCPYT1869255537",
  "the-creedcast": "https://feeds.transistor.fm/the-creedcast",
  "craft-of-the-draft": "https://anchor.fm/s/11320f134/podcast/rss",
  tradies: "https://feeds.megaphone.fm/CRDOR1818502115",
  "surges-sixes": "https://feeds.acast.com/public/shows/64e322b689247600117c663d",
  "sc-playbook-cricket": "https://anchor.fm/s/1199ebd20/podcast/rss",
  "the-grade-cricketer": "https://www.omnycontent.com/d/playlist/d3d56d8d-11c9-411a-aade-af8f001be4a7/f9ddc13f-8a37-4937-81c7-b081006fa5c2/ebea9171-5a2f-4a13-96e0-b081006fa5e8/podcast.rss",
  "all-over-bar-cricket": "https://feeds.acast.com/public/shows/6858ed4c8d560ebfbb0aac07",
  "epl-weekly": "https://feeds.acast.com/public/shows/689e1958aabbc2ace33e2044",
  "epl-index": "https://feeds.megaphone.fm/COMG5825583607",
  "average-aussies": "https://rss.libsyn.com/shows/430254/destinations/3585954.xml",
  "football-social-daily": "https://feeds.megaphone.fm/COMG9297908545",
  "back-post": "https://feeds.acast.com/public/shows/69205cae087c4173ab65ad93",
  "anfield-wrap": "https://feeds.megaphone.fm/COMG6516013185",
};

function decodeEntities(s) {
  return s
    .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&rsquo;/g, "’")
    .replace(/&lsquo;/g, "‘")
    .replace(/&rdquo;/g, "”")
    .replace(/&ldquo;/g, "“")
    .replace(/&hellip;/g, "…")
    .replace(/&mdash;/g, "—")
    .replace(/&ndash;/g, "–")
    .replace(/&amp;/g, "&")
    .trim();
}

function tagText(block, tag) {
  const m = block.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  if (!m || m[1] === undefined) return null;
  let raw = m[1].trim();
  const cdata = raw.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
  if (cdata && cdata[1] !== undefined) raw = cdata[1];
  return decodeEntities(raw);
}

function parseDurationSecs(raw) {
  if (!raw) return null;
  const t = raw.trim();
  if (/^\d+(\.\d+)?$/.test(t)) return Math.round(Number(t));
  const parts = t.split(":").map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n))) return null;
  if (parts.length === 3) return (parts[0] ?? 0) * 3600 + (parts[1] ?? 0) * 60 + (parts[2] ?? 0);
  if (parts.length === 2) return (parts[0] ?? 0) * 60 + (parts[1] ?? 0);
  return null;
}

function durationLabel(secs) {
  if (secs === null || secs <= 0) return null;
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) return `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function parseFeedEpisodes(xml, limit) {
  const blocks = xml.split(/<item[\s>]/).slice(1);
  const episodes = [];
  for (const block of blocks) {
    if (episodes.length >= limit) break;
    const enc = block.match(/<enclosure[^>]*\burl="([^"]+)"/);
    if (!enc || enc[1] === undefined) continue;
    const audioUrl = decodeEntities(enc[1]);
    if (!audioUrl.startsWith("http")) continue;
    const title = tagText(block, "title") ?? "Untitled episode";
    const guid = tagText(block, "guid") ?? audioUrl;
    const pubRaw = tagText(block, "pubDate");
    let publishedLabel = "";
    let publishedAt = null;
    if (pubRaw) {
      const d = new Date(pubRaw);
      if (!Number.isNaN(d.getTime())) {
        publishedAt = d.toISOString();
        publishedLabel = d.toLocaleDateString("en-AU", {
          weekday: "short",
          day: "numeric",
          month: "short",
          timeZone: "Australia/Melbourne",
        });
      }
    }
    const secs = parseDurationSecs(tagText(block, "itunes:duration"));
    const descRaw = tagText(block, "description") ?? tagText(block, "itunes:summary") ?? "";
    const summary = decodeEntities(descRaw.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").slice(0, 220);
    episodes.push({
      id: guid,
      title,
      publishedLabel,
      publishedAt,
      durationSecs: secs,
      durationLabel: durationLabel(secs),
      audioUrl,
      summary,
    });
  }
  return episodes;
}

async function fetchFeedEpisodes(showId, limit) {
  const feedUrl = PODCAST_FEEDS[showId];
  if (!feedUrl) throw new Error("Unknown podcast show");
  const res = await fetch(feedUrl, {
    headers: { "user-agent": "ChipKickMedia/1.0 (podcast player)" },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Podcast feed unavailable (HTTP ${res.status})`);
  const xml = await res.text();
  return parseFeedEpisodes(xml, limit);
}

async function getPodcastLatestEpisodes(args) {
  const showIds = Array.isArray(args?.showIds)
    ? args.showIds.filter((id) => typeof id === "string" && id in PODCAST_FEEDS).slice(0, 100)
    : [];
  const latest = showIds.map((showId) => ({ showId, episode: null }));
  let next = 0;
  const workers = Array.from({ length: Math.min(6, showIds.length) }, async () => {
    while (next < showIds.length) {
      const i = next++;
      const showId = showIds[i];
      if (showId === undefined) break;
      try {
        const episodes = await fetchFeedEpisodes(showId, 1);
        if (latest[i]) latest[i].episode = episodes[0] ?? null;
      } catch {
        /* a feed that fails simply has no latest episode */
      }
    }
  });
  await Promise.all(workers);
  return { latest };
}

/* ------------------------------------------------------------------ */
/* Radio — ABC Sport only (the other three launch stations were     */
/* removed in the 2026-12-07 legal audit). Mirrors the Muse app's   */
/* resolver: the Radio Browser directory confirms the official      */
/* stream server-side, cached in memory for a day, with the         */
/* verified ABC stream as fallback. Audio never passes through      */
/* Netlify — it streams direct from the ABC to the listener.        */
/* ------------------------------------------------------------------ */

const ABC_SPORT_STATION = {
  id: "abc-sport",
  name: "ABC Sport",
  covers: "AFL, AFLW, BBL, cricket — ad-free",
  streamUrl: "https://abc.streamguys1.com/live/sport/icecast.audio",
  logoUrl:
    "https://live-production.wcms.abc-cdn.net.au/0e4716af37e3f3b3195240a06d4a1409?impolicy=wcms_crop_resize&cropH=1500&cropW=1500&xPos=0&yPos=0&width=862&height=862",
  bitrate: 56,
  isHls: false,
  websiteUrl: "https://www.abc.net.au/listen",
};

let radioCache = null;
const RADIO_CACHE_MS = 24 * 60 * 60 * 1000;

async function getRadioStations() {
  if (radioCache && Date.now() - radioCache.at < RADIO_CACHE_MS) {
    return { stations: [radioCache.station] };
  }
  let station = ABC_SPORT_STATION;
  try {
    const res = await fetch(
      `https://de1.api.radio-browser.info/json/stations/byname/${encodeURIComponent("ABC Sport")}`,
      {
        headers: { "user-agent": "ChipKickMedia/1.0 (radio; contact info@heatstreet.com.au)" },
        signal: AbortSignal.timeout(12000),
      },
    );
    if (res.ok) {
      const rows = await res.json();
      const usable = (Array.isArray(rows) ? rows : []).filter(
        (r) =>
          r.name === "ABC Sport" &&
          typeof r.url_resolved === "string" &&
          r.url_resolved.startsWith("https://") &&
          r.lastcheckok !== 0,
      );
      const best = usable[0];
      if (best) {
        station = {
          ...station,
          streamUrl: best.url_resolved,
          logoUrl:
            typeof best.favicon === "string" && best.favicon.startsWith("http")
              ? best.favicon
              : station.logoUrl,
          bitrate:
            typeof best.bitrate === "number" && best.bitrate > 0 ? best.bitrate : station.bitrate,
          isHls: best.url_resolved.includes(".m3u8"),
        };
      }
    }
  } catch {
    /* directory unreachable — the verified fallback stands */
  }
  radioCache = { station, at: Date.now() };
  return { stations: [station] };
}

/* Run one refresh function module and read back its
   { updated, failed } summary (each refresh handler returns a
   short JSON Response with counts — see standings.js). */
async function callRefresh(run) {
  const res = await run();
  const body = await res.json().catch(() => ({}));
  return {
    updated: Array.isArray(body.updated) ? body.updated : [],
    failed: Array.isArray(body.failed) ? body.failed : [],
  };
}

export default async (req) => {
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });
  let body;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "Invalid request" });
  }
  const action = typeof body?.action === "string" ? body.action : "";
  const args = body?.args && typeof body.args === "object" ? body.args : {};
  try {
    switch (action) {
      case "getStandings":
        return json(200, await getStandings());
      case "getFixtures":
        return json(200, await getFixtures());
      case "getNews":
        return json(200, await getNews());
      case "getRadioStations":
        return json(200, await getRadioStations());
      case "refreshStandings":
        return json(200, await callRefresh(runStandings));
      case "refreshFixtures":
        return json(200, await callRefresh(runFixtures));
      case "refreshNews":
        return json(200, await callRefresh(runNews));
      case "refreshAllCaches": {
        /* The Muse action's shape: every entry prefixed by its
           cache (standings:afl, fixtures:epl, news:bbl, …). */
        const parts = [
          ["standings", await callRefresh(runStandings)],
          ["fixtures", await callRefresh(runFixtures)],
          ["news", await callRefresh(runNews)],
        ];
        const updated = [];
        const failed = [];
        for (const [prefix, res] of parts) {
          for (const key of res.updated) updated.push(`${prefix}:${key}`);
          for (const key of res.failed) failed.push(`${prefix}:${key}`);
        }
        return json(200, { updated, failed });
      }
      case "getPodcastEpisodes": {
        const showId = typeof args.showId === "string" ? args.showId : "";
        if (!(showId in PODCAST_FEEDS)) return json(400, { error: "Unknown podcast show" });
        const limit = Math.min(5, Math.max(1, Number(args.limit) || 5));
        return json(200, { episodes: await fetchFeedEpisodes(showId, limit) });
      }
      case "getPodcastLatestEpisodes":
        return json(200, await getPodcastLatestEpisodes(args));
      case "listArticles":
      case "listArchivedArticles":
        /* In-house articles were removed on 2026-12-07 — the Muse
           app returns the same empty list. */
        return json(200, { articles: [] });
      case "getArticle":
        return json(200, { article: null });
      default:
        return json(404, { error: "Unknown action" });
    }
  } catch (err) {
    return json(502, { error: err instanceof Error ? err.message : "Something went wrong — please try again." });
  }
};
