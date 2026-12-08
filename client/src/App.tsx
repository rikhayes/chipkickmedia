import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiRequest, type ApiResponse } from "./api";
import type { Actions } from "../../server/src/actions";
import { actionFields } from "@hatch/space-sdk/fields";

const FIELDS = actionFields<typeof Actions>();


type Article = ApiResponse<typeof api, "listArticles">["articles"][number];

type Sport = { name: string; slug: string; short: string; color: string };

/* AFL ONLY (2026-12-06): the feed carries one sport — AFL, with AFLW
   under the same slug. Every other sport's stories live in the
   Archives, reached from the menu, never in this filter list. */
const SPORTS: Sport[] = [{ name: "AFL", slug: "afl", short: "AFL", color: "#7a1f1f" }];

function sportBySlug(slug: string): Sport | undefined {
  return SPORTS.find((s) => s.slug === slug);
}

/* ------------------------------------------------------------------ */
/* Midnight Badge styling — no bright team colours anywhere. Every    */
/* card is the same dark surface with a 1px muted-gold border at low  */
/* opacity, a 12px radius and no shadow; the sport tag is a quiet     */
/* dark chip that names the sport, nothing more. Gold is reserved     */
/* for active states, key numbers and primary buttons. The theme     */
/* table below now only supplies each sport's label — its colours     */
/* are no longer painted onto tiles.                                  */
/* ------------------------------------------------------------------ */

type SportTheme = { label: string; color: string; ink: string };

const SPORT_THEMES: Record<string, SportTheme> = {
  AFL: { label: "AFL", color: "#e5484d", ink: "#ffffff" },
  AFLW: { label: "AFLW", color: "#e879c6", ink: "#0a0a0b" },
  BBL: { label: "BBL", color: "#ff7a1a", ink: "#0a0a0b" },
  EPL: { label: "EPL", color: "#7c5cd6", ink: "#ffffff" },
  CRICKET: { label: "Cricket", color: "#43b581", ink: "#0a0a0b" },
  WBBL: { label: "WBBL", color: "#2dd4bf", ink: "#0a0a0b" },
  HOCKEY: { label: "Hockey", color: "#6fd3e7", ink: "#0a0a0b" },
};

/* Articles whose sport name isn't in the table yet fall back through
   their feed slug, then to brand gold. */
const SPORT_SLUG_THEMES: Record<string, string> = {
  afl: "AFL",
  bbl: "BBL",
  cricket: "CRICKET",
  hockey: "HOCKEY",
  wbbl: "WBBL",
};

const DEFAULT_SPORT_THEME: SportTheme = { label: "News", color: "#d4af37", ink: "#0a0a0b" };

function sportTheme(article: Article): SportTheme {
  const byName = SPORT_THEMES[article.sport.trim().toUpperCase()];
  if (byName) return { ...byName, label: article.sport };
  const slugKey = SPORT_SLUG_THEMES[article.sportSlug];
  const bySlug = slugKey ? SPORT_THEMES[slugKey] : undefined;
  if (bySlug) return { ...bySlug, label: article.sport };
  return { ...DEFAULT_SPORT_THEME, label: article.sport };
}

/* The active tab (view) + selected league (feed pill), saved on this
   device on every tab change and restored on load / refresh — a
   refresh keeps the reader on the tab they were on (News stays on
   News) instead of resetting to Home. Only the tab and the league
   are stored; an open article is not restored. */
const TAB_STORAGE_KEY = "chipkickmedia-active-tab-v1";
const KNOWN_VIEWS: ReadonlySet<string> = new Set([
  "sports",
  "top-news",
  "schedule",
  "podcasts",
  "archives",
  "standings",
  "fixtures",
  "support",
  "about",
  "disclosures",
  "privacy",
  "terms",
]);

function loadStoredView(): string {
  try {
    const raw = window.localStorage.getItem(TAB_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === "object") {
      const v = (parsed as { view?: unknown }).view;
      /* The old Home tab is gone — a stored "home" lands on News,
         the new landing tab. */
      if (v === "home") return "top-news";
      if (typeof v === "string" && (KNOWN_VIEWS.has(v) || sportBySlug(v))) return v;
    }
  } catch {
    /* fall through to News */
  }
  return "top-news";
}

/* ------------------------------------------------------------------ */
/* Sports selection — the filter that drives News and Schedule.     */
/* The Sports tab is a menu of league toggles, grouped by family    */
/* (AFL / Cricket / Football): every league is independently on or  */
/* off (multi-select) — men's and women's leagues are separate      */
/* toggles and separate news (AFL is not AFLW, BBL is not BBLW,      */
/* A-League Men is not A-League Women) — and the selection is the   */
/* ONLY filter News and Schedule read, so a league that is off      */
/* contributes nothing to either tab and nothing leaks across       */
/* sports. "All" is its own switch: on (no stored selection) means  */
/* every league; tapping it off clears the selection so individual  */
/* leagues can be picked, and News / Schedule then honestly show    */
/* that nothing is selected until the reader picks. The selection   */
/* persists on this device until the reader changes it. Groups and leagues are sorted       */
/* alphabetically by label (computed here, never hand-ordered), so  */
/* a league added later slots into its alphabetical place           */
/* automatically. In-house ChipKickMedia articles exist only for    */
/* the AFL family (and BBL); the other feeds are the external       */
/* league-tagged news only.                                         */
/* ------------------------------------------------------------------ */

type SportGroupId = "all" | "afl" | "cricket" | "football" | "rugby" | "basketball" | "icehockey" | "baseball";
type LeagueDef = { key: string; label: string };
const byLabel = (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label);

const AFL_LEAGUES: LeagueDef[] = [
  { key: "afl", label: "AFL" },
  { key: "aflw", label: "AFLW" },
].sort(byLabel);
const CRICKET_LEAGUES: LeagueDef[] = [
  { key: "bbl", label: "BBL" },
  { key: "bblw", label: "BBLW" },
].sort(byLabel);
/* Football leagues — fourteen (2026-12-08 layout patch): twelve
   from football-data.org (English Premier League, LaLiga, Serie A,
   Bundesliga, Ligue 1, Eredivisie, Primeira Liga, Brasileirao,
   Championship, Champions League, World Cup, European
   Championship) and A-League Men / A-League Women from
   API-Football. Sorted alphabetically by label below — the
   Premier League is titled "English Premier League" (2026-12-08)
   so it files under E everywhere leagues are listed. */
const FOOTBALL_LEAGUES: LeagueDef[] = [
  { key: "pl", label: "English Premier League" },
  { key: "pd", label: "LaLiga" },
  { key: "sa", label: "Serie A" },
  { key: "bl1", label: "Bundesliga" },
  { key: "fl1", label: "Ligue 1" },
  { key: "ded", label: "Eredivisie" },
  { key: "ppl", label: "Primeira Liga" },
  { key: "bsa", label: "Brasileirao" },
  { key: "elc", label: "Championship" },
  { key: "cl", label: "Champions League" },
  { key: "wc", label: "World Cup" },
  { key: "ec", label: "European Championship" },
  { key: "alm", label: "A-League Men" },
  { key: "alw", label: "A-League Women" },
  /* Added 2026-12-08 via API-Sports (same API-Football bucket as
     the A-Leagues): Scottish Premiership, Saudi Pro League, MLS.
     Sorted alphabetically by label below, like every league. */
  { key: "scot", label: "Scottish Premiership" },
  { key: "saudi", label: "Saudi Pro League" },
  { key: "mls", label: "MLS" },
].sort(byLabel);

/* Rugby — one league (2026-12-08, via API-Sports API-Rugby). */
const RUGBY_LEAGUES: LeagueDef[] = [{ key: "srp", label: "Super Rugby Pacific" }].sort(byLabel);
/* Basketball — two leagues (2026-12-08, via API-Sports
   API-Basketball, a licensed provider — not the ESPN unofficial
   API that forced the NBA out in the 2026-12-07 legal audit). */
const BASKETBALL_LEAGUES: LeagueDef[] = [
  { key: "nbl", label: "NBL" },
  { key: "nba", label: "NBA" },
].sort(byLabel);

/* Ice Hockey and Baseball — one league each (added 2026-12-08,
   via API-Sports API-Hockey / API-Baseball on the same single
   API-Sports key, each sport on its own daily quota). */
const ICE_HOCKEY_LEAGUES: LeagueDef[] = [{ key: "nhl", label: "NHL" }].sort(byLabel);
const BASEBALL_LEAGUES: LeagueDef[] = [{ key: "mlb", label: "MLB" }].sort(byLabel);

const SPORT_GROUPS_DEFS: Array<{
  id: Exclude<SportGroupId, "all">;
  label: string;
  leagues: LeagueDef[];
  primaryKey: string;
}> = [
  { id: "afl", label: "AFL", leagues: AFL_LEAGUES, primaryKey: "afl" },
  { id: "cricket", label: "Cricket", leagues: CRICKET_LEAGUES, primaryKey: "bbl" },
  { id: "football", label: "Football", leagues: FOOTBALL_LEAGUES, primaryKey: "pl" },
  { id: "rugby", label: "Rugby", leagues: RUGBY_LEAGUES, primaryKey: "srp" },
  { id: "basketball", label: "Basketball", leagues: BASKETBALL_LEAGUES, primaryKey: "nbl" },
  { id: "icehockey", label: "Ice Hockey", leagues: ICE_HOCKEY_LEAGUES, primaryKey: "nhl" },
  { id: "baseball", label: "Baseball", leagues: BASEBALL_LEAGUES, primaryKey: "mlb" },
];
const SPORT_GROUPS = [...SPORT_GROUPS_DEFS].sort(byLabel);

const ALL_LEAGUE_KEYS: string[] = SPORT_GROUPS.flatMap((g) => g.leagues.map((l) => l.key));
const LEAGUE_LABELS: Record<string, string> = Object.fromEntries(
  SPORT_GROUPS.flatMap((g) => g.leagues.map((l) => [l.key, l.label] as const)),
);
/* Competitions that are empty out of season by design — their
   empty states say so instead of looking broken. */
const OUT_OF_SEASON_KEYS: ReadonlySet<string> = new Set(["wc", "ec"]);

/* The league an in-house ChipKickMedia article belongs to.
   In-house articles exist only for the AFL family and the BBL;
   anything else returns null and never renders in the feed. */
function articleLeagueKey(article: Article): string | null {
  if (article.sport === "AFL") return "afl";
  if (article.sport === "AFLW") return "aflw";
  if (article.sport === "BBL" || article.sportSlug === "bbl") return "bbl";
  return null;
}

/* "Last updated …" for a ladder: minutes, then hours, then days. */
function updatedAgoLabel(iso: string | null): string {
  if (!iso) return "Not fetched yet";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "Not fetched yet";
  const mins = Math.max(0, Math.floor((Date.now() - then) / 60000));
  if (mins < 1) return "Last updated just now";
  if (mins < 60) return `Last updated ${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `Last updated ${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.floor(hours / 24);
  return `Last updated ${days} ${days === 1 ? "day" : "days"} ago`;
}

/* "12:34" / "1:02:03" for the shared player's elapsed / remaining
   readouts. */
function clockLabel(secs: number): string {
  const total = Number.isFinite(secs) && secs > 0 ? Math.floor(secs) : 0;
  const s = total % 60;
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/* The sport tag shown on every tile — a quiet dark chip naming the
   sport. Under Midnight Badge it carries no team colour: dark
   surface, muted-gold border, secondary text. */
function SportTag({ theme, className = "" }: { theme: SportTheme; className?: string }) {
  return (
    <span
      className={`rounded border border-[var(--border)] bg-[var(--surface-alt)] px-2 py-0.5 text-[10px] font-black tracking-widest text-[var(--dim)] uppercase ${className}`}
    >
      {theme.label}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Latest news — the external headlines for the selected sport, from  */
/* the server's news cache (official publisher RSS feeds only, in     */
/* two tiers: Tier 1 the established outlets; Tier 2 independents —   */
/* filtered server-side for paywalls and readability, deduped,        */
/* refreshed hourly). Each card is ONLY the publisher's headline, a   */
/* one-to-two-line snippet, the source name, the time, and a link     */
/* to the original article on the publisher's site — no full text,   */
/* no photos, no AI additions. Nothing is republished here, and      */
/* ChipKickMedia does not present this news as its own reporting.     */
/* ------------------------------------------------------------------ */

type NewsItem = ApiResponse<typeof api, "getNews">["sports"][number]["items"][number];

/* "xh ago" for a news story: minutes under the hour, hours under a
   day, then days. */
function newsAgoLabel(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const mins = Math.max(0, Math.floor((Date.now() - then) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

/* Spoiler rule — Home stays spoiler free. An external headline that
   carries a scoreline or a winner hint (stuns, upset, thrashes,
   holds on / off, celebrates…) never renders on Home: the story is
   simply left out of the Home list rather than shown with its
   result given away. Scores live only behind a tap — in article detail behind Reveal scores. */
const SPOILER_HINT_PATTERN =
  /\b(stun|stuns|stunned|stunning|upset|upsets|thrash|thrashes|thrashed|thrashing|holds on|holds off|held on|held off|celebrate|celebrates|celebrated|celebrating)\b/i;
const SCORELINE_PATTERN = /\b\d{1,3}\s*[-–—]\s*\d{1,3}\b|\b\d+\.\d+\s*\(\d+\)|\b\d+\s*\(\d+\)/;

function isSpoilerFreeHeadline(headline: string): boolean {
  return !SPOILER_HINT_PATTERN.test(headline) && !SCORELINE_PATTERN.test(headline);
}

function NewsCard({ item }: { item: NewsItem }) {
  /* Spoiler scrub for excerpts — the headline filter keeps spoiler
     headlines off the feed entirely, but an excerpt can still carry
     a scoreline or a winner hint even when its headline is clean. A
     spoiler excerpt sits behind a Reveal scores tap. */
  const excerptIsSpoiler =
    item.excerpt !== "" && (SPOILER_HINT_PATTERN.test(item.excerpt) || SCORELINE_PATTERN.test(item.excerpt));
  const [excerptRevealed, setExcerptRevealed] = useState(false);
  return (
    <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
      {/* Headline + snippet + source + time + link only — the card
          never carries the article itself. */}
      <div className="px-3.5 py-3">
        <h3 className="text-[15px] leading-snug font-black tracking-wide uppercase">{item.headline}</h3>
        <p className="mt-1 text-[12px] text-[var(--dim)]">
          via {item.sourceName} · <span className="text-[var(--accent)]">{newsAgoLabel(item.publishedAt)}</span>
        </p>
        {item.excerpt &&
          (excerptIsSpoiler && !excerptRevealed ? (
            <div className="mt-1.5">
              <p className="text-[13px] leading-snug text-[var(--dim)]">Excerpt hidden — it mentions a result.</p>
              <button
                type="button"
                aria-label={`Reveal scores in the excerpt of: ${item.headline}`}
                onClick={() => setExcerptRevealed(true)}
                className="mt-1.5 rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-[12px] font-bold text-[var(--accent-ink)]"
              >
                Reveal scores
              </button>
            </div>
          ) : (
            <>
              <p className="mt-1.5 line-clamp-2 text-[13px] leading-snug">{item.excerpt}</p>
              {excerptIsSpoiler && (
                <button
                  type="button"
                  aria-label={`Hide scores in the excerpt of: ${item.headline}`}
                  onClick={() => setExcerptRevealed(false)}
                  className="mt-1.5 rounded-full border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-1 text-[11px] font-bold text-[var(--accent)]"
                >
                  Hide scores
                </button>
              )}
            </>
          ))}
        <a
          href={item.url}
          target="_blank"
          rel="noreferrer"
          aria-label={`Read the full article on ${item.sourceName}: ${item.headline} (opens in a new tab)`}
          className="mt-2 inline-block text-[12px] font-bold text-[var(--accent)]"
        >
          Read full article →
        </a>
      </div>
    </div>
  );
}

/* A sponsored slot — a paid placement only, always labelled
   "Sponsored", never presented as news, a score or a station, and
   never laid over radio audio. Until a sponsor books it, the slot
   carries the sponsorship invitation itself. */
function SponsoredCard() {
  return (
    <div className="mt-3 overflow-hidden rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)] px-3.5 py-3">
      <p className="text-[10px] font-black tracking-widest text-[var(--accent)] uppercase">Sponsored</p>
      <p className="mt-1.5 text-[13px] leading-snug text-[var(--dim)]">
        Your business could be here. Sponsorship enquiries: info@heatstreet.com.au
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
const PLAYER_STORAGE_KEY = "chipkickmedia-player-v1";

/* ------------------------------------------------------------------ */
/* Free podcasts — played in-app from each show's public RSS feed.     */
/* Each show lists only its 5 most recent episodes (newest first); a   */
/* "View full library" link under the list takes the listener to the   */
/* show's full episode library on its Apple Podcasts page. Every show  */
/* belongs to its creators: each is credited by name, and               */
/* the Subscribe button links to the show's own Apple Podcasts page    */
/* so listeners follow (and support) the creators directly.            */
/* Feed URLs live server-side in PODCAST_FEEDS (actions.ts), resolved  */
/* via the Apple Podcasts directory and verified at build time.        */
type PodcastShowId = ApiRequest<typeof api, "getPodcastEpisodes">["showId"];

const PODCAST_GROUPS = [
  { id: "general", label: "General" },
  { id: "club", label: "Club podcasts" },
  { id: "fantasy", label: "Fantasy, draft & trades" },
] as const;

/* Alphabetical by label, like every other sport list in the app. */
const PODCAST_SPORT_TABS = [
  { id: "afl", label: "AFL" },
  { id: "bbl", label: "BBL" },
  { id: "football", label: "Football" },
] as const;

type PodcastSportId = (typeof PODCAST_SPORT_TABS)[number]["id"];

type PodcastShow = {
  id: PodcastShowId;
  group: (typeof PODCAST_GROUPS)[number]["id"];
  name: string;
  category: string;
  creator: string;
  blurb: string;
  subscribeUrl: string;
  homeUrl: string | null;
  sport?: PodcastSportId;
};

const PODCAST_SHOWS: PodcastShow[] = [
  {
    id: "backchat",
    group: "general",
    name: "BackChat",
    category: "AFL & footy talk · Independent",
    creator: "Will Schofield, Dan Const & Hamish Brayshaw",
    blurb: "An unfiltered independent footy show — home of The Footy Interchange.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/backchat/id1568320837?uo=4",
    homeUrl: "https://au.radio.net/podcast/backchat4",
  },
  {
    id: "junktime-afl",
    group: "general",
    name: "JunkTime AFL Podcast",
    category: "AFL · Independent",
    creator: "Adam Rozenbachs & Michael Chamberlin",
    blurb: "Comedians Adam Rozenbachs and Michael Chamberlin break down the AFL season — zero games played between them, plenty of opinions.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/junktime-afl-podcast-with-adam-rozenbachs-and/id837646341?uo=4",
    homeUrl: null,
  },
  {
    id: "how-goods-footy",
    group: "general",
    name: "How Good's Footy?",
    category: "AFL · Independent",
    creator: "Sanspants Radio",
    blurb: "The Sanspants crew ask the most important question in sport — just how good is footy? — with irreverent weekly AFL chat.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/how-goods-footy/id1361483747?uo=4",
    homeUrl: null,
  },
  {
    id: "dan-does-footy",
    group: "general",
    name: "Dan Does Footy",
    category: "AFL · Independent",
    creator: "Dan Gorringe",
    blurb: "Former player Dan Gorringe gives his unfiltered take on the footy world.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/dan-does-footy/id1729963781?uo=4",
    homeUrl: null,
  },
  {
    id: "through-the-banner",
    group: "general",
    name: "Through the Banner",
    category: "AFL & AFLW · Independent",
    creator: "Caspar McLeod",
    blurb: "Everything AFL and AFLW — the round that's passed, the round to come, and all the big news in the footy world.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/through-the-banner/id1517834502?uo=4",
    homeUrl: null,
  },
  {
    id: "zero-hanger",
    group: "general",
    name: "Zero Hanger AFL Podcast",
    category: "AFL · Independent",
    creator: "Zero Hanger",
    blurb: "The latest AFL news, analysis, opinions and rumours from the team at ZeroHanger.com.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/zero-hanger-afl-podcast/id1708854399?uo=4",
    homeUrl: null,
  },
  {
    id: "hawk-talk",
    group: "club",
    name: "Hawk Talk Podcast",
    category: "Hawthorn FC · Fan-made",
    creator: "Nick & Tizz",
    blurb: "An unofficial Hawthorn podcast with brown-and-gold-blooded hosts Nick and Tizz.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/hawk-talk-podcast/id1197735577?uo=4",
    homeUrl: null,
  },
  {
    id: "true-bloods",
    group: "club",
    name: "True Bloods",
    category: "Sydney Swans · Fan-made",
    creator: "Deebs & Mads",
    blurb: "The number one independent Sydney Swans fan podcast.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/true-bloods-a-sydney-swans-fan-podcast/id1362307235?uo=4",
    homeUrl: null,
  },
  {
    id: "purple-reign",
    group: "club",
    name: "The Purple Reign Podcast",
    category: "Fremantle FC · Fan-made",
    creator: "Duck & Oz",
    blurb: "A light-hearted, passionate ride on the Fremantle Dockers supporter journey with Duck and Oz.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/the-purple-reign-podcast/id1086537671?uo=4",
    homeUrl: null,
  },
  {
    id: "saints-tv",
    group: "club",
    name: "Saints TV Podcast",
    category: "St Kilda FC · Fan-made",
    creator: "Saints TV (Footy Fan Network)",
    blurb: "A unique fan perspective on the St Kilda Football Club, created by Sainters for Sainters.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/saints-tv-podcast/id1455694828?uo=4",
    homeUrl: null,
  },
  {
    id: "don-the-stat",
    group: "club",
    name: "Don The Stat",
    category: "Essendon FC · Fan-made",
    creator: "Jonathan Walsh & Ian Hume",
    blurb: "Former Essendon analyst Jonathan Walsh and fellow fan Ian Hume break down the Bombers each week.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/don-the-stat/id1620759151?uo=4",
    homeUrl: null,
  },
  {
    id: "the-deebrief",
    group: "club",
    name: "The DeeBrief",
    category: "Melbourne FC · Fan-made",
    creator: "Naughtsie & crew",
    blurb: "The official unofficial podcast of the Melbourne Demons — Naughtsie and his crew ride the Dees' emotional rollercoaster.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/the-deebrief/id1220251676?uo=4",
    homeUrl: null,
  },
  {
    id: "the-roar-deal",
    group: "club",
    name: "The Roar Deal",
    category: "Brisbane Lions · Fan-made",
    creator: "Dom Fay & Michael Whiting",
    blurb: "The audio home of all things Brisbane Lions, hosted by Dom Fay and Michael Whiting.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/the-roar-deal/id1657695460?uo=4",
    homeUrl: null,
  },
  {
    id: "richmond-tiger-talk",
    group: "club",
    name: "Richmond Tiger Talk",
    category: "Richmond FC · Fan-made",
    creator: "Nick & Andy",
    blurb: "By the fans, for the fans of the Richmond Tigers.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/richmond-tiger-talk/id427962594?uo=4",
    homeUrl: null,
  },
  {
    id: "crowvid",
    group: "club",
    name: "Crowvid",
    category: "Adelaide Crows · Fan-made",
    creator: "Michael & Elvis",
    blurb: "An Adelaide Crows podcast by Michael and Elvis.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/crowvid-an-adelaide-crows-podcast/id1616734970?uo=4",
    homeUrl: null,
  },
  {
    id: "eaglenation",
    group: "club",
    name: "EAGLENATION",
    category: "West Coast Eagles · Fan-made",
    creator: "TNG Media",
    blurb: "All the up-to-date news on the West Coast Eagles, with every round discussed by the EAGLENATION footyologists.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/eaglenation/id1372559064?uo=4",
    homeUrl: null,
  },
  {
    id: "feral-cats",
    group: "club",
    name: "Feral Cats-Geelong",
    category: "Geelong FC · Fan-made",
    creator: "Tim Francis",
    blurb: "Made by passionate Geelong Cats fans, for passionate Geelong Cats fans — your weekly Cats fix.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/feral-cats-geelong/id1460384076?uo=4",
    homeUrl: null,
  },
  {
    id: "baggers-chat",
    group: "club",
    name: "Baggers Chat",
    category: "Carlton FC · Fan-made",
    creator: "Patto & Daf",
    blurb: "Two passionate Blue Baggers, one podcast — all things Carlton FC.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/baggers-chat/id1578555287?uo=4",
    homeUrl: null,
  },
  {
    id: "hashtag-kangaroos",
    group: "club",
    name: "Hashtag Kangaroos",
    category: "North Melbourne FC · Fan-made",
    creator: "Dean Vasic",
    blurb: "News on the North Melbourne Football Club and what's been happening at Arden Street.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/hashtag-kangaroos/id1587651036?uo=4",
    homeUrl: null,
  },
  {
    id: "never-surrender",
    group: "club",
    name: "Never Surrender",
    category: "GWS Giants · Fan-made",
    creator: "The Squinters",
    blurb: "The original GWS Giants podcast by Giants fans — unauthorised, unfiltered and uninformed, after every Giants match.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/never-surrender-a-gws-giants-afl-podcast/id1467696542?uo=4",
    homeUrl: null,
  },
  {
    id: "the-salty-bulldog",
    group: "club",
    name: "The Salty Bulldog",
    category: "Western Bulldogs · Fan-made",
    creator: "Matthew Donald & Nick Galea",
    blurb: "A podcast dedicated to all things Western Bulldogs.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/the-salty-bulldog/id1552131806?uo=4",
    homeUrl: null,
  },
  {
    id: "turnover-the-tape",
    group: "club",
    name: "Turnover The Tape",
    category: "Gold Coast Suns · Fan-made",
    creator: "Keegan",
    blurb: "An AFL podcast diving into everything Gold Coast Suns — personality first, stat sheets second.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/turnover-the-tape-a-gold-coast-suns-podcast/id1557157715?uo=4",
    homeUrl: null,
  },
  {
    id: "pies-nation",
    group: "club",
    name: "Pies Nation",
    category: "Collingwood FC · Fan-made",
    creator: "Footy Fan Network",
    blurb: "Collingwood through the eyes of the Magpie Army — match reviews, previews and fan talk from the Footy Fan Network.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/pies-nation/id1457523515?uo=4",
    homeUrl: null,
  },
  {
    id: "the-creedcast",
    group: "club",
    name: "The CreedCast",
    category: "Port Adelaide FC · Fan-made",
    creator: "The Creed",
    blurb: "Port Adelaide talk from The Creed — the Power, week to week, from Alberton to Adelaide Oval.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/the-creedcast/id1530961951?uo=4",
    homeUrl: null,
  },
  {
    id: "craft-of-the-draft",
    group: "fantasy",
    name: "Craft of the Draft AFL Podcast",
    category: "Draft · Independent",
    creator: "Jonty Ralphsmith & Mitch Keating",
    blurb: "All the latest insight on the AFL Draft, the Coates Talent League and young footy prospects across the nation.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/craft-of-the-draft-afl-podcast/id1676887428?uo=4",
    homeUrl: null,
  },
  {
    id: "tradies",
    group: "fantasy",
    name: "Tradies",
    category: "Trades · Independent",
    creator: "Mitch Cleary & Sam McClure",
    blurb: "AFL player movement all year round — Mitch Cleary and Sam McClure break down the trade market.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/tradies/id1676700145?uo=4",
    homeUrl: null,
  },
  {
    id: "surges-sixes",
    group: "fantasy",
    sport: "bbl",
    name: "Surges & Sixes | BBL SuperCoach Podcast",
    category: "BBL SuperCoach · Independent",
    creator: "Insight Podcast Network",
    blurb: "Braino and Mick Del on BBL SuperCoach — rankings, team reveals and strategy all season, from the SuperCoach Insight network.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/surges-sixes-bbl-supercoach-podcast/id1713645021?uo=4",
    homeUrl: null,
  },
  {
    id: "sc-playbook-cricket",
    group: "fantasy",
    sport: "bbl",
    name: "SC Playbook Cricket",
    category: "BBL SuperCoach · Independent",
    creator: "Tim Williams",
    blurb: "Tim Williams and the SC Playbook team on SuperCoach BBL — cheapie analysis, squad previews and team reveals.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/sc-playbook-cricket/id1842024166?uo=4",
    homeUrl: null,
  },
  {
    id: "the-grade-cricketer",
    group: "general",
    sport: "bbl",
    name: "The Grade Cricketer",
    category: "Cricket · Independent",
    creator: "Pez & Higgos",
    blurb: "Pez and Higgos with news, views and interviews from across the cricket scene — BBL heavy all summer.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/the-grade-cricketer/id1164374262?uo=4",
    homeUrl: null,
  },
  {
    id: "all-over-bar-cricket",
    group: "general",
    sport: "bbl",
    name: "All Over Bar the Cricket",
    category: "Cricket · Independent",
    creator: "Best Life Media",
    blurb: "Independent general cricket chat, with plenty of BBL talk while the season is on.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/all-over-bar-the-cricket/id1828666204?uo=4",
    homeUrl: null,
  },
  {
    id: "epl-weekly",
    group: "general",
    sport: "football",
    name: "EPL Weekly",
    category: "Premier League · Independent fan show",
    creator: "JC Productions",
    blurb: "A weekly independent fan show on the Premier League — the weekend's stories, told straight.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/epl-weekly/id1833291565?uo=4",
    homeUrl: null,
  },
  {
    id: "epl-index",
    group: "general",
    sport: "football",
    name: "The EPL Index Podcast",
    category: "Premier League · Independent",
    creator: "EPLIndex.com",
    blurb: "Daily Monday-to-Friday Premier League coverage from EPL Index, including the Two Footed podcast and the weekly prediction show.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/the-epl-index-podcast/id1528498653?uo=4",
    homeUrl: null,
  },
  {
    id: "average-aussies",
    group: "general",
    sport: "football",
    name: "Average Aussies - Premier League Podcast",
    category: "Premier League · Independent Australian",
    creator: "Average Aussies",
    blurb: "An Australian weekly take on the Premier League — the overnight games, argued about from down under.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/average-aussies-premier-league-podcast/id1668343313?uo=4",
    homeUrl: null,
  },
  {
    id: "football-social-daily",
    group: "general",
    sport: "football",
    name: "Football Social Daily",
    category: "Premier League · Independent",
    creator: "FSD Partners",
    blurb: "An award-winning Premier League podcast bringing you all the latest news, views and opinions from the EPL.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/football-social-daily/id1190847157?uo=4",
    homeUrl: null,
  },
  {
    id: "back-post",
    group: "general",
    sport: "football",
    name: "Back Post - Premier League Football Podcast",
    category: "Premier League · Independent",
    creator: "Lucky Studios",
    blurb: "A weekly review of the Premier League — the big games, the big calls and what they mean for the table.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/back-post-premier-league-football-podcast/id1854767888?uo=4",
    homeUrl: null,
  },
  {
    id: "anfield-wrap",
    group: "club",
    sport: "football",
    name: "The Anfield Wrap",
    category: "Liverpool FC · Fan-made",
    creator: "The Anfield Wrap",
    blurb: "Liverpool FC through the eyes of match-going supporters — honest, passionate talk about every game the Reds play, home and away.",
    subscribeUrl: "https://podcasts.apple.com/au/podcast/the-anfield-wrap/id456906266?uo=4",
    homeUrl: null,
  },
];

/* One playable item in the shared audio player — a podcast episode
   (radio is live and never enters the queue). */
type Track = {
  id: string;
  title: string;
  subtitle: string;
  audioSrc: string;
  durationSecs: number;
};

/* Live radio — ONE station only: ABC Sport, kept after the
   2026-12-07 legal audit removed the other three launch
   stations completely. The list is resolved
   server-side through the Radio Browser API (see
   getRadioStations in actions.ts); the fallback below mirrors
   the server's verified ABC stream so the sheet still works if
   the station call fails. The stream plays direct from the ABC
   to the listener's device — nothing is hosted, recorded or
   proxied, no station ads are stripped, and no sponsor or app
   audio is ever laid over it. ABC Sport is a direct (non-HLS)
   HTTPS stream, so no HLS player is needed any more. */
type RadioStation = ApiResponse<typeof api, "getRadioStations">["stations"][number];

const RADIO_FALLBACK_STATIONS: RadioStation[] = [
  {
    id: "abc-sport",
    name: "ABC Sport",
    covers: "AFL, AFLW, BBL, cricket — ad-free",
    streamUrl: "https://abc.streamguys1.com/live/sport/icecast.audio",
    logoUrl:
      "https://live-production.wcms.abc-cdn.net.au/0e4716af37e3f3b3195240a06d4a1409?impolicy=wcms_crop_resize&cropH=1500&cropW=1500&xPos=0&yPos=0&width=862&height=862",
    bitrate: 56,
    isHls: false,
    websiteUrl: "https://www.abc.net.au/listen",
  },
];

/* The app page is HTTPS, so a plain-HTTP stream URL is blocked by
   the browser as mixed content before it ever reaches the network.
   Upgrade the scheme before a URL is handed to the radio element —
   the broadcasters' HTTPS endpoints serve the identical streams
   (verified live 2026-12-07). */
function toHttpsStreamUrl(url: string): string {
  return url.startsWith("http://") ? `https://${url.slice("http://".length)}` : url;
}

/* Hard scroll to the very top of the page. A plain
   window.scrollTo(0, 0) issued inside a click handler is not
   enough on its own: it runs before React has rendered the new
   sport's content, and the browser can then carry the old scroll
   position over to the new feed as the layout settles (the reader
   lands at the bottom of the new sport if they were at the bottom
   of the old one). This helper scrolls with an instant behaviour
   and pins both scroll roots, and callers pair it with a
   post-render scroll (see the feed-selection effect in App) so the top
   is where the reader ends up no matter what the layout does. */
function scrollWindowToTop() {
  try {
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  } catch {
    window.scrollTo(0, 0);
  }
  window.scrollTo(0, 0);
  /* The app also runs embedded in the Muse shell, where the
     element that actually scrolls can be the document root, the
     space root, or an ancestor wrapping it rather than the window
     itself — a window-only scrollTo is then silently a no-op,
     which is exactly how the old position used to survive a sport
     switch. Pin every candidate scroller to the top. */
  const scrolling = document.scrollingElement;
  if (scrolling) scrolling.scrollTop = 0;
  document.documentElement.scrollTop = 0;
  if (document.body) document.body.scrollTop = 0;
  const root = document.querySelector("[data-hatch-space-root]");
  if (root) {
    (root as HTMLElement).scrollTop = 0;
    let el = root.parentElement;
    while (el) {
      el.scrollTop = 0;
      el = el.parentElement;
    }
  }
  /* When framed by a same-origin shell, the outer page can be the
     scroller; cross-origin access throws and is ignored. */
  try {
    if (window.parent && window.parent !== window) window.parent.scrollTo(0, 0);
  } catch {
    /* cross-origin shell — its scroll is its own */
  }
  try {
    if (window.top && window.top !== window && window.top !== window.parent) window.top.scrollTo(0, 0);
  } catch {
    /* cross-origin shell — its scroll is its own */
  }
}

/* The browser's deferred install prompt (Chrome / Edge / Android).
   Not in the standard DOM lib, so it is typed locally. Safari and
   iOS never fire it — the header button falls back to written
   Add to Home Screen instructions there. */
type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

/* Loading watchdog — a pending query must never hold a screen
   forever. A stalled request (a hung function invocation, a dead
   connection on flaky mobile data) never resolves and never
   rejects, so React Query's isPending — and every "Loading…"
   state keyed off it — would otherwise spin indefinitely with no
   error and no way out. This hook flips true once `pending` has
   stayed true for `ms`; every loading state in the app pairs its
   isPending with this timeout and falls back to whatever data it
   already has, or to its error state with a Try again. It resets
   the moment the query settles, so a retry gets a fresh window. */
function usePendingTimeout(pending: boolean, ms: number): boolean {
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    if (!pending) {
      setTimedOut(false);
      return;
    }
    const t = window.setTimeout(() => setTimedOut(true), ms);
    return () => window.clearTimeout(t);
  }, [pending, ms]);
  return timedOut;
}

export function App() {
  /* The app reopens on the tab the reader was last on (saved
     on-device on every tab change — see TAB_STORAGE_KEY), so a
     refresh or a relaunch keeps them on Sports / News / Schedule /
     Podcasts rather than resetting. First ever visit opens on
     News, the landing tab. */
  const [view, setView] = useState<string>(loadStoredView);
  const [openSlug, setOpenSlug] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  /* Add to Home Screen — the deferred browser install prompt when
     the browser offers one, plus the instructions panel used where
     it does not (iPhone / Safari). The button hides itself once the
     app is running standalone (already installed). */
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installHelpOpen, setInstallHelpOpen] = useState(false);
  const [standalone, setStandalone] = useState<boolean>(() => {
    try {
      return (
        window.matchMedia("(display-mode: standalone)").matches ||
        (window.navigator as Navigator & { standalone?: boolean }).standalone === true
      );
    } catch {
      return false;
    }
  });
  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstallPrompt(null);
      setInstallHelpOpen(false);
      setStandalone(true);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);
  const onInstallClick = async () => {
    if (!installPrompt) {
      setInstallHelpOpen(true);
      return;
    }
    const deferred = installPrompt;
    setInstallPrompt(null);
    try {
      await deferred.prompt();
      await deferred.userChoice;
    } catch {
      setInstallHelpOpen(true);
    }
  };
  /* The header pill's measured height — the Podcasts search + sport
     tabs stick directly underneath it, so their sticky offset has to
     match the header exactly (safe-area padding included) rather than
     a guessed pixel value. */
  const headerRef = useRef<HTMLElement | null>(null);
  const [headerHeight, setHeaderHeight] = useState(0);
  /* Set by menu navigation (scrollTopSoon) so the drawer's scroll
     lock knows this close is a navigation to the top, not a plain
     close that should restore the reader's scroll position, and so
     the post-unlock effect below performs the scroll itself. */
  const skipScrollRestoreRef = useRef(false);
  const pendingNavTopRef = useRef(false);
  /* True while the podcast search is focused (keyboard open). The
     floating footer pill and mini player slide out of the way so
     they never sit over the podcast cards while the reader types. */
  const [searchActive, setSearchActive] = useState(false);
  /* Sports selection — the league toggles from the Sports tab.
     null means All (every league): the first-visit default. A
     stored list holds only the leagues that are ON — and an
     empty stored list is All switched OFF (see the three-state
     note below), not a missing choice. The selection is
     remembered on this device and restored on load / refresh,
     and it drives the News feed, the Schedule tab and the Standings tab —
     nothing outside it appears in either. */
  const SPORTS_SELECTION_KEY = "chipkickmedia-sports-selection-v1";
  /* The selection has THREE states, kept distinct: null = All
     sports (every league on — also the no-stored-choice default);
     a non-empty array = exactly those leagues; and [] = All
     deliberately switched OFF, with no league picked yet. The
     empty array is a real stored state, not "missing": collapsing
     it back into All was the bug that left the All Sports toggle
     stuck on — tapping it off (or clearing the last league) just
     re-selected everything. */
  const loadSportsSelection = (): string[] | null => {
    try {
      const raw = window.localStorage.getItem(SPORTS_SELECTION_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.filter(
            (k): k is string => typeof k === "string" && ALL_LEAGUE_KEYS.includes(k),
          );
        }
      }
    } catch {
      /* fall through to All */
    }
    return null;
  };
  const [selectedLeagues, setSelectedLeagues] = useState<string[] | null>(loadSportsSelection);
  const persistSportsSelection = (next: string[] | null) => {
    try {
      if (next === null) window.localStorage.removeItem(SPORTS_SELECTION_KEY);
      else window.localStorage.setItem(SPORTS_SELECTION_KEY, JSON.stringify(next));
    } catch {
      /* private mode etc. — the selection just won't persist */
    }
  };
  const activeLeagueKeys = selectedLeagues ?? ALL_LEAGUE_KEYS;
  const toggleLeague = (key: string) => {
    setSelectedLeagues((prev) => {
      const base = prev ?? ALL_LEAGUE_KEYS;
      const next = base.includes(key) ? base.filter((k) => k !== key) : [...base, key];
      /* Every league is independent — AFL and AFLW are different
         leagues, so toggling one never touches the other (nor
         BBL/BBLW, A-League Men/Women, or any other pair). An
         empty result stays empty ([] = All switched off): it
         must NOT snap back to All, or the toggles feel stuck. */
      persistSportsSelection(next);
      return next;
    });
  };
  /* The All Sports switch itself: ON selects every league (the
     null state); OFF clears the selection to [] so the reader can
     pick individual leagues. It is a real toggle — tapping it
     while on must turn it off. */
  const toggleAllLeagues = () => {
    setSelectedLeagues((prev) => {
      const next = prev === null ? [] : null;
      persistSportsSelection(next);
      return next;
    });
  };
  /* My Teams Only (News) — one toggle, persisted on-device. When
     ON, the News feed is driven by the Schedule team picks alone
     (the same saved picks My Teams reads — no second picker, and
     no Sports league selection needed); when OFF, the feed follows
     the Sports selection above. The picks themselves live in the
     Schedule view's store, so App re-reads them every time the
     News tab comes into view — picks saved in Schedule are picked
     up the moment the reader switches back to News. */
  const [myTeamsOnly, setMyTeamsOnly] = useState<boolean>(loadMyTeamsOnly);
  const toggleMyTeamsOnly = () => {
    setMyTeamsOnly((prev) => {
      const next = !prev;
      persistMyTeamsOnly(next);
      return next;
    });
  };
  const [newsTeamPicks, setNewsTeamPicks] = useState<TeamPicks>(loadTeamPicks);
  useEffect(() => {
    if (view === "top-news") setNewsTeamPicks(loadTeamPicks());
  }, [view]);
  const pickedTeamMatchers = useMemo(
    () => buildPickedTeamMatchers(newsTeamPicks),
    [newsTeamPicks],
  );
  const hasTeamPicks = pickedTeamMatchers.length > 0;
  /* Expanded story tiles on Home, lifted to the App so they survive
     a trip into a detail view and back (Back restores them exactly),
     and so a sport switch can collapse them all (nav override). */
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<number>>(new Set());
  const toggleExpanded = (id: number) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  /* Save the active tab on every change, so a page load / browser
     refresh restores exactly this tab — the reader never lands
     back on the wrong tab by accident. The Sports selection has
     its own key (persistSportsSelection above). */
  useEffect(() => {
    try {
      window.localStorage.setItem(TAB_STORAGE_KEY, JSON.stringify({ view }));
    } catch {
      /* private mode etc. — the tab just won't persist */
    }
  }, [view]);
  /* Gentle crossfade for tab / pill switches: the current view
     fades out briefly (~120ms) before the switch commits, then the
     new view fades in via .view-fade — a true fade-out + fade-in,
     kept short so it reads as "a bit smoother", never laggy. Rapid
     taps are safe: the latest navigation wins and the fade timer
     is never stacked. Under prefers-reduced-motion the switch is
     instant, exactly as before. */
  const [isFadingOut, setIsFadingOut] = useState(false);
  const pendingNavRef = useRef<(() => void) | null>(null);
  const fadeTimerRef = useRef<number | null>(null);
  const withFade = (fn: () => void) => {
    try {
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        fn();
        return;
      }
    } catch {
      /* matchMedia unavailable — fall through to the fade */
    }
    pendingNavRef.current = fn;
    if (fadeTimerRef.current !== null) return;
    setIsFadingOut(true);
    fadeTimerRef.current = window.setTimeout(() => {
      fadeTimerRef.current = null;
      const run = pendingNavRef.current;
      pendingNavRef.current = null;
      setIsFadingOut(false);
      if (run) run();
    }, 120);
  };
  /* Which sport the Fixtures view opens on — set by the feed's
     Up Next cards; null shows the fixtures list. */
  const [fixtureFocus, setFixtureFocus] = useState<string | null>(null);

  /* Podcast player state — one shared <audio> element, so only one
     episode ever plays at a time. The queue is one podcast show's
     episode list, so prev/next and auto-advance work across it. */
  const audioRef = useRef<HTMLAudioElement | null>(null);
  /* The breath between episodes: every auto-advance fades the
     outgoing episode down, waits BREATH_MS of silence — a breath,
     not a long pause — then fades the next episode in. The timers
     and the animation frame live in refs so a new track load can
     always cancel a fade or a breath already in flight. */
  const fadeFrameRef = useRef<number | null>(null);
  const breathTimerRef = useRef<number | null>(null);
  const fadingOutRef = useRef(false);
  const queueRef = useRef<Track[]>([]);
  /* Which queue is loaded — a podcast show's episodes ("custom").
     Saved-episode restore and position saving key off this. */
  const queueKindRef = useRef<"custom">("custom");

  /* Live radio state — its own <audio> element, separate from the
     podcast element so the two never fight over a src; starting one
     pauses the other. The radio element is never unmounted and
     nothing pauses it on visibilitychange, so the station keeps
     playing while the app is minimised or the screen is off. Radio
     never autoplays — it only plays on an explicit Play tap, and
     the streams are the stations' own 48–128 kbps feeds. */
  const radioAudioRef = useRef<HTMLAudioElement | null>(null);
  const [radioStation, setRadioStation] = useState<RadioStation | null>(null);
  const radioStationRef = useRef<RadioStation | null>(null);
  const [radioPlaying, setRadioPlaying] = useState(false);
  const [radioSheetOpen, setRadioSheetOpen] = useState(false);
  /* Request Invoice — the Support sheet's second view. The
     supporter asks for an invoice; the requestInvoice action
     emails it to Heat Street Productions. No payment happens in
     the app and the email address is never stored — the action
     keeps only a hash for its one-request-per-email-per-hour
     limit. `invoiceWebsite` is a honeypot: invisible to people,
     filled in only by bots, and silently dropped server-side. */
  const [supportView, setSupportView] = useState<"main" | "invoice" | "sent">("main");
  const [invoiceEmail, setInvoiceEmail] = useState("");
  const [invoiceAmount, setInvoiceAmount] = useState("");
  const [invoiceMessage, setInvoiceMessage] = useState("");
  const [invoiceWebsite, setInvoiceWebsite] = useState("");
  const [invoiceError, setInvoiceError] = useState<string | null>(null);
  const invoiceMutation = useMutation({
    mutationFn: async () =>
      await api.requestInvoice({
        email: invoiceEmail.trim(),
        amount: invoiceAmount.trim() ? invoiceAmount.trim() : undefined,
        message: invoiceMessage.trim() ? invoiceMessage.trim() : undefined,
        website: invoiceWebsite ? invoiceWebsite : undefined,
      }),
    onSuccess: () => {
      setInvoiceError(null);
      setSupportView("sent");
    },
    onError: (error) => {
      setInvoiceError(error instanceof Error ? error.message : "Something went wrong — please try again.");
    },
  });
  const sendInvoiceRequest = () => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(invoiceEmail.trim())) {
      setInvoiceError("Please enter a valid email address.");
      return;
    }
    setInvoiceError(null);
    invoiceMutation.mutate();
  };
  /* Support sheet — voluntary PayID support for ChipKickMedia
     (Heat Street Productions), opened from the hamburger menu's
     Support button. No payment happens in the app: the sheet shows the
     PayID and a copy button; the listener pays from their own
     bank app. Nothing is saved or tracked; the sheet's Request Invoice form is emailed to Heat Street Productions by the requestInvoice action and the address is never stored. `payIdCopied` drives
     the button's 2-second "Copied" state. */
  const [supportSheetOpen, setSupportSheetOpen] = useState(false);
  const [payIdCopied, setPayIdCopied] = useState(false);
  const payIdCopyTimerRef = useRef<number | null>(null);
  const copyPayId = async () => {
    try {
      await navigator.clipboard.writeText(SUPPORT_PAYID);
    } catch {
      /* Clipboard API unavailable (older browser / permissions) —
         fall back to a temporary textarea + execCommand. */
      try {
        const ta = document.createElement("textarea");
        ta.value = SUPPORT_PAYID;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      } catch {
        return;
      }
    }
    setPayIdCopied(true);
    if (payIdCopyTimerRef.current) window.clearTimeout(payIdCopyTimerRef.current);
    payIdCopyTimerRef.current = window.setTimeout(() => setPayIdCopied(false), 2000);
  };
  const closeSupportSheet = () => {
    setSupportSheetOpen(false);
    setSupportView("main");
    setInvoiceError(null);
    setInvoiceEmail("");
    setInvoiceAmount("");
    setInvoiceMessage("");
    setInvoiceWebsite("");
    setPayIdCopied(false);
    if (payIdCopyTimerRef.current) {
      window.clearTimeout(payIdCopyTimerRef.current);
      payIdCopyTimerRef.current = null;
    }
  };
  /* A failed station load, shown in the sheet and the mini player
     ("Couldn't play [station] — stream unavailable") instead of
     failing silently. Carries the station id + name and the exact
     stream URL that failed, which is also logged to the console. */
  const [radioError, setRadioError] = useState<{ stationId: string; stationName: string; url: string } | null>(null);
  const radioErrorRef = useRef<{ stationId: string; stationName: string; url: string } | null>(null);
  /* The stream URL most recently handed to the radio element, so
     the element's error listener can tell a real load failure from
     the noise of a src being torn down on stop / station switch. */
  const radioAttemptUrlRef = useRef<string | null>(null);
  /* Which player the system media controls (lock screen /
     notification / headset) currently drive — whichever of the
     podcast player or the radio was started most recently. */
  const [audioFocus, setAudioFocus] = useState<"podcast" | "radio">("podcast");
  const [currentTrack, setCurrentTrack] = useState<Track | null>(null);
  const currentTrackRef = useRef<Track | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [muted, setMuted] = useState<boolean>(() => {
    try {
      const raw = window.localStorage.getItem(PLAYER_STORAGE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === "object") return (parsed as { muted?: unknown }).muted === true;
    } catch {
      /* fall through to unmuted */
    }
    return false;
  });
  const [elapsed, setElapsed] = useState(0);
  const [duration, setDuration] = useState(0);
  /* Podcast "new episode" tracking, remembered on this device.
     `baseline` is the latest episode id per show as of the first
     ever load — recorded silently, never badged — so only an episode
     that drops after that first visit counts as new. On that very
     first visit there is no baseline yet, so the badge instead means
     "released in the last 7 days" (a genuinely fresh episode).
     `seen` holds the latest ids once the listener has opened the
     Podcasts section, which clears the badge until the next drop. */
  type PodcastStore = { seen: Record<string, string>; baseline: Record<string, string> | null };
  const [podcastStore, setPodcastStore] = useState<PodcastStore>(() => {
    try {
      const raw = window.localStorage.getItem("chipkickmedia-podcast-store-v1");
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === "object") {
        const p = parsed as Partial<PodcastStore>;
        return {
          seen: p.seen && typeof p.seen === "object" ? p.seen : {},
          baseline: p.baseline && typeof p.baseline === "object" ? p.baseline : null,
        };
      }
    } catch {
      /* fall through to a fresh store */
    }
    return { seen: {}, baseline: null };
  });
  const wasFirstRunRef = useRef(podcastStore.baseline === null);
  const persistPodcastStore = (next: PodcastStore) => {
    setPodcastStore(next);
    try {
      window.localStorage.setItem("chipkickmedia-podcast-store-v1", JSON.stringify(next));
    } catch {
      /* private mode etc. — tracking just won't persist */
    }
  };
  const [highlightNew, setHighlightNew] = useState<Record<string, string>>({});
  const [podcastFocus, setPodcastFocus] = useState<string | null>(null);

  /* The current Top News articles and the archived ones. The
     listArticles action enforces the new-in / old-out rule (at most
     the 20 newest stories, none more than 3 days old); anything past
     either limit comes back from listArchivedArticles instead. The
     feed and For You run off the current list only — the archived
     list feeds the Archives view. */
  const allQuery = useQuery({
    queryKey: ["articles", "all"],
    queryFn: () => api.listArticles({ limit: 50 }),
  });

  const articles = allQuery.data?.articles ?? [];

  const archiveQuery = useQuery({
    queryKey: ["articles", "archived"],
    queryFn: () => api.listArchivedArticles({ limit: 200 }),
  });

  const archivedArticles = archiveQuery.data?.articles ?? [];

  /* The five ladders, served from the server's standings cache
     (refreshed hourly server-side). Feeds the Standings view and the
     "last updated" line on the feed's standings shortcut cards. */  const standingsQuery = useQuery({
    queryKey: ["standings"],
    queryFn: () => api.getStandings({}),
    staleTime: 10 * 60 * 1000,
  });

  const ladders = standingsQuery.data?.ladders ?? [];

  /* The five fixture sets, served from the server's fixtures cache
     (refreshed hourly server-side). Feeds the Fixtures view and the
     "Up Next" card under each sport's feed pills. */
  const fixturesQuery = useQuery({
    queryKey: ["fixtures"],
    queryFn: () => api.getFixtures({}),
    staleTime: 10 * 60 * 1000,
  });

  const fixtureSets = fixturesQuery.data?.sets ?? [];

  /* The external news per sport, served from the server's news cache
     (allowlisted free sources only, paywall- and readability-filtered
     server-side, refreshed hourly). Feeds the "Latest news" section
     under each sport pill — the cards link out to the original
     articles; nothing is republished. */
  const newsQuery = useQuery({
    queryKey: ["news"],
    queryFn: () => api.getNews({}),
    staleTime: 10 * 60 * 1000,
    /* The server cache refreshes on the hour; re-read it every
       15 minutes while the app is open so new stories appear in
       normal use without a manual reload or a redeploy. This only
       re-reads the app's own cache — no external fetch. */
    refetchInterval: 15 * 60 * 1000,
  });

  const newsSports = newsQuery.data?.sports ?? [];

  /* Loading watchdogs (see usePendingTimeout): each of these
     flips true when its query has been pending for 10 seconds —
     long past any healthy read of the app's own caches — so the
     matching view drops its loading state and shows its cached
     data or its error / Try again state instead of spinning
     forever on a stalled request. */
  const articlesStuck = usePendingTimeout(allQuery.isPending, 10000);
  const archivesStuck = usePendingTimeout(archiveQuery.isPending, 10000);
  const standingsStuck = usePendingTimeout(standingsQuery.isPending, 10000);
  const fixturesStuck = usePendingTimeout(fixturesQuery.isPending, 10000);
  const newsStuck = usePendingTimeout(newsQuery.isPending, 10000);

  /* The one live-radio station (ABC Sport), resolved server-side through
     the Radio Browser API and cached there for a day. Falls back to
     the build-time-verified station if the call fails, so the radio
     sheet is never empty. */
  const radioQuery = useQuery({
    queryKey: ["radio-stations"],
    queryFn: () => api.getRadioStations({}),
    staleTime: 24 * 60 * 60 * 1000,
  });

  const radioStations = radioQuery.data?.stations ?? RADIO_FALLBACK_STATIONS;

  /* Automatic refresh ONLY — there is no manual refresh button
     anywhere in the app (every "Refresh now" button and its code
     path was removed; the app relies on the scan rule: news
     hourly, ladders daily 6am Adelaide, fixtures Tue & Fri 6am
     Adelaide). This mutation is the first-load self-population:
     when a cache has never been fetched (a brand-new site with
     empty Blobs), the app runs the combined refresh itself and
     re-reads the caches — see the first-load effect below. On the
     Netlify export the same action is served by
     netlify/functions/data.js, which runs the three refresh
     functions and their Blobs writes. */
  const queryClient = useQueryClient();
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const autoRefreshMutation = useMutation({
    mutationFn: async () => await api.refreshAllCaches({}),
    onSuccess: (res) => {
      if (res.updated.length === 0 && res.failed.length > 0) {
        setRefreshError("Refresh failed — the data sources didn't respond. Please try again in a bit.");
      } else if (res.failed.length > 0) {
        setRefreshError("Some leagues couldn't refresh just now — the rest are up to date.");
      } else {
        setRefreshError(null);
      }
      void queryClient.invalidateQueries({ queryKey: ["standings"] });
      void queryClient.invalidateQueries({ queryKey: ["fixtures"] });
      void queryClient.invalidateQueries({ queryKey: ["news"] });
    },
    onError: (error) => {
      setRefreshError(
        error instanceof Error ? error.message : "Refresh failed — please try again in a bit.",
      );
    },
  });
  const runAutoRefresh = () => {
    setRefreshError(null);
    autoRefreshMutation.mutate();
  };

  /* First-load self-population — a brand-new site (empty Blobs,
     no cache written yet) must not sit on an empty feed until the
     first scheduled scan. Once the three cache reads have settled, if any cache
     has NEVER been fetched (every entry still carries a null
     updatedAt), the app runs the same combined refresh itself,
     exactly once per page load, and the invalidations in the
     mutation re-read the caches when it lands. While that first
     refresh is in flight the feed shows a loading state; if it
     finishes and the caches are still completely empty, the feed
     shows the first-load error state with a Retry instead of a
     settled empty feed. A cache that has been fetched before —
     even one whose sport simply has no stories right now — never
     triggers this: "caught up" stays "caught up". */
  const cachesSettled =
    !standingsQuery.isPending && !fixturesQuery.isPending && !newsQuery.isPending;
  const standingsNeverFetched =
    ladders.length > 0 && ladders.every((l) => l.updatedAt === null);
  const fixturesNeverFetched =
    fixtureSets.length > 0 && fixtureSets.every((s) => s.updatedAt === null);
  const newsNeverFetched =
    newsSports.length > 0 && newsSports.every((s) => s.updatedAt === null);
  const anyCacheNeverFetched =
    standingsNeverFetched || fixturesNeverFetched || newsNeverFetched;
  const allCachesNeverFetched =
    standingsNeverFetched && fixturesNeverFetched && newsNeverFetched;
  const [autoRefreshState, setAutoRefreshState] = useState<"idle" | "running" | "done">("idle");
  useEffect(() => {
    if (!cachesSettled || !anyCacheNeverFetched || autoRefreshState !== "idle") return;
    setAutoRefreshState("running");
    runAutoRefresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cachesSettled, anyCacheNeverFetched, autoRefreshState]);
  /* "Running" ends when the mutation itself settles — success OR
     error. (The previous version only finished after an effect
     had first *observed* the mutation pending and the cache reads
     settled; a fast-settling mutation, or a cache read that never
     settles, could leave the state on "running" forever and the
     feed on its loading card indefinitely.) */
  useEffect(() => {
    if (autoRefreshState !== "running") return;
    if (autoRefreshMutation.isSuccess || autoRefreshMutation.isError) {
      setAutoRefreshState("done");
    }
  }, [autoRefreshState, autoRefreshMutation.isSuccess, autoRefreshMutation.isError]);
  /* Hard watchdog: even a mutation whose promise never settles
     (a stalled connection, a hung function) cannot keep the feed
     on "Loading the latest" forever — after 45 seconds the state
     machine gives up and the first-load error state with its
     Try again takes over. If the refresh does land later, the
     invalidations still re-read the caches and the feed fills in. */
  useEffect(() => {
    if (autoRefreshState !== "running") return;
    const t = window.setTimeout(() => setAutoRefreshState("done"), 45000);
    return () => window.clearTimeout(t);
  }, [autoRefreshState]);
  /* The first-load states only apply while there is genuinely
     nothing to show anywhere — once any cache has data, the normal
     per-view states take over. */
  const firstLoadLoading = allCachesNeverFetched && autoRefreshState !== "done";
  const firstLoadFailed =
    allCachesNeverFetched && autoRefreshState === "done";
  const retryFirstLoad = () => {
    setAutoRefreshState("running");
    runAutoRefresh();
  };

  /* Player state that survives closing the app: the mute setting and,
     for a podcast episode, which episode was playing and where it
     got to — so on reopen the episode is sitting there ready to
     resume. Merged into one stored record so writers never clobber
     each other's fields. */
  const persistPlayerPatch = (patch: Record<string, unknown>) => {
    try {
      const raw = window.localStorage.getItem(PLAYER_STORAGE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      const prev: Record<string, unknown> =
        parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
      window.localStorage.setItem(PLAYER_STORAGE_KEY, JSON.stringify({ ...prev, ...patch }));
    } catch {
      /* private mode etc. — player state just won't persist */
    }
  };

  /* The breath, in numbers: a fade of about two-thirds of a second
     and a silent gap of about half a second. Short — taking a
     breath, not taking a break. */
  const FADE_MS = 650;
  const BREATH_MS = 550;

  const cancelFade = () => {
    if (fadeFrameRef.current !== null) {
      window.cancelAnimationFrame(fadeFrameRef.current);
      fadeFrameRef.current = null;
    }
  };

  const cancelBreath = () => {
    if (breathTimerRef.current !== null) {
      window.clearTimeout(breathTimerRef.current);
      breathTimerRef.current = null;
    }
  };

  /* Ramp the element's volume to `target` over `ms`, then run
     `done`. Muting is a separate element flag, so a muted player
     still fades silently underneath. */
  const fadeVolumeTo = (target: number, ms: number, done?: () => void) => {
    const el = audioRef.current;
    if (!el) {
      done?.();
      return;
    }
    cancelFade();
    const from = el.volume;
    if (ms <= 0 || from === target) {
      el.volume = target;
      done?.();
      return;
    }
    const startedAt = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - startedAt) / ms);
      el.volume = from + (target - from) * t;
      if (t < 1) {
        fadeFrameRef.current = window.requestAnimationFrame(step);
      } else {
        fadeFrameRef.current = null;
        done?.();
      }
    };
    fadeFrameRef.current = window.requestAnimationFrame(step);
  };

  /* Every track is a podcast episode played through the one shared
     audio element, streamed from the show's own feed. Every track
     also fades IN from silence: nothing starts at full volume out
     of nowhere. */
  const loadTrack = (track: Track, startAt = 0) => {
    const el = audioRef.current;
    if (!el) return;
    /* Starting a podcast episode stops the radio outright — only
       one medium ever plays at a time (stopRadio is defined with
       the radio controls below; it only runs on a user tap, by
       which time every control exists). */
    stopRadio();
    setAudioFocus("podcast");
    cancelBreath();
    cancelFade();
    fadingOutRef.current = false;
    el.src = track.audioSrc;
    el.volume = 0;
    el.muted = muted;
    currentTrackRef.current = track;
    setCurrentTrack(track);
    setElapsed(startAt);
    setDuration(track.durationSecs);
    if (startAt > 0) {
      const onMeta = () => {
        el.currentTime = startAt;
        el.removeEventListener("loadedmetadata", onMeta);
      };
      el.addEventListener("loadedmetadata", onMeta);
    }
    void el.play().catch(() => setIsPlaying(false));
    fadeVolumeTo(1, FADE_MS);
  };

  /* Hand over to the next track gently: the outgoing episode has
     already faded to silence (see onTime / onEnded in the player
     effect), so all that is left is the breath itself — a short
     silent beat — then the next episode fades in via loadTrack. */
  const loadTrackAfterBreath = (track: Track) => {
    cancelBreath();
    breathTimerRef.current = window.setTimeout(() => {
      breathTimerRef.current = null;
      loadTrack(track);
    }, BREATH_MS);
  };

  const playTrack = (track: Track, queue: Track[]) => {
    const el = audioRef.current;
    if (!el || !track.audioSrc) return;
    if (currentTrackRef.current?.id === track.id) {
      if (el.paused) {
        void el.play().catch(() => setIsPlaying(false));
        if (el.volume < 1) fadeVolumeTo(1, FADE_MS);
      } else el.pause();
      return;
    }
    queueRef.current = queue;
    loadTrack(track);
  };

  const playEpisode = (track: Track, queue: Track[]) => {
    queueKindRef.current = "custom";
    if (currentTrackRef.current?.id !== track.id) {
      persistPlayerPatch({ episode: { track, position: 0 } });
    }
    playTrack(track, queue);
  };

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el || !currentTrackRef.current) return;
    if (el.paused) {
      /* Resuming a podcast stops the radio outright — one medium
         at a time. */
      stopRadio();
      setAudioFocus("podcast");
      void el.play().catch(() => setIsPlaying(false));
      if (el.volume < 1) fadeVolumeTo(1, FADE_MS);
    } else el.pause();
  };

  /* One mute for the shared player — it applies to whichever
     medium is loaded (podcast episode or radio), since only one
     ever plays at a time. */
  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    if (audioRef.current) audioRef.current.muted = next;
    if (radioAudioRef.current) radioAudioRef.current.muted = next;
    persistPlayerPatch({ muted: next });
  };

  /* Stop — not just pause: the episode is unloaded, the saved
     resume position is cleared and the shared player bar clears,
     so the podcast is fully off. The current-track ref is nulled
     BEFORE the element pauses, so the pause listener's position
     save has nothing to re-save. */
  const stopPodcast = () => {
    const el = audioRef.current;
    cancelBreath();
    cancelFade();
    fadingOutRef.current = false;
    currentTrackRef.current = null;
    queueRef.current = [];
    if (el) {
      el.pause();
      el.removeAttribute("src");
      el.load();
    }
    setCurrentTrack(null);
    setIsPlaying(false);
    setElapsed(0);
    setDuration(0);
    persistPlayerPatch({ episode: null });
  };

  const stepQueue = (dir: 1 | -1) => {
    const queue = queueRef.current;
    const idx = queue.findIndex((t) => t.id === currentTrackRef.current?.id);
    const base = idx === -1 ? (dir === 1 ? -1 : 0) : idx;
    const next = queue[base + dir];
    if (next) loadTrack(next);
  };

  const seekTo = (secs: number) => {
    const el = audioRef.current;
    if (!el) return;
    el.currentTime = secs;
    setElapsed(secs);
  };

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    /* Remember where a podcast episode got to (throttled — timeupdate
       fires several times a second) so it can resume after the app
       is closed and reopened. */
    let lastSaveAt = 0;
    const savePosition = (force = false) => {
      if (queueKindRef.current !== "custom") return;
      const t = currentTrackRef.current;
      if (!t) return;
      const now = Date.now();
      if (!force && now - lastSaveAt < 4000) return;
      lastSaveAt = now;
      persistPlayerPatch({ episode: { track: t, position: el.currentTime } });
    };
    const onPlay = () => setIsPlaying(true);
    const onPause = () => {
      setIsPlaying(false);
      savePosition(true);
    };
    const advance = () => {
      const queue = queueRef.current;
      const idx = queue.findIndex((t) => t.id === currentTrackRef.current?.id);
      const next = idx >= 0 ? queue[idx + 1] : undefined;
      if (next) {
        /* Never insta-stop into the next episode: the outgoing
           episode faded out as it ended (onTime below starts the
           fade in its last fraction of a second), so the handover
           is just the breath — a short silent beat — then the
           next episode fades in. */
        loadTrackAfterBreath(next);
      } else if (queueKindRef.current === "custom") {
        setIsPlaying(false);
        /* The episode finished — nothing left to resume next time. */
        persistPlayerPatch({ episode: null });
      }
    };
    const onTime = () => {
      /* The fade-out half of the breath: as an episode nears its
         end, ease its volume down so it leaves quietly instead of
         insta-stopping, ready for the silent beat and the next
         episode's fade-in. Runs once per episode (fadingOutRef),
         and any fresh load cancels it. */
      if (!el.paused && !fadingOutRef.current && el.volume > 0) {
        const fadeWindowSecs = FADE_MS / 1000;
        const endAt = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : null;
        if (endAt !== null && endAt - el.currentTime <= fadeWindowSecs && endAt - el.currentTime > 0) {
          fadingOutRef.current = true;
          fadeVolumeTo(0, Math.max(120, (endAt - el.currentTime) * 1000));
        }
      }
      setElapsed(el.currentTime);
      savePosition();
    };
    const onMeta = () => {
      if (Number.isFinite(el.duration) && el.duration > 0) setDuration(el.duration);
    };
    const onEnded = () => {
      setIsPlaying(false);
      advance();
    };
    el.addEventListener("play", onPlay);
    el.addEventListener("pause", onPause);
    el.addEventListener("timeupdate", onTime);
    el.addEventListener("loadedmetadata", onMeta);
    el.addEventListener("ended", onEnded);
    return () => {
      el.removeEventListener("play", onPlay);
      el.removeEventListener("pause", onPause);
      el.removeEventListener("timeupdate", onTime);
      el.removeEventListener("loadedmetadata", onMeta);
      el.removeEventListener("ended", onEnded);
      cancelBreath();
      cancelFade();
    };
    // persistPlayerPatch only touches localStorage; safe to capture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* On reopen, put the last podcast episode back in the player at
     the position it reached — paused (browsers won't autoplay without
     a tap), ready to resume from the mini player. */
  const restoredRef = useRef(false);
  useEffect(() => {
    if (restoredRef.current) return;
    restoredRef.current = true;
    const el = audioRef.current;
    if (!el) return;
    el.muted = muted;
    try {
      const raw = window.localStorage.getItem(PLAYER_STORAGE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      if (!parsed || typeof parsed !== "object") return;
      const ep = (parsed as { episode?: unknown }).episode;
      if (!ep || typeof ep !== "object") return;
      const { track, position } = ep as { track?: unknown; position?: unknown };
      if (!track || typeof track !== "object") return;
      const t = track as Track;
      if (typeof t.audioSrc !== "string" || !t.audioSrc) return;
      const pos = typeof position === "number" && position > 0 ? position : 0;
      queueKindRef.current = "custom";
      queueRef.current = [t];
      currentTrackRef.current = t;
      setCurrentTrack(t);
      setElapsed(pos);
      setDuration(t.durationSecs);
      el.src = t.audioSrc;
      if (pos > 0) {
        const onMeta = () => {
          el.currentTime = pos;
          el.removeEventListener("loadedmetadata", onMeta);
        };
        el.addEventListener("loadedmetadata", onMeta);
      }
    } catch {
      /* nothing restorable — the player just starts empty */
    }
    // Runs once on mount by design (restoredRef guard).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Background playback: hand the system media controls (lock
     screen, notification shade, headset buttons) the current track
     and wire their buttons back into the player, so podcast episodes
     keep playing — and stay controllable — while the app is
     minimised or the screen is off. The single shared <audio>
     element is never unmounted, so playback itself continues in the
     background; this makes it visible and controllable there. */
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    /* The radio owns the system media controls while it has the
       audio focus — its own effect below publishes them. */
    if (audioFocus !== "podcast") return;
    const ms = navigator.mediaSession;
    if (!currentTrack) {
      ms.metadata = null;
      ms.playbackState = "none";
      return;
    }
    ms.metadata = new MediaMetadata({
      title: currentTrack.title,
      artist: currentTrack.subtitle,
      album: "ChipKickMedia — Podcasts",
    });
    ms.playbackState = isPlaying ? "playing" : "paused";
    try {
      ms.setActionHandler("play", () => togglePlay());
      ms.setActionHandler("pause", () => togglePlay());
      ms.setActionHandler("stop", () => stopPodcast());
      ms.setActionHandler("previoustrack", () => stepQueue(-1));
      ms.setActionHandler("nexttrack", () => stepQueue(1));
      ms.setActionHandler("seekto", (details) => {
        if (typeof details.seekTime === "number") seekTo(details.seekTime);
      });
    } catch {
      /* a handler the platform doesn't support — the rest still work */
    }
    // togglePlay / stepQueue / seekTo are per-render closures over
    // refs and state; re-registering on track/play-state changes
    // keeps the handlers current.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTrack, isPlaying, audioFocus]);

  /* ---- Live radio ---- */

  /* A station failed to load or play: tear the HLS instance down,
     log the failing URL and error, and surface a visible message
     in the sheet and mini player instead of failing silently. */
  const failRadio = (detail: unknown) => {
    const station = radioStationRef.current;
    const url = radioAttemptUrlRef.current ?? station?.streamUrl ?? "";
    console.error(`[radio] Couldn't play ${station?.name ?? "station"} — stream failed: ${url}`, detail);
    setRadioPlaying(false);
    if (station) {
      const err = { stationId: station.id, stationName: station.name, url };
      radioErrorRef.current = err;
      setRadioError(err);
    }
  };

  /* Stop — not just pause: the stream is released and the mini
     player clears, so the radio is fully off. */
  const stopRadio = () => {
    const el = radioAudioRef.current;
    radioAttemptUrlRef.current = null;
    radioErrorRef.current = null;
    setRadioError(null);
    if (el) {
      el.pause();
      el.removeAttribute("src");
      el.load();
    }
    radioStationRef.current = null;
    setRadioStation(null);
    setRadioPlaying(false);
  };

  const toggleRadio = () => {
    const el = radioAudioRef.current;
    if (!el || !radioStationRef.current) return;
    if (el.paused) {
      /* Resuming the radio stops any podcast episode outright —
         one medium at a time. */
      stopPodcast();
      setAudioFocus("radio");
      /* A station that failed gets a full reload on retry, not a
         bare play() against a broken src. */
      if (radioErrorRef.current?.stationId === radioStationRef.current.id) {
        playRadioStation(radioStationRef.current, true);
        return;
      }
      void el.play().catch((e: unknown) => failRadio(e));
    } else el.pause();
  };

  /* Tap a station to play it; tapping the one already loaded
     toggles it. Starting the radio pauses any podcast episode.
     The stream URL is upgraded to HTTPS before it is handed to
     the element, so an HTTP URL is never loaded on this HTTPS
     page. `forceReload` skips the toggle path (used to retry a
     failed station). */
  const playRadioStation = (station: RadioStation, forceReload = false) => {
    const el = radioAudioRef.current;
    if (!el) return;
    /* Starting the radio stops any podcast episode outright —
       one medium at a time. */
    stopPodcast();
    setAudioFocus("radio");
    if (!forceReload && radioStationRef.current?.id === station.id && !radioErrorRef.current) {
      if (el.paused) void el.play().catch((e: unknown) => failRadio(e));
      else el.pause();
      return;
    }
    const streamUrl = toHttpsStreamUrl(station.streamUrl);
    const effective: RadioStation = { ...station, streamUrl, isHls: false };
    radioStationRef.current = effective;
    setRadioStation(effective);
    radioAttemptUrlRef.current = streamUrl;
    radioErrorRef.current = null;
    setRadioError(null);
    el.src = streamUrl;
    el.muted = muted;
    void el.play().catch((e: unknown) => failRadio(e));
  };

  useEffect(() => {
    const el = radioAudioRef.current;
    if (!el) return;
    const onPlay = () => setRadioPlaying(true);
    const onPlaying = () => {
      setRadioPlaying(true);
      /* Sound is actually flowing — any earlier failure is over. */
      radioErrorRef.current = null;
      setRadioError(null);
    };
    const onPause = () => setRadioPlaying(false);
    const onError = () => {
      /* Only a failure of the stream we actually attempted counts;
         tearing a src down on stop / switch can also fire this. */
      if (!radioStationRef.current || !radioAttemptUrlRef.current) return;
      if (radioErrorRef.current) return;
      failRadio(el.error ? `${el.error.code}: ${el.error.message}` : "media error");
    };
    el.addEventListener("play", onPlay);
    el.addEventListener("playing", onPlaying);
    el.addEventListener("pause", onPause);
    el.addEventListener("error", onError);
    return () => {
      el.removeEventListener("play", onPlay);
      el.removeEventListener("playing", onPlaying);
      el.removeEventListener("pause", onPause);
      el.removeEventListener("error", onError);
    };
  }, []);

  /* Radio background controls: while the radio has the audio focus,
     the lock screen / notification / headset controls carry the
     station name and logo with Play / Pause and Stop, so the
     listener can control — or fully stop — the radio without
     reopening the app. Nothing here pauses on visibilitychange:
     the radio keeps playing while the app is minimised or the
     screen is off. */
  useEffect(() => {
    if (audioFocus !== "radio") return;
    if (!("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    if (!radioStation) {
      ms.metadata = null;
      ms.playbackState = "none";
      return;
    }
    ms.metadata = new MediaMetadata({
      title: radioStation.name,
      artist: "Live radio — direct from the broadcaster",
      album: radioStation.covers,
      artwork: radioStation.logoUrl ? [{ src: radioStation.logoUrl }] : [],
    });
    ms.playbackState = radioPlaying ? "playing" : "paused";
    try {
      ms.setActionHandler("play", () => toggleRadio());
      ms.setActionHandler("pause", () => toggleRadio());
      ms.setActionHandler("stop", () => stopRadio());
      ms.setActionHandler("previoustrack", null);
      ms.setActionHandler("nexttrack", null);
      ms.setActionHandler("seekto", null);
    } catch {
      /* a handler the platform doesn't support — the rest still work */
    }
    // toggleRadio / stopRadio are per-render closures over refs and
    // state; re-registering on station/play-state changes keeps the
    // handlers current.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioFocus, radioStation, radioPlaying]);

  const player = {
    currentTrack,
    isPlaying,
    muted,
    elapsed,
    duration,
    onPlayEpisode: playEpisode,
    onTogglePlay: togglePlay,
    onToggleMute: toggleMute,
    onPrev: () => stepQueue(-1),
    onNext: () => stepQueue(1),
    onSeek: seekTo,
  };

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of articles) m.set(a.sportSlug, (m.get(a.sportSlug) ?? 0) + 1);
    return m;
  }, [articles]);

  /* Latest episode of each podcast show, fetched quietly so the
     "new episode" indicator is accurate before the listener ever
     opens the Podcasts section. */
  const latestQuery = useQuery({
    queryKey: ["podcast-latest-all"],
    queryFn: () => api.getPodcastLatestEpisodes({ showIds: PODCAST_SHOWS.map((show) => show.id) }),
    staleTime: 10 * 60 * 1000,
  });

  const latestByShow = useMemo(() => {
    const m = new Map<string, PodcastEpisode>();
    for (const row of latestQuery.data?.latest ?? []) {
      if (row.episode) m.set(row.showId, row.episode);
    }
    return m;
  }, [latestQuery.data]);

  /* First load ever: quietly record the current latest episodes as
     the baseline, without badging any of them. */
  useEffect(() => {
    if (podcastStore.baseline !== null || latestByShow.size === 0) return;
    const baseline: Record<string, string> = {};
    for (const show of PODCAST_SHOWS) {
      const ep = latestByShow.get(show.id);
      if (ep) baseline[show.id] = ep.id;
    }
    if (Object.keys(baseline).length > 0) {
      persistPodcastStore({ seen: podcastStore.seen, baseline });
    }
    // persistPodcastStore is a stable per-render closure; the guard
    // above (baseline !== null) makes this run at most once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latestByShow, podcastStore.baseline]);

  const newShowIds = useMemo(
    () =>
      PODCAST_SHOWS.filter((show) => {
        const ep = latestByShow.get(show.id);
        if (!ep) return false;
        if (podcastStore.seen[show.id] === ep.id) return false;
        if (wasFirstRunRef.current) {
          /* No baseline yet: only a genuinely fresh episode (last
             7 days) counts as new on the first ever visit. */
          if (!ep.publishedAt) return false;
          const ageMs = Date.now() - new Date(ep.publishedAt).getTime();
          return ageMs >= 0 && ageMs <= 7 * 24 * 3600 * 1000;
        }
        return podcastStore.baseline?.[show.id] !== ep.id;
      }).map((show) => show.id),
    [latestByShow, podcastStore],
  );
  const hasNewEpisodes = newShowIds.length > 0;

  const visible = useMemo(() => {
    if (view === "top-news") return articles;
    return articles.filter((a) => a.sportSlug === view);
  }, [articles, view]);

  /* The News feed. Normally it is filtered by the Sports
     selection — isolation: only the ticked leagues' stories and
     news appear; a league that is off contributes nothing. All
     (no stored selection) is every league.
     With My Teams Only ON, the Sports selection is ignored
     entirely (feedKeys becomes every league, so even a reader
     with NO leagues selected still gets a feed) and the picks do
     the filtering instead: a story shows only when it names one
     of the reader's picked teams, matched on headline + snippet
     (see storyMatchesPickedTeams). With no picks saved, the feed
     is empty and News shows the pick-your-teams prompt.
     Either way the external items pass the spoiler filter: a
     headline carrying a scoreline or a winner hint never shows
     on the feed. */
  const feedKeys = myTeamsOnly ? ALL_LEAGUE_KEYS : activeLeagueKeys;
  /* A single-league selection names the feed's empty state. */
  const feedTitle =
    selectedLeagues === null
      ? "All Sports"
      : selectedLeagues.length === 1
        ? (LEAGUE_LABELS[selectedLeagues[0] ?? ""] ?? "News")
        : "Your Sports";
  const feedArticles = useMemo(
    () =>
      myTeamsOnly
        ? hasTeamPicks
          ? articles.filter((a) => {
              const k = articleLeagueKey(a);
              return (
                k !== null &&
                storyMatchesPickedTeams(a.headline, a.standfirst, k, pickedTeamMatchers)
              );
            })
          : []
        : articles.filter((a) => {
            const k = articleLeagueKey(a);
            return k !== null && feedKeys.includes(k);
          }),
    [articles, feedKeys, myTeamsOnly, hasTeamPicks, pickedTeamMatchers],
  );
  const feedNewsItems = useMemo(() => {
    if (myTeamsOnly) {
      if (!hasTeamPicks) return [];
      /* Deduped by URL: a story naming two picked teams (or
         filed where two scopes meet) still shows exactly once. */
      const seen = new Set<string>();
      return newsSports
        .flatMap((s) => s.items.map((item) => ({ key: s.key, item })))
        .filter(({ key, item }) =>
          storyMatchesPickedTeams(item.headline, item.excerpt, key, pickedTeamMatchers),
        )
        .filter(({ item }) => isSpoilerFreeHeadline(item.headline))
        .filter(({ item }) => {
          if (seen.has(item.url)) return false;
          seen.add(item.url);
          return true;
        })
        .map(({ item }) => item)
        .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
        .slice(0, 40);
    }
    return newsSports
      .filter((s) => feedKeys.includes(s.key))
      .flatMap((s) => s.items)
      .filter((item) => isSpoilerFreeHeadline(item.headline))
      .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
      .slice(0, 40);
  }, [newsSports, feedKeys, myTeamsOnly, hasTeamPicks, pickedTeamMatchers]);
  const feedUpdatedAt = useMemo(() => {
    let latest: string | null = null;
    for (const s of newsSports) {
      if (!feedKeys.includes(s.key) || !s.updatedAt) continue;
      if (!latest || s.updatedAt > latest) latest = s.updatedAt;
    }
    return latest;
  }, [newsSports, feedKeys]);
  const feedNews = { updatedAt: feedUpdatedAt, items: feedNewsItems };

  /* The Listen tab's Live card: the next fixture across the reader's
     selected sports, from the fixtures cache — "BBL — Strikers v
     Heat, Fri 12 Dec, 7:15 pm". The league label is kept separate
     so the card can render it in gold, like every other fixture
     line. It is a fixture line only; the card says plainly it is
     not a confirmed ABC broadcast. */
  const nextFixtureLine = useMemo(() => {
    const nowMs = Date.now();
    let best: { key: string; game: FixtureGame } | null = null;
    for (const set of fixtureSets) {
      if (!activeLeagueKeys.includes(set.key)) continue;
      for (const g of set.upcoming) {
        if (g.played) continue;
        const t = new Date(g.startUtc).getTime();
        if (Number.isNaN(t) || t < nowMs) continue;
        if (!best || t < new Date(best.game.startUtc).getTime()) {
          best = { key: set.key, game: g };
        }
      }
    }
    if (!best) return null;
    const label = LEAGUE_LABELS[best.key] ?? best.key.toUpperCase();
    return {
      leagueLabel: label,
      rest: `${best.game.homeTeam} v ${best.game.awayTeam}, ${homeGameWhenLabel(best.game.startUtc)}`,
    };
  }, [fixtureSets, activeLeagueKeys]);

  const openArticle = openSlug
    ? articles.find((a) => a.slug === openSlug) ?? archivedArticles.find((a) => a.slug === openSlug) ?? null
    : null;

  /* Detail-view Back stack — opening a detail view (ladder, fixtures,
     archives, an article) first snapshots exactly where the reader
     was: view, open article, ladder / fixture focus and scroll
     position. Back pops the snapshot and restores all of it — same
     sport (the feed selection never changes on these trips), same scroll,
     same expanded tiles (expandedIds lives in App state and is only
     cleared by a sport switch). Browser back / swipe back arrives
     as popstate and takes the same path. */
  type NavSnapshot = {
    view: string;
    openSlug: string | null;
    fixtureFocus: string | null;
    scrollY: number;
  };
  const backStackRef = useRef<NavSnapshot[]>([]);
  const pendingRestoreScrollRef = useRef<number | null>(null);
  const saveSnapshot = () => {
    backStackRef.current.push({
      view,
      openSlug,
      fixtureFocus,
      scrollY: window.scrollY,
    });
    try {
      window.history.pushState({ chipkickmediaDetail: true }, "");
    } catch {
      /* history unavailable — in-app Back still works */
    }
  };
  const restoreSnapshot = (): boolean => {
    const snap = backStackRef.current.pop();
    if (!snap) return false;
    pendingRestoreScrollRef.current = snap.scrollY;
    setView(snap.view);
    setOpenSlug(snap.openSlug);
    setFixtureFocus(snap.fixtureFocus);
    return true;
  };
  const handleBack = () => {
    if (!restoreSnapshot()) goNews();
  };

  /* Scroll to the top for a navigation. When the drawer is open,
     a scrollTo issued while the body is pinned is swallowed and the
     lock's cleanup would restore the old position over it — so flag
     the navigation (the cleanup then goes to the top instead of
     restoring) and let the post-unlock effect above perform the
     scroll after the lock releases. When the drawer is closed the
     immediate scroll below simply works. */
  const scrollTopSoon = () => {
    skipScrollRestoreRef.current = true;
    pendingNavTopRef.current = true;
    window.scrollTo({ top: 0 });
  };

  const goSport = (slug: string) => {
    setView(slug);
    setOpenSlug(null);
    setMenuOpen(false);
    scrollTopSoon();
  };

  const goSports = () => goSport("sports");

  const goNews = () => goSport("top-news");

  const goSchedule = () => goSport("schedule");

  /* Standings is its own footer tab (Sports | News | Schedule |
     Standings) — no longer a menu entry or a pill inside another
     tab. */
  const goStandingsTab = () => goSport("standings");

  const goArchives = () => {
    if (view !== "archives") saveSnapshot();
    setView("archives");
    setOpenSlug(null);
    setMenuOpen(false);
    scrollTopSoon();
  };

  const goFixtures = (fixtureKey?: string) => {
    if (view !== "fixtures" || openSlug) saveSnapshot();
    setFixtureFocus(fixtureKey ?? null);
    setView("fixtures");
    setOpenSlug(null);
    setMenuOpen(false);
    scrollTopSoon();
  };

  const goSupport = () => {
    setView("support");
    setOpenSlug(null);
    setMenuOpen(false);
    scrollTopSoon();
  };

  const goAbout = () => {
    setView("about");
    setOpenSlug(null);
    setMenuOpen(false);
    scrollTopSoon();
  };

  const goDisclosures = () => {
    setView("disclosures");
    setOpenSlug(null);
    setMenuOpen(false);
    scrollTopSoon();
  };

  const goPrivacy = () => {
    setView("privacy");
    setOpenSlug(null);
    setMenuOpen(false);
    scrollTopSoon();
  };

  const goTerms = () => {
    setView("terms");
    setOpenSlug(null);
    setMenuOpen(false);
    scrollTopSoon();
  };

  const goPodcasts = (focusShowId?: string) => {
    /* Snapshot which latest episodes are new so the Podcasts view can
       badge them, then mark the current latest episodes seen so the
       menu indicator clears until the next episode drops. */
    const highlight: Record<string, string> = {};
    const nextSeen: Record<string, string> = { ...podcastStore.seen };
    const latestIds: Record<string, string> = {};
    for (const show of PODCAST_SHOWS) {
      const ep = latestByShow.get(show.id);
      if (!ep) continue;
      latestIds[show.id] = ep.id;
      if (newShowIds.includes(show.id)) highlight[show.id] = ep.id;
      nextSeen[show.id] = ep.id;
    }
    setHighlightNew(highlight);
    persistPodcastStore({ seen: nextSeen, baseline: podcastStore.baseline ?? latestIds });
    setPodcastFocus(focusShowId ?? null);
    setView("podcasts");
    setOpenSlug(null);
    setMenuOpen(false);
    scrollTopSoon();
  };

  const closeMenu = () => setMenuOpen(false);

  const openStory = (slug: string) => {
    if (openSlug !== slug) saveSnapshot();
    setOpenSlug(slug);
    window.scrollTo({ top: 0 });
  };

  const isPodcasts = view === "podcasts";
  const isArchives = view === "archives";
  const isStandings = view === "standings";
  const isFixtures = view === "fixtures";
  /* Leaving the Podcasts view always brings the footer pill back,
     even if the search input unmounted while still focused. */
  useEffect(() => {
    if (!isPodcasts) setSearchActive(false);
  }, [isPodcasts]);

  /* Keep the header's measured height current so the Podcasts
     search + tabs can stick flush beneath it. */
  useLayoutEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const update = () => setHeaderHeight(el.offsetHeight);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener("resize", update);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);

  /* Scroll lock — while the hamburger drawer is open, the page
     behind it must not scroll. The body is pinned at its current
     scroll position (overflow hidden alone doesn't stop touch
     scrolling in every mobile webview); closing the drawer restores
     the styles and the exact scroll position the reader left. Menu
     navigation scrolls to the top via scrollTopSoon below, which
     defers until this lock has been released. */
  useEffect(() => {
    if (!menuOpen) return;
    skipScrollRestoreRef.current = false;
    pendingNavTopRef.current = false;
    const scrollY = window.scrollY;
    const body = document.body;
    const html = document.documentElement;
    const prev = {
      bodyOverflow: body.style.overflow,
      htmlOverflow: html.style.overflow,
      bodyPosition: body.style.position,
      bodyTop: body.style.top,
      bodyWidth: body.style.width,
      bodyOverscroll: body.style.overscrollBehavior,
    };
    html.style.overflow = "hidden";
    body.style.overflow = "hidden";
    body.style.overscrollBehavior = "none";
    body.style.position = "fixed";
    body.style.top = `-${scrollY}px`;
    body.style.width = "100%";
    return () => {
      html.style.overflow = prev.htmlOverflow;
      body.style.overflow = prev.bodyOverflow;
      body.style.overscrollBehavior = prev.bodyOverscroll;
      body.style.position = prev.bodyPosition;
      body.style.top = prev.bodyTop;
      body.style.width = prev.bodyWidth;
      /* A plain close puts the reader back exactly where they were.
         A menu navigation (scrollTopSoon) goes to the top instead —
         done here, at the exact moment the lock releases, because a
         scrollTo issued while the body is still pinned is swallowed
         and the timer in scrollTopSoon can fire before the unlock. */
      if (skipScrollRestoreRef.current) window.scrollTo(0, 0);
      else window.scrollTo(0, scrollY);
      skipScrollRestoreRef.current = false;
    };
  }, [menuOpen]);

  /* Menu navigation lands at the top — performed here, after the
     scroll lock above has released, because any scrollTo issued
     while the body is still pinned (or raced against the unlock)
     gets swallowed or anchored back to the old position. Declared
     after the lock effect so it runs after the lock's cleanup in
     the same commit. */
  useEffect(() => {
    if (menuOpen || !pendingNavTopRef.current) return;
    pendingNavTopRef.current = false;
    window.scrollTo(0, 0);
  }, [menuOpen]);

  /* Back restore — after a Back navigation re-renders the view the
     reader came from, put the scroll back exactly where they left
     it. Runs a frame late so the restored feed has laid out first. */
  useEffect(() => {
    if (pendingRestoreScrollRef.current === null) return;
    const y = pendingRestoreScrollRef.current;
    pendingRestoreScrollRef.current = null;
    const raf = window.requestAnimationFrame(() => window.scrollTo(0, y));
    return () => window.cancelAnimationFrame(raf);
  }, [view, openSlug, fixtureFocus]);

  /* The browser's own scroll restoration is off for this app: the
     only scroll restoration allowed is the Back stack above (same
     sport, opened from a detail view). Left on "automatic", the
     browser restores the previous position across the history
     entries the Back stack pushes, which is one of the ways a
     sport switch could land the reader mid-feed. */
  useEffect(() => {
    if (!("scrollRestoration" in window.history)) return;
    const prev = window.history.scrollRestoration;
    window.history.scrollRestoration = "manual";
    return () => {
      window.history.scrollRestoration = prev;
    };
  }, []);

  /* Browser back / swipe back — a detail view pushed a history
     entry when it opened (see saveSnapshot); popping it restores
     the snapshot instead of leaving the app. A fresh entry is
     pushed back so the next Back is intercepted the same way while
     snapshots remain. */
  useEffect(() => {
    const onPopState = () => {
      if (backStackRef.current.length === 0) return;
      restoreSnapshot();
      try {
        window.history.pushState({ chipkickmediaDetail: true }, "");
      } catch {
        /* history unavailable — in-app Back still works */
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
    // restoreSnapshot only touches refs and stable setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const isSupport = view === "support";
  const isAbout = view === "about";
  const isDisclosures = view === "disclosures";
  const isPrivacy = view === "privacy";
  const isTerms = view === "terms";
  const isSports = view === "sports";
  const isSchedule = view === "schedule";
  const isNews = view === "top-news" || view === "afl";
  /* The ONE shared mini player (podcast + radio) shows whichever
     medium was started most recently and is still loaded — the
     audio focus — falling back to the other medium if the focused
     one has been stopped and cleared. A paused medium stays in
     the bar with a Play button, so the bar always matches the
     state the episode rows and the radio sheet show; Stop or
     Close clears the medium and the bar goes away. */
  const playerMedium: "podcast" | "radio" | null =
    audioFocus === "radio" && radioStation
      ? "radio"
      : currentTrack
        ? "podcast"
        : radioStation
          ? "radio"
          : null;
  const viewSport =
    !isPodcasts &&
    !isArchives &&
    !isStandings &&
    !isFixtures &&
    !isSports &&
    !isSchedule &&
    !isSupport &&
    !isAbout &&
    !isDisclosures &&
    !isPrivacy &&
    !isTerms &&
    view !== "top-news"
      ? sportBySlug(view)
      : undefined;
  const viewTitle = isArchives
    ? "Archives"
    : isStandings
      ? "Standings"
      : isFixtures
        ? "Fixtures"
        : isPodcasts
      ? "Podcasts"
      : isSupport
          ? "Support the App"
          : isAbout
            ? "About the App"
            : isDisclosures
              ? "Disclosures"
              : isPrivacy
                ? "Privacy Policy"
                : isTerms
                  ? "Terms"
                  : isSports
                    ? "Sports"
                    : isSchedule
                      ? "Schedule"
                      : view === "top-news"
                        ? "Top News"
                        : viewSport?.name ?? "Sport";
  /* Gentle crossfade key — whenever the tab (view), the open story,
     or the sport pill changes, the main content remounts under this
     key and fades in softly (see .view-fade in theme.css, ~260ms),
     after withFade has faded the outgoing view out (~120ms). Just
     a bit smoother than instant, never a long wait. Expanded
     tiles, scroll restores and other in-view state live outside
     this key, so they don't retrigger the fade. */
  const viewFadeKey = `${view}::${openSlug ?? ""}::${selectedLeagues ? selectedLeagues.join(",") : "all"}`;

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]" style={{ fontFamily: "var(--font-sans)" }}>
      {/* Masthead — a floating pill; filtering lives in the hamburger menu */}
      <header ref={headerRef} className="sticky top-0 z-30 bg-[var(--bg)] pt-safe">
        <div className="mx-auto max-w-3xl px-3 pt-3 pb-2">
          <div className="relative flex items-center rounded-full border border-[var(--border)] bg-[var(--surface)] py-1.5 pr-1.5 pl-1.5">
            <button
              type="button"
              aria-label="Open menu — filter the feed"
              onClick={() => setMenuOpen(true)}
              className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface-alt)] text-lg leading-none"
            >
              ☰
            </button>
            <button
              type="button"
              aria-label="ChipKickMedia — News"
              onClick={() => {
                /* Header tap = scroll to top. From another view it
                   goes to News (the landing tab) first, through
                   the gentle crossfade. */
                if (isNews && !openArticle) scrollWindowToTop();
                else withFade(goNews);
              }}
              className="min-w-0 flex-1 px-2 text-center"
            >
              {isNews && !openArticle ? (
                /* The full badge wordmark lives in the header on
                   News only; everywhere else the header carries
                   just the small ball mark. */
                <span className="block truncate text-[21px] leading-tight font-black tracking-tight text-[var(--accent)]">
                  ChipKickMedia
                </span>
              ) : (
                <span aria-hidden className="flex items-center justify-center">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--gold-deep)] text-[10px] font-black tracking-[0.14em] text-[var(--accent)]">
                    CK
                  </span>
                </span>
              )}
            </button>
            {/* Listen lives in the header now (Rik, 2026-12-08):
                the headphones button opens the full Listen view —
                ABC Sport Live card, Podcasts, Watch highlights —
                exactly as the old footer tab did. It sits beside
                the Add to Home Screen button. */}
            <button
              type="button"
              aria-label={
                hasNewEpisodes
                  ? "Listen — live radio, podcasts and highlights, new podcast episodes available"
                  : "Listen — live radio, podcasts and highlights"
              }
              aria-current={isPodcasts ? "page" : undefined}
              onClick={() => {
                if (!isPodcasts) withFade(() => goPodcasts());
              }}
              className={`relative mr-1.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface-alt)] ${
                isPodcasts ? "text-[var(--accent)]" : "text-[var(--dim)]"
              }`}
            >
              <ListenIcon />
              {hasNewEpisodes && (
                <span aria-hidden className="absolute top-1 right-1 h-2 w-2 rounded-full bg-[var(--accent)]" />
              )}
            </button>
            {standalone ? (
              <span aria-hidden className="w-10 shrink-0" />
            ) : (
              <button
                type="button"
                aria-label="Add ChipKickMedia to your home screen"
                onClick={onInstallClick}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface-alt)] text-[var(--accent)]"
              >
                <svg aria-hidden viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 3v10" />
                  <path d="m7.5 8.5 4.5 4.5 4.5-4.5" />
                  <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
                </svg>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Add to Home Screen instructions — shown where the browser
          offers no install prompt (iPhone / Safari), or if the
          prompt could not be shown. */}
      {installHelpOpen && (
        <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="Add ChipKickMedia to your home screen">
          <button type="button" aria-label="Close install instructions" className="drawer-overlay absolute inset-0 bg-black/50" onClick={() => setInstallHelpOpen(false)} />
          <div className="drawer-panel absolute inset-x-0 bottom-0 mx-auto w-full max-w-md rounded-t-2xl border border-[var(--border)] bg-[var(--surface)] px-5 pt-5 pb-safe">
            <div className="mb-3 flex items-start justify-between gap-3">
              <p className="text-lg font-black text-[var(--accent)]">Add to Home Screen</p>
              <button
                type="button"
                aria-label="Close install instructions"
                onClick={() => setInstallHelpOpen(false)}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border)] text-lg"
              >
                ✕
              </button>
            </div>
            <p className="mb-4 text-sm text-[var(--dim)]">
              Put ChipKickMedia on your home screen so it opens like an app — full screen, one tap from your news.
            </p>
            <p className="mb-1 text-sm font-bold">On iPhone or iPad (Safari)</p>
            <ol className="mb-4 list-decimal pl-5 text-sm leading-6">
              <li>Tap the Share button in Safari's toolbar.</li>
              <li>Scroll down and tap “Add to Home Screen”.</li>
              <li>Tap “Add” in the top right corner.</li>
            </ol>
            <p className="mb-1 text-sm font-bold">On Android (Chrome)</p>
            <ol className="list-decimal pl-5 text-sm leading-6">
              <li>Tap the ⋮ menu in Chrome's toolbar.</li>
              <li>Tap “Add to Home screen” or “Install app”.</li>
              <li>Tap “Install” to confirm.</li>
            </ol>
          </div>
        </div>
      )}

      {/* Live radio — a bottom sheet over whatever tab is open, not
          a page. Two taps to listen from anywhere: Radio in the
          header, then a station. */}
      {radioSheetOpen && (
        <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="Live radio">
          <button type="button" aria-label="Close radio" className="drawer-overlay absolute inset-0 bg-black/50" onClick={() => setRadioSheetOpen(false)} />
          <div className="sheet-panel absolute inset-x-0 bottom-0 mx-auto w-full max-w-md rounded-t-2xl border border-[var(--border)] bg-[var(--surface)] px-5 pt-5 pb-safe">
            <div className="mb-3 flex items-start justify-between gap-3">
              <p className="text-lg font-black text-[var(--accent)]">Live Radio</p>
              <button
                type="button"
                aria-label="Close radio"
                onClick={() => setRadioSheetOpen(false)}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border)] text-lg"
              >
                ✕
              </button>
            </div>

            {radioStation && (
              <div className="mb-4 flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] py-2 pr-2 pl-4">
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-black tracking-widest text-[var(--accent)] uppercase">
                    {radioPlaying ? "Now playing" : "Paused"}
                  </p>
                  <p className="truncate text-sm font-bold">{radioStation.name}</p>
                </div>
                <button
                  type="button"
                  aria-label={radioPlaying ? `Pause ${radioStation.name}` : `Play ${radioStation.name}`}
                  onClick={toggleRadio}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)]"
                >
                  {radioPlaying ? <PauseIcon /> : <PlayIcon />}
                </button>
                <button
                  type="button"
                  aria-label={`Stop ${radioStation.name} and turn the radio off`}
                  onClick={stopRadio}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)]"
                >
                  <StopIcon />
                </button>
              </div>
            )}

            {radioError && (
              <div role="alert" className="mb-4 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3">
                <p className="text-sm font-bold text-red-300">
                  Couldn&rsquo;t play {radioError.stationName} — stream unavailable
                </p>
                <p className="mt-0.5 text-xs text-[var(--dim)]">Tap the station again to retry.</p>
              </div>
            )}

            <ul className="flex flex-col gap-2">
              {radioStations.map((station) => {
                const isCurrent = radioStation?.id === station.id;
                return (
                  <li key={station.id}>
                    <div
                      className={`flex items-center gap-3 rounded-xl border bg-[var(--surface-alt)] px-3 py-2.5 ${
                        isCurrent ? "border-[var(--gold-deep)]" : "border-[var(--border)]"
                      }`}
                    >
                      <span aria-hidden className="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[var(--surface)] text-[11px] font-black text-[var(--accent)]">
                        {station.name.replace(/[^A-Z0-9]/gi, "").slice(0, 2).toUpperCase()}
                        {station.logoUrl && (
                          <img
                            src={station.logoUrl}
                            alt=""
                            className="absolute inset-0 h-full w-full object-contain"
                            onError={(e) => {
                              e.currentTarget.style.display = "none";
                            }}
                          />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-bold">
                          {station.name}
                          {isCurrent && radioPlaying && (
                            <span className="ml-2 align-middle">
                              <RadioEqBars />
                            </span>
                          )}
                        </span>
                        <span className="block truncate text-xs text-[var(--dim)]">{station.covers}</span>
                        <a
                          href={station.websiteUrl}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={`Visit the ${station.name} website (opens in a new tab)`}
                          className="mt-0.5 inline-block text-xs font-bold text-[var(--accent)]"
                        >
                          Station website ↗
                        </a>
                      </span>
                      <button
                        type="button"
                        aria-label={
                          isCurrent
                            ? radioPlaying
                              ? `Pause ${station.name}`
                              : `Play ${station.name}`
                            : `Play ${station.name}`
                        }
                        onClick={() => playRadioStation(station)}
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)]"
                      >
                        {isCurrent && radioPlaying ? <PauseIcon /> : <PlayIcon />}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
            <p className="mt-4 text-xs leading-5 text-[var(--dim)]">
              ABC Sport is owned by the ABC and streams direct from the ABC to your device — ChipKickMedia does not host or record it. Station list via the Radio Browser API.
            </p>
          </div>
        </div>
      )}

            {/* Support — a bottom sheet, opened from the hamburger menu's
          Support button.
          Voluntary PayID support only: the sheet shows the PayID
          and a copy button, and the payment itself is made from
          the supporter's own bank app. Its second view is the
          Request Invoice form — the request is emailed to Heat
          Street Productions by the requestInvoice action; no
          payment is taken in the app and the email address is
          never stored. */}
      {supportSheetOpen && (
        <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="Support ChipKickMedia">
          <button type="button" aria-label="Close support" className="drawer-overlay absolute inset-0 bg-black/50" onClick={closeSupportSheet} />
          <div className="sheet-panel absolute inset-x-0 bottom-0 mx-auto w-full max-w-md rounded-t-2xl border border-[var(--border)] bg-[var(--surface)] px-5 pt-5 pb-safe">
            {supportView === "main" ? (
              <>
                <div className="mb-3 flex items-start justify-between gap-3">
                  <p className="text-lg font-black text-[var(--accent)]">Support ChipKickMedia</p>
                  <button
                    type="button"
                    aria-label="Close support"
                    onClick={closeSupportSheet}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border)] text-lg"
                  >
                    ✕
                  </button>
                </div>
                <p className="text-sm text-[var(--dim)]">ChipKickMedia is run by Heat Street Productions.</p>
                <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] px-4 py-3">
                  <p className="text-[10px] font-black tracking-widest text-[var(--accent)] uppercase">PayID</p>
                  <p className="mt-1 text-base font-bold break-all">{SUPPORT_PAYID}</p>
                </div>
                <button
                  type="button"
                  aria-label={payIdCopied ? "PayID copied" : `Copy PayID ${SUPPORT_PAYID}`}
                  onClick={() => void copyPayId()}
                  className="mt-4 w-full rounded-full bg-[var(--accent)] px-5 py-3 font-bold text-[var(--accent-ink)]"
                >
                  {payIdCopied ? "Copied" : "Copy PayID"}
                </button>
                <p className="mt-4 text-sm leading-6 text-[var(--dim)]">
                  Pay via your bank app to this PayID. No fees, no account needed in this app.
                </p>
                <button
                  type="button"
                  aria-label="Request an invoice"
                  onClick={() => {
                    setInvoiceError(null);
                    setSupportView("invoice");
                  }}
                  className="mt-3 w-full rounded-full border border-[var(--gold-deep)] px-5 py-3 font-bold text-[var(--accent)]"
                >
                  Request Invoice
                </button>
                <button
                  type="button"
                  aria-label="Close support"
                  onClick={closeSupportSheet}
                  className="mt-3 w-full rounded-full border border-[var(--border)] px-5 py-3 font-bold"
                >
                  Close
                </button>
              </>
            ) : supportView === "invoice" ? (
              <>
                <div className="mb-3 flex items-start justify-between gap-3">
                  <p className="text-lg font-black text-[var(--accent)]">Request an Invoice</p>
                  <button
                    type="button"
                    aria-label="Close support"
                    onClick={closeSupportSheet}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border)] text-lg"
                  >
                    ✕
                  </button>
                </div>
                <p className="text-sm leading-6 text-[var(--dim)]">
                  Ask for an invoice and we will email one to you. You do not pay anything in this app — payment
                  is by PayID from your own bank app.
                </p>
                <div className="mt-4">
                  <label htmlFor="invoice-email" className="text-[13px] font-bold">
                    Your email
                  </label>
                  <input
                    {...FIELDS.requestInvoice.email}
                    id="invoice-email"
                    type="email"
                    autoComplete="email"
                    placeholder="you@example.com"
                    value={invoiceEmail}
                    onChange={(e) => setInvoiceEmail(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] px-3.5 py-2.5 text-sm text-[var(--text)]"
                  />
                </div>
                <div className="mt-3">
                  <label htmlFor="invoice-amount" className="text-[13px] font-bold">
                    Amount you want to support with{" "}
                    <span className="font-normal text-[var(--dim)]">(optional)</span>
                  </label>
                  <input
                    {...FIELDS.requestInvoice.amount}
                    id="invoice-amount"
                    type="text"
                    inputMode="decimal"
                    placeholder="e.g. 20"
                    value={invoiceAmount}
                    onChange={(e) => setInvoiceAmount(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] px-3.5 py-2.5 text-sm text-[var(--text)]"
                  />
                </div>
                <div className="mt-3">
                  <label htmlFor="invoice-message" className="text-[13px] font-bold">
                    Message <span className="font-normal text-[var(--dim)]">(optional)</span>
                  </label>
                  <input
                    {...FIELDS.requestInvoice.message}
                    id="invoice-message"
                    type="text"
                    value={invoiceMessage}
                    onChange={(e) => setInvoiceMessage(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] px-3.5 py-2.5 text-sm text-[var(--text)]"
                  />
                </div>
                <input
                  {...FIELDS.requestInvoice.website}
                  type="text"
                  name="website"
                  autoComplete="off"
                  tabIndex={-1}
                  aria-hidden="true"
                  value={invoiceWebsite}
                  onChange={(e) => setInvoiceWebsite(e.target.value)}
                  className="hidden"
                />
                {invoiceError && (
                  <p role="alert" className="mt-3 text-sm font-bold text-red-300">
                    {invoiceError}
                  </p>
                )}
                <button
                  type="button"
                  aria-label="Send invoice request"
                  onClick={sendInvoiceRequest}
                  disabled={invoiceMutation.isPending}
                  className="mt-4 w-full rounded-full bg-[var(--accent)] px-5 py-3 font-bold text-[var(--accent-ink)] disabled:opacity-60"
                >
                  {invoiceMutation.isPending ? "Sending…" : "Send Request"}
                </button>
                <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] px-4 py-3">
                  <p className="text-[10px] font-black tracking-widest text-[var(--accent)] uppercase">
                    How confirmation works
                  </p>
                  <p className="mt-1 text-[13px] leading-relaxed text-[var(--dim)]">
                    PayID has no auto-confirm in this app. To confirm, use your email or invoice number as the
                    PayID reference in your bank app, then email your bank receipt to info@heatstreet.com.au if
                    you want an acknowledgement. Owner checks bank statement manually for that reference.
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Back to Support"
                  onClick={() => setSupportView("main")}
                  className="mt-3 w-full rounded-full border border-[var(--border)] px-5 py-3 font-bold"
                >
                  Back
                </button>
              </>
            ) : (
              <>
                <div className="mb-3 flex items-start justify-between gap-3">
                  <p className="text-lg font-black text-[var(--accent)]">Request an Invoice</p>
                  <button
                    type="button"
                    aria-label="Close support"
                    onClick={closeSupportSheet}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border)] text-lg"
                  >
                    ✕
                  </button>
                </div>
                <p className="text-sm leading-6">
                  Invoice request sent. We will email you an invoice to your email. Pay via PayID to
                  info@heatstreet.com.au using the invoice number as your PayID reference so we can match it.
                </p>
                <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] px-4 py-3">
                  <p className="text-[10px] font-black tracking-widest text-[var(--accent)] uppercase">
                    How confirmation works
                  </p>
                  <p className="mt-1 text-[13px] leading-relaxed text-[var(--dim)]">
                    PayID has no auto-confirm in this app. To confirm, use your email or invoice number as the
                    PayID reference in your bank app, then email your bank receipt to info@heatstreet.com.au if
                    you want an acknowledgement. Owner checks bank statement manually for that reference.
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Close support"
                  onClick={closeSupportSheet}
                  className="mt-4 w-full rounded-full bg-[var(--accent)] px-5 py-3 font-bold text-[var(--accent-ink)]"
                >
                  Close
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Hamburger drawer */}
      {menuOpen && (
        <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="Menu — filter the feed">
          <button type="button" aria-label="Close menu" className="drawer-overlay absolute inset-0 bg-black/50" onClick={closeMenu} />
          <div className="drawer-panel absolute inset-y-0 left-0 flex w-[86%] max-w-sm flex-col bg-[var(--surface)] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-4 pt-safe">
              <div>
                <p className="text-lg font-black text-[var(--accent)]">ChipKickMedia</p>
              </div>
              <button
                type="button"
                aria-label="Close menu"
                onClick={closeMenu}
                className="flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border)] text-lg"
              >
                ✕
              </button>
            </div>
            <div className="flex-1 overflow-y-auto overscroll-contain px-3 py-3">
              <button
                type="button"
                aria-label="Go to Top News"
                onClick={() => goSport("top-news")}
                className={`mb-1 flex w-full items-center justify-between rounded-lg px-3 py-3 text-left font-bold ${
                  view === "top-news" ? "bg-[var(--surface-alt)]" : ""
                }`}
              >
                <span>Top News</span>
                <span className="text-xs font-semibold text-[var(--dim)]">{articles.length} stories</span>
              </button>
              {SPORTS.map((s) => {
                const n = counts.get(s.slug) ?? 0;
                return (
                  <button
                    key={s.slug}
                    type="button"
                    aria-label={`Go to ${s.name}${n ? `, ${n} articles` : ", no articles yet"}`}
                    onClick={() => goSport(s.slug)}
                    className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left ${
                      view === s.slug ? "bg-[var(--surface-alt)]" : ""
                    }`}
                  >
                    <span
                      aria-hidden
                      className="flex h-9 w-11 shrink-0 items-center justify-center rounded border border-[var(--gold-deep)] bg-[var(--surface-alt)] text-[10px] font-black tracking-wide text-[var(--accent)]"
                    >
                      {s.short}
                    </span>
                    <span className="flex-1 font-semibold">{s.name}</span>
                    <span className="text-xs text-[var(--dim)]">{n ? `${n} ${n === 1 ? "story" : "stories"}` : "—"}</span>
                  </button>
                );
              })}

              {/* Archives — stories that have faded out of Top News
                  (over 3 days old, or past the 20 newest) live here,
                  organised by sport, then by date. */}
              <button
                type="button"
                aria-label={
                  archivedArticles.length
                    ? `Go to Archives — ${archivedArticles.length} archived ${archivedArticles.length === 1 ? "story" : "stories"}, organised by sport and date`
                    : "Go to Archives — no archived stories yet"
                }
                onClick={goArchives}
                className={`mt-1 flex w-full items-center justify-between rounded-lg px-3 py-3 text-left font-bold ${
                  view === "archives" ? "bg-[var(--surface-alt)]" : ""
                }`}
              >
                <span className="flex items-center gap-2">
                  <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4 text-[var(--accent)]">
                    <path d="M4 5.5h16M5.5 5.5v13h13v-13M9.5 10h5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  Archives
                </span>
                <span className="text-xs font-semibold text-[var(--dim)]">
                  {archivedArticles.length ? `${archivedArticles.length} ${archivedArticles.length === 1 ? "story" : "stories"}` : "—"}
                </span>
              </button>

              {/* Full Schedule — every league's complete fixtures
                  live ONLY here in the menu; the Schedule tab is
                  just the team picker and My Teams. This entry
                  opens the full fixtures list for all leagues. */}
              <button
                type="button"
                aria-label="Go to Full Schedule — fixtures for every league"
                onClick={() => goFixtures()}
                className={`mt-1 flex w-full items-center justify-between rounded-lg px-3 py-3 text-left font-bold ${
                  view === "fixtures" ? "bg-[var(--surface-alt)]" : ""
                }`}
              >
                <span className="flex items-center gap-2">
                  <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4 text-[var(--accent)]">
                    <path d="M5 5.5h14M5 10h14M5 14.5h9" strokeLinecap="round" />
                    <path d="M4 3.8v16.4M20 3.8v16.4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  Full Schedule
                </span>
                <span className="text-xs font-semibold text-[var(--dim)]">All fixtures</span>
              </button>

              {/* Support — voluntary PayID support. Opens the
                  Support bottom sheet (PayID + copy button); the
                  payment itself happens in the supporter's own
                  bank app, never in this app. */}
              <button
                type="button"
                aria-label="Support ChipKickMedia — voluntary, via PayID"
                onClick={() => {
                  setMenuOpen(false);
                  setSupportSheetOpen(true);
                }}
                className="mt-1 flex w-full items-center justify-between rounded-lg px-3 py-3 text-left font-bold"
              >
                <span className="flex items-center gap-2">
                  <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4 text-[var(--accent)]">
                    <path
                      d="M12 20.5C7 16.9 3.5 13.6 3.5 9.9A4.6 4.6 0 0 1 8.1 5.3c1.6 0 3 .8 3.9 2 .9-1.2 2.3-2 3.9-2a4.6 4.6 0 0 1 4.6 4.6c0 3.7-3.5 7-8.5 10.6Z"
                      strokeLinejoin="round"
                    />
                  </svg>
                  Support
                </span>
                <span className="text-xs font-semibold text-[var(--dim)]">PayID · voluntary</span>
              </button>

              {/* Settings — the menu's quiet end: Support the App
                  (never pushed anywhere else), About the App and
                  Disclosures. Podcasts live behind the header's
                  Listen button now,
                  not in this menu. */}
              <div className="mt-4 border-t border-[var(--border)] pt-3">
                <p className="px-3 text-[10px] font-black tracking-[0.18em] text-[var(--dim)] uppercase">Settings</p>
                <button
                  type="button"
                  aria-label="Go to Support the App — voluntary donations"
                  onClick={goSupport}
                  className={`mt-1 flex w-full items-center gap-2 rounded-lg px-3 py-3 text-left font-bold ${
                    view === "support" ? "bg-[var(--surface-alt)]" : ""
                  }`}
                >
                  <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4 text-[var(--accent)]">
                    <path
                      d="M12 20.5C7 16.9 3.5 13.6 3.5 9.9A4.6 4.6 0 0 1 8.1 5.3c1.6 0 3 .8 3.9 2 .9-1.2 2.3-2 3.9-2a4.6 4.6 0 0 1 4.6 4.6c0 3.7-3.5 7-8.5 10.6Z"
                      strokeLinejoin="round"
                    />
                  </svg>
                  Support the App
                </button>
                <button
                  type="button"
                  aria-label="Go to About the App"
                  onClick={goAbout}
                  className={`flex w-full items-center gap-2 rounded-lg px-3 py-3 text-left font-bold ${
                    view === "about" ? "bg-[var(--surface-alt)]" : ""
                  }`}
                >
                  <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4 text-[var(--accent)]">
                    <circle cx="12" cy="12" r="8.5" />
                    <path d="M12 11v5" strokeLinecap="round" />
                    <circle cx="12" cy="8" r="0.6" fill="currentColor" stroke="none" />
                  </svg>
                  About the App
                </button>
                <button
                  type="button"
                  aria-label="Go to Disclosures"
                  onClick={goDisclosures}
                  className={`flex w-full items-center gap-2 rounded-lg px-3 py-3 text-left font-bold ${
                    view === "disclosures" ? "bg-[var(--surface-alt)]" : ""
                  }`}
                >
                  <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4 text-[var(--accent)]">
                    <path d="M6 3.5h9L19 7.5v13H6z" strokeLinejoin="round" />
                    <path d="M14.5 3.5v4.5H19M9 12h6M9 15.5h6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  Disclosures
                </button>
                <button
                  type="button"
                  aria-label="Go to Privacy Policy"
                  onClick={goPrivacy}
                  className={`flex w-full items-center gap-2 rounded-lg px-3 py-3 text-left font-bold ${
                    view === "privacy" ? "bg-[var(--surface-alt)]" : ""
                  }`}
                >
                  <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4 text-[var(--accent)]">
                    <path d="M12 3.5 5 6v5.5c0 4.3 2.9 7.3 7 9 4.1-1.7 7-4.7 7-9V6l-7-2.5Z" strokeLinejoin="round" />
                    <path d="M9.5 12l1.8 1.8 3.2-3.6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  Privacy Policy
                </button>
                <button
                  type="button"
                  aria-label="Go to Terms"
                  onClick={goTerms}
                  className={`flex w-full items-center gap-2 rounded-lg px-3 py-3 text-left font-bold ${
                    view === "terms" ? "bg-[var(--surface-alt)]" : ""
                  }`}
                >
                  <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4 text-[var(--accent)]">
                    <path d="M7 3.5h7L18.5 8v12.5h-11.5z" strokeLinejoin="round" />
                    <path d="M13.5 3.5v5H18.5M9.5 12.5h5M9.5 16h5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  Terms
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Bottom padding is deliberately generous so the last cards
          always scroll fully clear of the floating footer pill (and
          of the mini player floating above it) — the pill never sits
          over content at the end of the scroll. */}
      <main
        className={`mx-auto max-w-3xl px-4 ${playerMedium ? "pb-64" : "pb-40"}`}
      >
        <div key={viewFadeKey} className={isFadingOut ? "view-fade-out" : "view-fade"}>
        {allQuery.isPending && !articlesStuck ? (
          <p className="py-16 text-center text-[var(--dim)]">Loading news…</p>
        ) : (allQuery.isError || articlesStuck) && !allQuery.data ? (
          <div className="py-16 text-center">
            <p className="font-semibold">The feed didn't load.</p>
            <button
              type="button"
              aria-label="Retry loading articles"
              onClick={() => allQuery.refetch()}
              className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 font-semibold text-[var(--accent-ink)]"
            >
              Try again
            </button>
          </div>
        ) : openArticle ? (
          <ArticleView
            article={openArticle}
            related={(articles.some((a) => a.slug === openArticle.slug) ? articles : archivedArticles).filter(
              (a) => a.sportSlug === openArticle.sportSlug && a.slug !== openArticle.slug,
            )}
            onBack={handleBack}
            onOpen={openStory}
            onSport={
              articles.some((a) => a.slug === openArticle.slug) ? goSport : () => goArchives()
            }
            stickyTop={headerHeight}
          />
        ) : isSports ? (
          <SportsView
            selected={selectedLeagues}
            onToggle={toggleLeague}
            onToggleAll={toggleAllLeagues}
            stickyTop={headerHeight}
          />
        ) : isSchedule ? (
          <ScheduleView
            ladders={ladders}
            fixtureSets={fixtureSets}
            fetchingLatest={autoRefreshState === "running"}
            stickyTop={headerHeight}
          />
        ) : isPodcasts ? (
          <ListenView
            station={radioStations[0] ?? null}
            radioPlaying={radioPlaying}
            radioError={!!radioError && radioError.stationId === (radioStations[0]?.id ?? "")}
            onPlayRadio={(station) => {
              if (radioStation?.id === station.id) toggleRadio();
              else playRadioStation(station);
            }}
            nextFixture={nextFixtureLine}
            player={player}
            highlightNew={highlightNew}
            focusShowId={podcastFocus}
            onSearchFocusChange={setSearchActive}
            stickyTop={headerHeight}
            selectedKeys={activeLeagueKeys}
          />
        ) : isArchives ? (
          <ArchivesView
            articles={archivedArticles}
            loading={archiveQuery.isPending && !archivesStuck}
            error={archiveQuery.isError || archivesStuck}
            onRetry={() => archiveQuery.refetch()}
            onOpen={openStory}
            onBack={handleBack}
            backLabel={`Back to ${feedTitle} News`}
            stickyTop={headerHeight}
          />
        ) : isStandings ? (
          <StandingsView
            ladders={ladders}
            loading={standingsQuery.isPending && !standingsStuck}
            error={standingsQuery.isError || standingsStuck}
            onRetry={() => standingsQuery.refetch()}
            selectedKeys={activeLeagueKeys}
            onGoSports={() => withFade(goSports)}
          />
        ) : isFixtures ? (
          <FixturesView
            sets={fixtureSets}
            loading={fixturesQuery.isPending && !fixturesStuck}
            error={fixturesQuery.isError || fixturesStuck}
            onRetry={() => fixturesQuery.refetch()}
            focusKey={fixtureFocus}
            onFocus={setFixtureFocus}
            onBack={handleBack}
            backLabel="Back"
            stickyTop={headerHeight}
          />
        ) : isSupport ? (
          <SupportView onSupport={() => setSupportSheetOpen(true)} />
        ) : isAbout ? (
          <AboutView />
        ) : isDisclosures ? (
          <DisclosuresView />
        ) : isPrivacy ? (
          <PrivacyView />
        ) : isTerms ? (
          <TermsView />
        ) : view === "top-news" ? (
          <>
            {/* News is news only: no team picker, no sport pills,
                no ladder or fixtures rows, and NO filter chips —
                the leagues are selected on the Sports tab and the
                feed simply follows that selection (Rik, 2026-12-08:
                the selected-league pills in News were messy
                duplicate filter UI). Up here there is a slim link
                across to the Schedule tab and ONE toggle: My Teams
                Only, which swaps the feed to just the reader's
                picked teams (the Schedule picks) and ignores the
                Sports selection while it is on. */}
            <div className="flex items-center pt-3 pb-1">
              <h1 className="text-2xl font-black tracking-wide uppercase">News</h1>
              <button
                type="button"
                aria-label="See the Schedule — fixtures and ladders for your sports"
                onClick={() => withFade(goSchedule)}
                className="ml-auto px-1 py-1.5 text-[13px] font-bold text-[var(--accent)]"
              >
                See Schedule →
              </button>
            </div>

            {/* My Teams Only — the one News toggle. It reads the
                Schedule team picks directly (no separate picker
                here); its state persists on-device. */}
            <div className="flex items-center pb-1">
              <button
                type="button"
                role="switch"
                aria-checked={myTeamsOnly}
                aria-label="My Teams Only — show only news about the teams you picked in Schedule"
                onClick={toggleMyTeamsOnly}
                className="flex items-center gap-2.5 py-1.5"
              >
                <span
                  aria-hidden
                  className={`relative h-6 w-11 shrink-0 rounded-full border transition-colors ${
                    myTeamsOnly
                      ? "border-[var(--accent)] bg-[var(--accent)]"
                      : "border-[var(--border)] bg-[var(--surface-alt)]"
                  }`}
                >
                  <span
                    className={`absolute top-1/2 -translate-y-1/2 rounded-full ${
                      myTeamsOnly ? "right-1 bg-[var(--accent-ink)]" : "left-1 bg-[var(--dim)]"
                    }`}
                    style={{ height: 18, width: 18 }}
                  />
                </span>
                <span className="text-sm font-bold">My Teams Only</span>
              </button>
              {myTeamsOnly && hasTeamPicks && (
                <span className="ml-2 text-xs font-semibold text-[var(--dim)]">
                  {pickedTeamMatchers.length}{" "}
                  {pickedTeamMatchers.length === 1 ? "team" : "teams"} picked in Schedule
                </span>
              )}
            </div>

            {/* My Teams Only with nothing picked yet: a clear
                prompt, never a blank feed and never all news. The
                picks are local, so this shows immediately — it
                does not wait on the news read. */}
            {myTeamsOnly && !hasTeamPicks && (
              <div className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-10 text-center">
                <p className="text-lg font-black tracking-wide uppercase">My Teams Only</p>
                <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-[var(--dim)]">
                  Pick your teams in Schedule to see news for your teams.
                </p>
                <button
                  type="button"
                  aria-label="Go to Schedule to pick your teams"
                  onClick={() => withFade(goSchedule)}
                  className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 font-bold text-[var(--accent-ink)]"
                >
                  Pick teams in Schedule
                </button>
              </div>
            )}

            {/* News only from here — the selected leagues'
                ChipKickMedia stories, then their external Latest
                news, newest first. No standings or fixtures, and
                no unselected league's stories are ever injected. */}
            {feedArticles.length > 0 && feedArticles[0] ? (
              <>
                <LeadCard
                  article={feedArticles[0]}
                  onOpen={openStory}
                  expanded={expandedIds.has(feedArticles[0].id)}
                  onToggleExpanded={() => {
                    const lead = feedArticles[0];
                    if (lead) toggleExpanded(lead.id);
                  }}
                />
                {feedArticles.length > 1 && (
                  <section aria-label="Top stories" className="mt-3 flex flex-col gap-3">
                    {feedArticles.slice(1).map((a) => (
                      <StoryRow
                        key={a.id}
                        article={a}
                        onOpen={openStory}
                        expanded={expandedIds.has(a.id)}
                        onToggleExpanded={() => toggleExpanded(a.id)}
                      />
                    ))}
                  </section>
                )}
              </>
            ) : null}

            {feedNews && feedNews.items.length > 0 && (
              <section aria-label="Latest news from around the web" className="mt-5">
                <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">
                  Latest news
                </h2>
                {feedNews.updatedAt && (
                  <p className="mt-1 text-[11px] text-[var(--dim)]">{updatedAgoLabel(feedNews.updatedAt)}</p>
                )}
                <div className="mt-2 flex flex-col gap-3">
                  {feedNews.items.map((item) => (
                    /* The story URL is the render key: item ids are
                       only unique within a league's list, and this
                       feed can merge several leagues. */
                    <NewsCard key={item.url} item={item} />
                  ))}
                </div>
                <SponsoredCard />
              </section>
            )}

            {/* Nothing for this sport right now. Three states:
                while the first-load refresh is still running (the
                caches have never been fetched at all) this is a
                loading state; if that refresh finished and the
                caches are still completely empty it is an error
                state with a Retry; once the caches hold data it
                is a simple "No fresh stories right now" message
                — nothing else, no button. */}
            {feedArticles.length === 0 && (!newsQuery.isPending || newsStuck) && (!feedNews || feedNews.items.length === 0) && !(myTeamsOnly && !hasTeamPicks) && (
              (newsQuery.isError || newsStuck) && !newsQuery.data && !firstLoadLoading && !firstLoadFailed ? (
                <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-10 text-center">
                  <p className="text-lg font-black tracking-wide uppercase">The latest didn't load</p>
                  <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-[var(--dim)]">
                    The news read didn't come back. Check your connection and try again.
                  </p>
                  <button
                    type="button"
                    aria-label="Retry loading the news"
                    onClick={() => newsQuery.refetch()}
                    className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 font-bold text-[var(--accent-ink)]"
                  >
                    Try again
                  </button>
                </div>
              ) : firstLoadLoading ? (
                <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-10 text-center" role="status">
                  <p className="text-lg font-black tracking-wide uppercase">Loading the latest</p>
                  <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-[var(--dim)]">
                    Fetching the newest stories, ladders and fixtures — a first load takes a few seconds.
                  </p>
                </div>
              ) : firstLoadFailed ? (
                <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-10 text-center">
                  <p className="text-lg font-black tracking-wide uppercase">The latest didn't load</p>
                  <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-[var(--dim)]">
                    The first scan didn't come back. Check your connection and try again.
                  </p>
                  <button
                    type="button"
                    aria-label="Retry loading the latest news, ladders and fixtures"
                    onClick={retryFirstLoad}
                    className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 font-bold text-[var(--accent-ink)]"
                  >
                    {autoRefreshMutation.isPending ? "Refreshing…" : "Try again"}
                  </button>
                  {refreshError && (
                    <p role="alert" className="mx-auto mt-3 max-w-sm text-[13px] font-semibold text-red-300">
                      {refreshError}
                    </p>
                  )}
                </div>
              ) : (
              <p className="mt-4 px-5 py-10 text-center text-base font-semibold text-[var(--dim)]">
                {myTeamsOnly
                  ? "No fresh stories for your teams right now."
                  : selectedLeagues !== null && selectedLeagues.length === 0
                    ? "No leagues selected — pick your leagues in Sports to see their news."
                    : selectedLeagues !== null && selectedLeagues.length === 1
                      ? `No fresh ${feedTitle} stories right now.`
                      : "No fresh stories right now."}
              </p>
              )
            )}
          </>
        ) : (
          <>
            <div className="pt-4 pb-1">
              <h1 className="text-2xl font-black tracking-wide uppercase">
                {viewTitle}
              </h1>
            </div>

            {visible.length === 0 ? (
              <div className="mt-6 rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)] px-5 py-10 text-center">
                <p className="text-lg font-black tracking-wide uppercase">
                  {viewSport ? `No ${viewSport.name} stories yet` : "No AFL stories yet"}
                </p>
              </div>
            ) : (
              <section aria-label={`${viewTitle} stories`} className="mt-3 flex flex-col gap-3">
                {visible.map((a) => (
                  <StoryRow key={a.id} article={a} onOpen={openStory} />
                ))}
              </section>
            )}
          </>
        )}
        </div>
      </main>

      {/* The one shared podcast audio element */}
      <audio ref={audioRef} preload="metadata" aria-hidden="true" />

      {/* The live radio element — never unmounted and never paused
          on visibilitychange, so a station keeps playing while the
          app is minimised or the screen is off. preload="none": the
          radio only ever loads a stream on an explicit Play tap. */}
      <audio ref={radioAudioRef} preload="none" aria-hidden="true" />

      {/* THE shared mini player — one bar for podcast and radio
          alike, floating just above the footer nav (never over
          it, so News / Home / Podcasts stay tappable, and with
          safe-area clearance below the nav so nothing sits under
          the Powered by Netlify badge). It shows the medium that
          was started most recently: a podcast episode gets a
          progress bar with seek plus elapsed / remaining times;
          the radio gets a LIVE badge and no seek (a live stream
          has nothing to seek). Both get the same controls — one
          Play/Pause toggle that flips with the real play state,
          Stop (fully stops and clears the medium), mute, and a
          Close X (stops and removes the bar). The bar renders from
          the same state as the episode rows and the radio sheet,
          so the bar and the lists never disagree: paused in the
          list means the bar shows Play. */}
      {playerMedium && (
        <div
          className={`fixed inset-x-0 z-40 transition-all duration-300 ${
            searchActive ? "pointer-events-none translate-y-4 opacity-0" : ""
          }`}
          style={{ bottom: "calc(5.5rem + env(safe-area-inset-bottom, 0px))" }}
          aria-hidden={searchActive || undefined}
        >
          <div className="mx-auto max-w-3xl px-3 pb-2">
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
              {playerMedium === "podcast" && currentTrack ? (
                <>
                  <div className="flex items-start gap-2">
                    <button
                      type="button"
                      aria-label="Open Listen"
                      onClick={() => goPodcasts()}
                      className="min-w-0 flex-1 text-left"
                    >
                      <span className="flex items-center gap-2">
                        <span aria-hidden className="now-playing-dot shrink-0" />
                        <span className="text-[10px] font-black tracking-widest text-[var(--accent)] uppercase">
                          Podcast
                        </span>
                        <span className="truncate text-[13px] font-bold">{currentTrack.title}</span>
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] text-[var(--dim)]">
                        {currentTrack.subtitle}
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label="Close the player — stop the podcast"
                      onClick={stopPodcast}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface-alt)] text-sm"
                    >
                      ✕
                    </button>
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-[11px] font-semibold text-[var(--dim)] tabular-nums">
                    <span aria-hidden>{clockLabel(elapsed)}</span>
                    <input
                      type="range"
                      aria-label={`Seek in ${currentTrack.title} — ${clockLabel(elapsed)} of ${clockLabel(
                        duration > 0 ? duration : currentTrack.durationSecs,
                      )}`}
                      min={0}
                      max={Math.max(1, Math.floor(duration > 0 ? duration : currentTrack.durationSecs))}
                      step={1}
                      value={Math.min(
                        Math.floor(elapsed),
                        Math.max(1, Math.floor(duration > 0 ? duration : currentTrack.durationSecs)),
                      )}
                      onChange={(e) => seekTo(Number(e.target.value))}
                      className="min-w-0 flex-1 accent-[var(--accent)]"
                    />
                    <span aria-hidden>
                      -
                      {clockLabel(
                        Math.max(0, (duration > 0 ? duration : currentTrack.durationSecs) - elapsed),
                      )}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-2">
                    <button
                      type="button"
                      aria-label={isPlaying ? `Pause: ${currentTrack.title}` : `Play: ${currentTrack.title}`}
                      onClick={togglePlay}
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)]"
                    >
                      {isPlaying ? <PauseIcon /> : <PlayIcon />}
                    </button>
                    <button
                      type="button"
                      aria-label={`Stop: ${currentTrack.title}`}
                      onClick={stopPodcast}
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface-alt)]"
                    >
                      <StopIcon />
                    </button>
                    <button
                      type="button"
                      aria-label={muted ? "Unmute the player" : "Mute the player"}
                      aria-pressed={muted}
                      onClick={toggleMute}
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface-alt)]"
                    >
                      {muted ? <VolumeOffIcon /> : <VolumeOnIcon />}
                    </button>
                  </div>
                </>
              ) : radioStation ? (
                <>
                  <div className="flex items-start gap-2">
                    <button
                      type="button"
                      aria-label={
                        radioError && radioError.stationId === radioStation.id
                          ? `Radio — couldn't play ${radioStation.name}, stream unavailable. Open the radio to retry`
                          : `Radio — ${radioStation.name}. Open the radio to change station`
                      }
                      onClick={() => setRadioSheetOpen(true)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <span className="flex items-center gap-2">
                        {radioPlaying ? (
                          <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-red-600 px-2 py-0.5 text-[9px] font-black tracking-widest text-white uppercase">
                            <span aria-hidden className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
                            Live
                          </span>
                        ) : (
                          <span className="shrink-0 rounded-full border border-[var(--border)] px-2 py-0.5 text-[9px] font-black tracking-widest text-[var(--dim)] uppercase">
                            Paused
                          </span>
                        )}
                        <span className="text-[10px] font-black tracking-widest text-[var(--accent)] uppercase">
                          Radio
                        </span>
                        <span className="truncate text-[13px] font-bold">{radioStation.name}</span>
                        {radioPlaying && (
                          <span aria-hidden className="shrink-0">
                            <RadioEqBars />
                          </span>
                        )}
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] text-[var(--dim)]">
                        {radioError && radioError.stationId === radioStation.id
                          ? "Couldn't play — stream unavailable"
                          : radioStation.covers}
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label="Close the player — stop the radio"
                      onClick={stopRadio}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface-alt)] text-sm"
                    >
                      ✕
                    </button>
                  </div>
                  <div className="mt-2 flex items-center gap-2">
                    <button
                      type="button"
                      aria-label={radioPlaying ? `Pause ${radioStation.name}` : `Play ${radioStation.name}`}
                      onClick={toggleRadio}
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)]"
                    >
                      {radioPlaying ? <PauseIcon /> : <PlayIcon />}
                    </button>
                    <button
                      type="button"
                      aria-label={`Stop ${radioStation.name} and turn the radio off`}
                      onClick={stopRadio}
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface-alt)]"
                    >
                      <StopIcon />
                    </button>
                    <button
                      type="button"
                      aria-label={muted ? "Unmute the player" : "Mute the player"}
                      aria-pressed={muted}
                      onClick={toggleMute}
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface-alt)]"
                    >
                      {muted ? <VolumeOffIcon /> : <VolumeOnIcon />}
                    </button>
                  </div>
                </>
              ) : null}
            </div>
          </div>
        </div>
      )}
      {/* Footer nav — Sports | News | Schedule | Standings on a
          dark pill bar. All four buttons are EVEN: equal width,
          same size, no larger centre button. The active tab is
          gold; inactive tabs are muted. Listen is not here any
          more — it lives in the header (headphones button). */}
      <nav
        aria-label="Main navigation"
        aria-hidden={searchActive || undefined}
        className={`fixed inset-x-0 bottom-0 z-40 pb-safe transition-all duration-300 ${
          searchActive ? "pointer-events-none translate-y-[130%] opacity-0" : ""
        }`}
      >
        <div className="mx-auto max-w-3xl px-3 pb-3">
          <div className="grid grid-cols-4 rounded-full border border-[var(--border)] bg-[var(--surface)] px-1.5 py-1.5">
            <button
              type="button"
              aria-label="Sports — choose your leagues"
              aria-current={isSports && !openArticle ? "page" : undefined}
              onClick={() => {
                if (isSports && !openArticle) scrollWindowToTop();
                else withFade(goSports);
              }}
              className={`flex flex-col items-center gap-0.5 rounded-full px-2 py-1.5 text-[11px] font-bold ${
                isSports && !openArticle ? "text-[var(--accent)]" : "text-[var(--dim)]"
              }`}
            >
              <SportsIcon />
              Sports
            </button>
            <button
              type="button"
              aria-label="News — the news feed"
              aria-current={isNews && !openArticle ? "page" : undefined}
              onClick={() => {
                /* Tapping News while already on News scrolls to the
                   top of the feed; from anywhere else it goes to
                   the feed (through the gentle crossfade). */
                if (isNews && !openArticle) scrollWindowToTop();
                else withFade(goNews);
              }}
              className={`flex flex-col items-center gap-0.5 rounded-full px-2 py-1.5 text-[11px] font-bold ${
                isNews && !openArticle ? "text-[var(--accent)]" : "text-[var(--dim)]"
              }`}
            >
              <NewsIcon />
              News
            </button>
            <button
              type="button"
              aria-label="Schedule — your teams and their next games"
              aria-current={isSchedule && !openArticle ? "page" : undefined}
              onClick={() => {
                if (isSchedule && !openArticle) scrollWindowToTop();
                else withFade(goSchedule);
              }}
              className={`flex flex-col items-center gap-0.5 rounded-full px-2 py-1.5 text-[11px] font-bold ${
                isSchedule && !openArticle ? "text-[var(--accent)]" : "text-[var(--dim)]"
              }`}
            >
              <ScheduleIcon />
              Schedule
            </button>
            <button
              type="button"
              aria-label="Standings — ladders for your leagues"
              aria-current={isStandings && !openArticle ? "page" : undefined}
              onClick={() => {
                if (isStandings && !openArticle) scrollWindowToTop();
                else withFade(goStandingsTab);
              }}
              className={`flex flex-col items-center gap-0.5 rounded-full px-2 py-1.5 text-[11px] font-bold ${
                isStandings && !openArticle ? "text-[var(--accent)]" : "text-[var(--dim)]"
              }`}
            >
              <StandingsIcon />
              Standings
            </button>
          </div>
        </div>
      </nav>
    </div>
  );
}

function LeadCard({
  article,
  onOpen,
  expanded: expandedProp,
  onToggleExpanded,
}: {
  article: Article;
  onOpen: (slug: string) => void;
  /* Controlled expansion (Home feed) — the App owns the state so
     Back can restore it and a sport switch can collapse it. Without
     the props the card manages its own state (archive lists). */
  expanded?: boolean;
  onToggleExpanded?: () => void;
}) {
  const theme = sportTheme(article);
  const [internalExpanded, setInternalExpanded] = useState(false);
  const expanded = expandedProp ?? internalExpanded;
  const setExpanded = (v: boolean | ((prev: boolean) => boolean)) => {
    if (onToggleExpanded) {
      const next = typeof v === "function" ? (v as (p: boolean) => boolean)(expanded) : v;
      if (next !== expanded) onToggleExpanded();
    } else {
      setInternalExpanded(v as boolean | ((p: boolean) => boolean));
    }
  };
  const paragraphs = useMemo(() => article.body.split("\n\n").filter(Boolean), [article.body]);
  const regionId = `lead-body-${article.id}`;
  return (
    <article className="pt-3">
      <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
        <div className="px-3.5 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <SportTag theme={theme} />
            <span className="rounded border border-[var(--border)] px-2 py-0.5 text-[10px] font-black tracking-widest text-[var(--accent)]">
              {article.kicker}
            </span>
            <span className="text-[10px] font-bold tracking-[0.18em] text-[var(--dim)] uppercase">
              Top story · <span className="text-[var(--accent)]">{article.publishedLabel}</span>
            </span>
            {article.formatLabel && (
              <span className="rounded-full border border-[var(--border)] px-2 py-0.5 text-[10px] font-semibold text-[var(--dim)]">
                {article.formatLabel}
              </span>
            )}
          </div>
          <h1 className={`mt-2 text-[22px] leading-[1.15] font-black tracking-wide uppercase ${expanded ? "" : "line-clamp-2"}`}>
            {article.headline}
          </h1>
          {!expanded && (
            <p className="mt-1.5 line-clamp-2 max-w-xl text-[13px] leading-snug text-[var(--dim)]">{article.standfirst}</p>
          )}

          {expanded && (
            <div id={regionId} className="expand-fade mt-2 space-y-2">
              <p className="text-[13px] leading-relaxed font-medium">{article.standfirst}</p>
              {paragraphs.map((p, i) => (
                <p key={i} className="text-[13px] leading-relaxed text-[var(--dim)]">
                  {p}
                </p>
              ))}
              <button
                type="button"
                aria-label={`Open the full story page: ${article.headline}`}
                onClick={() => onOpen(article.slug)}
                className="text-[12px] font-bold text-[var(--accent)] underline underline-offset-4"
              >
                Open the full story →
              </button>
            </div>
          )}

          <div className="mt-2 flex flex-wrap items-center gap-3">
            <button
              type="button"
              aria-label={expanded ? `Collapse: ${article.headline}` : `Expand to read more: ${article.headline}`}
              aria-expanded={expanded}
              aria-controls={regionId}
              onClick={() => setExpanded((v) => !v)}
              className="rounded-full border border-[var(--border)] bg-[var(--surface-alt)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--accent)]"
            >
              {expanded ? "Collapse ⌃" : "Read more ⌄"}
            </button>
            {/* Persistent — the full story page is always one tap
                away, expanded or not, so expanding never costs the
                reader their place. */}
            <button
              type="button"
              aria-label={`Read the full article: ${article.headline}`}
              onClick={() => onOpen(article.slug)}
              className="text-[12px] font-bold text-[var(--accent)]"
            >
              Read full article →
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}

function StoryRow({
  article,
  onOpen,
  expanded: expandedProp,
  onToggleExpanded,
}: {
  article: Article;
  onOpen: (slug: string) => void;
  expanded?: boolean;
  onToggleExpanded?: () => void;
}) {
  const theme = sportTheme(article);
  const [internalExpanded, setInternalExpanded] = useState(false);
  const expanded = expandedProp ?? internalExpanded;
  const setExpanded = (v: boolean | ((prev: boolean) => boolean)) => {
    if (onToggleExpanded) {
      const next = typeof v === "function" ? (v as (p: boolean) => boolean)(expanded) : v;
      if (next !== expanded) onToggleExpanded();
    } else {
      setInternalExpanded(v as boolean | ((p: boolean) => boolean));
    }
  };
  const paragraphs = useMemo(() => article.body.split("\n\n").filter(Boolean), [article.body]);
  const regionId = `story-body-${article.id}`;
  return (
    <article className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
      <div className="px-3 py-2.5">
        <div className="flex gap-2.5">
          <button
            type="button"
            aria-label={`Read: ${article.headline}`}
            onClick={() => onOpen(article.slug)}
            className="flex min-w-0 flex-1 gap-2.5 text-left"
          >
            <span
              aria-hidden
              className="mt-0.5 flex h-9 w-10 shrink-0 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface-alt)] text-[9px] font-black tracking-wide text-[var(--dim)]"
            >
              {theme.label}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <SportTag theme={theme} />
                <span className="text-[10px] font-black tracking-widest text-[var(--accent)]">{article.kicker}</span>
                <span className="text-[10px] font-bold tracking-wider text-[var(--dim)] uppercase">
                  {article.publishedLabel}
                </span>
                {article.formatLabel && (
                  <span className="rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-[10px] font-bold text-[var(--dim)]">
                    {article.formatLabel}
                  </span>
                )}
              </span>
              <span className="mt-0.5 line-clamp-2 block text-[15px] leading-snug font-black tracking-wide uppercase">
                {article.headline}
              </span>
              {!expanded && (
                <span className="mt-0.5 line-clamp-2 block text-[12.5px] leading-snug text-[var(--dim)]">
                  {article.standfirst}
                </span>
              )}
            </span>
          </button>
        </div>

        {expanded && (
          <div id={regionId} className="expand-fade mt-1.5 space-y-2">
            <p className="text-[13px] leading-relaxed font-medium">{article.standfirst}</p>
            {paragraphs.map((p, i) => (
              <p key={i} className="text-[13px] leading-relaxed text-[var(--text)]">
                {p}
              </p>
            ))}
            <button
              type="button"
              aria-label={`Open the full story page: ${article.headline}`}
              onClick={() => onOpen(article.slug)}
              className="text-[12px] font-bold text-[var(--accent)] underline underline-offset-4"
            >
              Open the full story →
            </button>
          </div>
        )}

        <div className="mt-1.5 flex flex-wrap items-center gap-3">
          <button
            type="button"
            aria-label={expanded ? `Collapse: ${article.headline}` : `Expand to read more: ${article.headline}`}
            aria-expanded={expanded}
            aria-controls={regionId}
            onClick={() => setExpanded((v) => !v)}
            className="rounded-full border border-[var(--border)] bg-[var(--surface-alt)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--accent)]"
          >
            {expanded ? "Collapse ⌃" : "Read more ⌄"}
          </button>
          <button
            type="button"
            aria-label={`Read the full article: ${article.headline}`}
            onClick={() => onOpen(article.slug)}
            className="text-[12px] font-bold text-[var(--accent)]"
          >
            Read full article →
          </button>
        </div>
      </div>
    </article>
  );
}

/* Sticky Back bar — pinned at the top of every detail view, just
   under the header pill. Back restores exactly where the reader
   was (same sport, scroll position and expanded tiles) via the
   App's snapshot stack; it never resets to the top of Home. */
function StickyBackBar({
  label,
  onBack,
  stickyTop,
}: {
  label: string;
  onBack: () => void;
  stickyTop?: number;
}) {
  return (
    <div className="sticky z-20 -mx-4 bg-[var(--bg)] px-4 pt-3 pb-2" style={{ top: stickyTop ?? 0 }}>
      <button
        type="button"
        aria-label={label}
        onClick={onBack}
        className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-bold text-[var(--accent)]"
      >
        ← {label}
      </button>
    </div>
  );
}

function ArticleView({
  article,
  related,
  onBack,
  onOpen,
  onSport,
  stickyTop,
}: {
  article: Article;
  related: Article[];
  onBack: () => void;
  onOpen: (slug: string) => void;
  onSport: (slug: string) => void;
  stickyTop?: number;
}) {
  const paragraphs = article.body.split("\n\n").filter(Boolean);
  /* Spoiler rule — a story's scoreline stays hidden until the
     reader taps Reveal scores. */
  const [scoresRevealed, setScoresRevealed] = useState(false);
  return (
    <article>
      <StickyBackBar label={`Back to ${article.sport} News`} onBack={onBack} stickyTop={stickyTop} />

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <span className="rounded bg-[var(--accent)] px-2 py-0.5 text-[11px] font-black tracking-widest text-[var(--accent-ink)]">
          {article.kicker}
        </span>
        <button
          type="button"
          aria-label={`See all ${article.sport} articles`}
          onClick={() => onSport(article.sportSlug)}
          className="rounded"
        >
          <SportTag theme={sportTheme(article)} />
        </button>
        <span className="text-[12px] text-[var(--dim)]">{article.publishedLabel}</span>
        {article.formatLabel && (
          <span className="rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-[11px] font-bold text-[var(--dim)]">
            {article.formatLabel}
          </span>
        )}
      </div>

      <h1 className="mt-3 text-4xl leading-[1.1] font-black tracking-wide uppercase">{article.headline}</h1>
      <p className="mt-3 text-lg leading-relaxed text-[var(--dim)]">{article.standfirst}</p>

      {article.scoreLine && (
        <div className="mt-5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
          <p className="text-[11px] font-black tracking-[0.18em] text-[var(--dim)]">SCORELINE</p>
          {scoresRevealed ? (
            <>
              <p className="mt-0.5 text-lg font-black">{article.scoreLine}</p>
              <button
                type="button"
                aria-label="Hide the scores for this story"
                onClick={() => setScoresRevealed(false)}
                className="mt-2 rounded-full border border-[var(--border)] bg-[var(--surface-alt)] px-3.5 py-1.5 text-[12px] font-bold text-[var(--accent)]"
              >
                Hide scores
              </button>
            </>
          ) : (
            <button
              type="button"
              aria-label="Reveal the scores for this story"
              onClick={() => setScoresRevealed(true)}
              className="mt-2 rounded-full bg-[var(--accent)] px-4 py-2 text-[13px] font-bold text-[var(--accent-ink)]"
            >
              Reveal scores
            </button>
          )}
        </div>
      )}

      <div className="mt-6 space-y-5">
        {paragraphs.map((p, i) => (
          <p key={i} className="text-[17px] leading-[1.75]">
            {p}
          </p>
        ))}
      </div>

      {article.sourceNote && (
        <p className="mt-8 border-t border-[var(--border)] pt-4 text-xs leading-relaxed text-[var(--dim)]">
          Checked: {article.sourceNote}
        </p>
      )}

      {related.length > 0 && (
        <section aria-label={`More ${article.sport}`} className="mt-8">
          <h2 className="text-sm font-black tracking-[0.16em] uppercase">More {article.sport}</h2>
          <div className="mt-3 flex flex-col gap-3">
            {related.map((r) => (
              <StoryRow key={r.id} article={r} onOpen={onOpen} />
            ))}
          </div>
        </section>
      )}
    </article>
  );
}

/* ------------------------------------------------------------------ */
/* Podcast player controls — the shared player's surface, passed to   */
/* the Podcasts view and its show cards.                              */
/* ------------------------------------------------------------------ */

type PlayerControls = {
  currentTrack: Track | null;
  isPlaying: boolean;
  muted: boolean;
  elapsed: number;
  duration: number;
  onPlayEpisode: (track: Track, queue: Track[]) => void;
  onTogglePlay: () => void;
  onToggleMute: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (secs: number) => void;
};

function PlayIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="currentColor" className="h-5 w-5">
      <path d="M8 5.5v13l11-6.5z" />
    </svg>
  );
}

function PauseIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="currentColor" className="h-5 w-5">
      <rect x="6" y="5" width="4" height="14" rx="1" />
      <rect x="14" y="5" width="4" height="14" rx="1" />
    </svg>
  );
}

function VolumeOnIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
      <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4z" fill="currentColor" stroke="none" />
      <path d="M15.5 9.2a4 4 0 0 1 0 5.6M18.2 6.8a7.8 7.8 0 0 1 0 10.4" strokeLinecap="round" />
    </svg>
  );
}

function VolumeOffIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
      <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4z" fill="currentColor" stroke="none" />
      <path d="m16 9.5 5 5m0-5-5 5" strokeLinecap="round" />
    </svg>
  );
}

function SportsIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
      <path d="M7 4h10v5a5 5 0 0 1-10 0z" strokeLinejoin="round" />
      <path d="M7 5.5H4a3 3 0 0 0 3 4M17 5.5h3a3 3 0 0 1-3 4M12 14v3M8.5 20.5h7M12 17l-1.8 3.5h3.6z" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ScheduleIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
      <path d="M3.5 9.8h17M8 3v4M16 3v4" strokeLinecap="round" />
      <path d="M7.5 13.5h3M13.5 13.5h3M7.5 17h3" strokeLinecap="round" />
    </svg>
  );
}

function NewsIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
      <path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H18v13.5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" strokeLinejoin="round" />
      <path d="M18 8.5h1.2A1.3 1.3 0 0 1 20.5 9.8v7.7a2 2 0 0 1-2 2" strokeLinecap="round" />
      <path d="M7.5 8h7M7.5 11.5h7M7.5 15h4.5" strokeLinecap="round" />
    </svg>
  );
}

function StandingsIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
      <path d="M4 20.5h16" strokeLinecap="round" />
      <path d="M6.5 20.5v-6M12 20.5V5M17.5 20.5v-9" strokeLinecap="round" />
    </svg>
  );
}
function ListenIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
      <path d="M4 15v-2a8 8 0 0 1 16 0v2" strokeLinecap="round" />
      <rect x="3" y="14" width="4" height="6.5" rx="1.8" />
      <rect x="17" y="14" width="4" height="6.5" rx="1.8" />
    </svg>
  );
}

function StopIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="currentColor" className="h-5 w-5">
      <rect x="6" y="6" width="12" height="12" rx="1.5" />
    </svg>
  );
}

/* Tiny equalizer bars — the header Radio icon's playing state.
   Three gold bars bouncing while the radio is on air; static under
   prefers-reduced-motion (see .radio-eq in theme.css). */
function RadioEqBars() {
  return (
    <span aria-hidden className="radio-eq">
      <span />
      <span />
      <span />
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Archives view — every story that has faded out of Top News, kept   */
/* for good. Organised by sport first (each sport's section ordered   */
/* by its newest story), then by date within the sport, newest first  */
/* under each date heading. Reached from the hamburger menu.          */
/* ------------------------------------------------------------------ */

function ArchivesView({
  articles,
  loading,
  error,
  onRetry,
  onOpen,
  onBack,
  backLabel,
  stickyTop,
}: {
  articles: Article[];
  loading: boolean;
  error?: boolean;
  onRetry?: () => void;
  onOpen: (slug: string) => void;
  onBack?: () => void;
  backLabel?: string;
  stickyTop?: number;
}) {
  const groups = useMemo(() => {
    const bySport = new Map<string, Article[]>();
    for (const a of articles) {
      const list = bySport.get(a.sport) ?? [];
      list.push(a);
      bySport.set(a.sport, list);
    }
    const dateKeyFmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Australia/Melbourne",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    const dateLabelFmt = new Intl.DateTimeFormat("en-AU", {
      timeZone: "Australia/Melbourne",
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    });
    return [...bySport.entries()].map(([sport, list]) => {
      const byDate: Array<{ key: string; label: string; items: Article[] }> = [];
      for (const a of list) {
        const d = new Date(a.publishedAt);
        const key = dateKeyFmt.format(d);
        const existing = byDate.find((g) => g.key === key);
        if (existing) existing.items.push(a);
        else byDate.push({ key, label: dateLabelFmt.format(d), items: [a] });
      }
      return { sport, theme: list[0] ? sportTheme(list[0]) : DEFAULT_SPORT_THEME, byDate, count: list.length };
    });
  }, [articles]);

  return (
    <div>
      {onBack && <StickyBackBar label={backLabel ?? "Back to News"} onBack={onBack} stickyTop={stickyTop} />}
      <h1 className="pt-1 text-2xl font-black tracking-wide uppercase">
        Archives
      </h1>
      {loading && articles.length === 0 ? (
        <p className="py-16 text-center text-[var(--dim)]">Loading the archives…</p>
      ) : error && articles.length === 0 ? (
        <div className="py-16 text-center">
          <p className="font-semibold">The archives didn't load.</p>
          <button
            type="button"
            aria-label="Retry loading the archives"
            onClick={onRetry}
            className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 font-semibold text-[var(--accent-ink)]"
          >
            Try again
          </button>
        </div>
      ) : articles.length === 0 ? (
        <div className="mt-6 rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)] px-5 py-10 text-center">
          <p className="text-lg font-black tracking-wide uppercase">
            Nothing in the archives yet
          </p>
        </div>
      ) : (
        groups.map((group) => (
          <section key={group.sport} aria-label={`${group.sport} archive`} className="mt-6">
            <h2 className="flex items-center gap-2">
              <SportTag theme={group.theme} />
              <span className="text-xs font-semibold text-[var(--dim)]">
                {group.count} {group.count === 1 ? "story" : "stories"}
              </span>
            </h2>
            {group.byDate.map((dateGroup) => (
              <div key={dateGroup.key} className="mt-3">
                <h3 className="text-[11px] font-black tracking-[0.16em] text-[var(--dim)] uppercase">
                  {dateGroup.label}
                </h3>
                <div className="mt-2 flex flex-col gap-3">
                  {dateGroup.items.map((a) => (
                    <StoryRow key={a.id} article={a} onOpen={onOpen} />
                  ))}
                </div>
              </div>
            ))}
          </section>
        ))
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Support the App — voluntary PayID support only, reached from        */
/* Settings in the menu and never pushed anywhere else. No payment     */
/* processor, no in-app payment flow, and no personal or bank          */
/* account details anywhere: the ONLY payment detail in the app is     */
/* the PayID below — no BSB, no account number. ChipKickMedia is       */
/* run by Heat Street Productions.                                     */
/* ------------------------------------------------------------------ */

const SUPPORT_PAYID = "info@heatstreet.com.au";

function SupportView({ onSupport }: { onSupport: () => void }) {
  return (
    <div className="pt-4">
      <h1 className="text-2xl font-black tracking-wide uppercase">
        Support the App
      </h1>
      <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-[var(--dim)]">
        ChipKickMedia is free to use and is run by Heat Street Productions. If it's worth something to you, you
        can chip in towards keeping it running — entirely up to you, and only ever through your own bank app.
      </p>

      <div className="mt-5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-4">
        <p className="text-[11px] font-black tracking-[0.18em] text-[var(--dim)] uppercase">PayID</p>
        <p className="mt-3 text-[15px] font-bold break-all">{SUPPORT_PAYID}</p>
        <p className="mt-3 text-[13px] leading-relaxed text-[var(--dim)]">
          Support is voluntary, via PayID only — no fees, no subscription, no payment processor, and
          ChipKickMedia never sees your bank or card details. Support does not buy extra features, does not
          remove ads, and does not affect news or scores.
        </p>
        <button
          type="button"
          aria-label="Open Support — copy the PayID or request an invoice"
          onClick={onSupport}
          className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 font-bold text-[var(--accent-ink)]"
        >
          Support / Request an invoice
        </button>
      </div>
      <p className="mt-4 text-[13px] text-[var(--dim)]">
        Questions about support: info@heatstreet.com.au
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* About the App & Disclosures — the quiet end of the menu, under     */
/* Settings alongside Support the App.                                */
/* ------------------------------------------------------------------ */

function AboutView() {
  return (
    <div className="pt-4">
      <h1 className="text-2xl font-black tracking-wide uppercase">
        About the App
      </h1>
      <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-[var(--dim)]">
        ChipKickMedia is the app. ChipKickMedia is owned and run by Heat Street Productions, and Heat Street
        Productions is the parent company for ChipKickMedia. Contact for all enquiries, including content
        removal, sponsorship, and support: info@heatstreet.com.au
      </p>
      <div className="mt-5 max-w-xl space-y-5 text-[15px] leading-relaxed text-[var(--dim)]">
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">About ChipKickMedia</h2>
          <p className="mt-1.5">ChipKickMedia is a free Australian sports app. News is the front page — headlines with links to the publishers who wrote them, for the leagues you pick on the Sports tab. Schedule shows your picked teams' next games, Standings shows the ladders for your leagues, and the full fixtures live in the menu. Listen — from the headphones button in the header — shows independent podcasts, played from the creators' own feeds. Radio plays ABC Sport — the ABC's own live stream, direct from the broadcaster to your phone.</p>
        </section>
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">Owner</h2>
          <p className="mt-1.5">Heat Street Productions owns ChipKickMedia. ChipKickMedia is owned and run by Heat Street Productions, its parent company.</p>
        </section>
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">Contact</h2>
          <p className="mt-1.5">For all enquiries — including sponsorship, content removal, corrections and support — contact info@heatstreet.com.au. Business contact only.</p>
        </section>
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">News Disclosure</h2>
          <p className="mt-1.5">News headlines and snippets are owned by their publishers. ChipKickMedia does not own news content. A news card shows the headline, a one-to-two-line snippet, the source name and a link only — no full articles and no copied photos. Tap a card to read the full article on the publisher's site. If you own content here and want it removed, contact info@heatstreet.com.au.</p>
        </section>
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">Radio Disclosure</h2>
          <p className="mt-1.5">Radio stations are owned by their broadcasters. The only station in ChipKickMedia is ABC Sport, owned by the ABC. ChipKickMedia does not own radio content, does not host audio, does not record, and does not strip station ads. The stream plays direct from the broadcaster to your phone. If you own a station here and want it removed, contact info@heatstreet.com.au.</p>
        </section>
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">Scores / Fixtures Disclosure</h2>
          <p className="mt-1.5">Scores, fixtures and standings are facts. They are shown with a credit to the source and a link to the source. ChipKickMedia does not claim to own league data.</p>
        </section>
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">Sponsor Disclosure</h2>
          <p className="mt-1.5">Sponsored cards are paid for by the sponsor and are labelled "Sponsored". Sponsors do not control news, scores, or radio. A sponsor does not mean endorsement of the sponsor's products.</p>
        </section>
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">Affiliate Disclosure</h2>
          <p className="mt-1.5">Some ticket and streaming links are affiliate links, labelled "Affiliate link". If you buy via that link, Heat Street Productions may earn a commission at no extra cost to you. Affiliate links go to the official seller's site.</p>
        </section>
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">Support Disclosure</h2>
          <p className="mt-1.5">Support is voluntary, via PayID only, to info@heatstreet.com.au. Support does not buy extra features, does not remove ads, and does not affect news or scores. There is no Stripe, no PayPal and no other payment company. The app shows the PayID only — no BSB or account number anywhere. Request Invoice only sends an email to Heat Street Productions; it does not take payment. Payment is via your bank app to PayID info@heatstreet.com.au. No payment details are stored in the app.</p>
        </section>
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">Privacy</h2>
          <p className="mt-1.5">ChipKickMedia does not sell your data. Your team picks save on your device only, to show your next games. No personal name is required to use the app, and no payment details are stored in the app.</p>
        </section>
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">Takedown</h2>
          <p className="mt-1.5">If you own content in this app and want it removed, contact info@heatstreet.com.au and we will remove it.</p>
        </section>
      </div>
    </div>
  );
}

function DisclosuresView() {
  return (
    <div className="pt-4">
      <h1 className="text-2xl font-black tracking-wide uppercase">
        Disclosures
      </h1>
      <div className="mt-3 max-w-xl space-y-5 text-[15px] leading-relaxed text-[var(--dim)]">
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">Podcasts</h2>
          <p className="mt-1.5">ChipKickMedia is not affiliated with any podcast in the Podcasts section. Every episode streams from the show's own feed, and all credit, listens and subscriptions go directly to the creators themselves. Podcast audio is never copied or re-hosted.</p>
        </section>
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">News</h2>
          <p className="mt-1.5">News headlines and snippets belong to their publishers and are shown with the source name and a link to the original article. ChipKickMedia does not own news content and does not present it as its own reporting.</p>
        </section>
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">Radio</h2>
          <p className="mt-1.5">The only radio station in the app is ABC Sport, owned by the ABC. It streams direct from the broadcaster to your device — ChipKickMedia does not host, record or rebroadcast it, and does not strip its ads.</p>
        </section>
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">Scores, fixtures and standings</h2>
          <p className="mt-1.5">Scores, fixtures and standings are facts, shown with a credit and a link to the source. ChipKickMedia does not claim to own league data.</p>
        </section>
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">Sponsors and affiliates</h2>
          <p className="mt-1.5">Sponsored cards are paid for by the sponsor and are labelled "Sponsored"; sponsors do not control news, scores or radio, and a sponsor is not an endorsement. Some ticket and streaming links are affiliate links, labelled "Affiliate link" — if you buy through one, Heat Street Productions may earn a commission at no extra cost to you.</p>
        </section>
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">Support</h2>
          <p className="mt-1.5">Support is voluntary, via PayID only, to info@heatstreet.com.au, paid through your own banking app. ChipKickMedia uses no payment processor and never handles your card or bank details. The full disclosures are on the About the App page.</p>
        </section>
      </div>
    </div>
  );
}

const CONTACT_EMAIL = "info@heatstreet.com.au";

function PrivacyView() {
  return (
    <div className="pt-4">
      <h1 className="text-2xl font-black tracking-wide uppercase">
        Privacy Policy
      </h1>
      <p className="mt-1 text-[13px] text-[var(--dim)]">Last updated 7 December 2026</p>
      <div className="mt-3 max-w-xl space-y-5 text-[15px] leading-relaxed text-[var(--dim)]">
        <p>
          This is the short version, in plain English: ChipKickMedia does not have accounts, does not ask you to sign
          up, and does not collect your name, email or personal details to use the app.
        </p>
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">No account, no sign-up</h2>
          <p className="mt-1.5">
            You can read the news and play podcasts without creating an account or handing
            over any personal information. There is nothing to log in to.
          </p>
        </section>
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">
            What stays on your device
          </h2>
          <p className="mt-1.5">
            A few things are saved on this device only, so the app works the way you left it:
          </p>
          <ul className="mt-2 list-disc space-y-1.5 pl-5">
            <li>Your Sports picks — the leagues you have switched on.</li>
            <li>Whether My Teams Only is switched on in News.</li>
            <li>The tab you were last on.</li>
            <li>Your Schedule team picks — as many teams per league as you like, saved only when you tap Save.</li>
            <li>The order you have put your My Teams leagues in.</li>
            <li>Which ladders you have hidden in Standings.</li>
            <li>Whether the podcast player is muted.</li>
            <li>Which podcast episode you were listening to, and where you got up to.</li>
            <li>Which podcast episodes you have already seen, so the app can show you when a new one lands.</li>
          </ul>
          <p className="mt-2">
            This information is stored in your browser on this device. It is not sent to us and we cannot see it. If
            you clear your browser storage, it is gone.
          </p>
        </section>
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">Podcast plays</h2>
          <p className="mt-1.5">
            Podcasts play straight from each creator&apos;s own feed and hosting. When you press play, your device
            requests the audio from the creator&apos;s provider — just like any podcast app. That provider may see
            standard technical information needed to deliver audio, such as your IP address and device type, under
            their own privacy policy. ChipKickMedia does not receive a record of what you listened to, and plays
            count for the creators, not for us.
          </p>
        </section>
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">Reading the news</h2>
          <p className="mt-1.5">
            When you open the app, your device asks our server for the articles and podcast lists. Like any website,
            that request includes basic technical information needed to send the page back. We do not use it to build
            a profile of you, and we do not sell or share personal information — we do not collect it in the first
            place.
          </p>
          <p className="mt-1.5">We do not use advertising trackers in the app.</p>
        </section>
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">
            Support invoice requests
          </h2>
          <p className="mt-1.5">
            If you ask for a support invoice from the Support sheet, your email address is sent to Heat Street
            Productions so an invoice can be emailed back to you. It is not stored in the app, not added to any
            list, and never used for marketing — only a scrambled (hashed) copy is kept briefly, purely to stop
            duplicate requests within the hour.
          </p>
        </section>
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">If you contact us</h2>
          <p className="mt-1.5">
            If you email us, we will see your email address and whatever you include in your message. We will only
            use it to reply and to deal with what you contacted us about.
          </p>
        </section>
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">Changes</h2>
          <p className="mt-1.5">
            If how the app handles information changes, we will update this page and change the date at the top.
          </p>
        </section>
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">Contact</h2>
          <p className="mt-1.5">
            Questions about privacy, or anything in this policy:{" "}
            <a href={`mailto:${CONTACT_EMAIL}`} className="font-semibold text-[var(--accent)] underline">
              {CONTACT_EMAIL}
            </a>
          </p>
        </section>
      </div>
    </div>
  );
}

function TermsView() {
  return (
    <div className="pt-4">
      <h1 className="text-2xl font-black tracking-wide uppercase">
        Terms
      </h1>
      <p className="mt-1 text-[13px] text-[var(--dim)]">Last updated 7 December 2026</p>
      <div className="mt-3 max-w-xl space-y-5 text-[15px] leading-relaxed text-[var(--dim)]">
        <p>
          By using ChipKickMedia you agree to these terms. They are written to be read — short, plain and honest.
          If you do not agree, please do not use the app.
        </p>
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">What this is</h2>
          <p className="mt-1.5">
            ChipKickMedia is an independent Australian sports app covering AFL and AFLW, with BBL
            and BBLW summer coverage and world football alongside, plus a Podcasts section featuring free shows from
            independent creators. It is free to use and needs no account.
            ChipKickMedia is owned and run by Heat Street Productions.
          </p>
        </section>
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">News and scores</h2>
          <p className="mt-1.5">
            ChipKickMedia does not publish its own news articles. The News tab shows headlines and short
            snippets from the publishers named on each card, with a link to the full article on the
            publisher's own site — the publishers own that content. Scores, fixtures and standings are
            facts, shown with a credit and a link to the source.
          </p>
          <p className="mt-1.5">
            Sport moves fast and mistakes can still happen. If you spot an error, please tell us — see
            Corrections and removals below — and we will fix it.
          </p>
        </section>
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">
            Podcasts
          </h2>
          <p className="mt-1.5">
            Podcasts in the app belong to their creators. ChipKickMedia is not affiliated with them, does not own
            their shows, and does not re-host their audio — episodes stream from each show&apos;s own feed, and all
            credit, listens and subscriptions go to the creators. If you like a show, subscribe to them directly.
          </p>
        </section>
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">
            Corrections and removals
          </h2>
          <p className="mt-1.5">
            If something in the app is wrong, or you want something changed or removed — this applies to podcast
            creators, clubs, players, and anyone else — contact us and we will deal with it.
          </p>
          <ol className="mt-2 list-decimal space-y-1.5 pl-5">
            <li>
              Email{" "}
              <a href={`mailto:${CONTACT_EMAIL}`} className="font-semibold text-[var(--accent)] underline">
                {CONTACT_EMAIL}
              </a>{" "}
              with the subject line &ldquo;Correction&rdquo; or &ldquo;Removal request&rdquo;.
            </li>
            <li>Tell us what it is — the article headline, or the podcast show and episode.</li>
            <li>Tell us what is wrong, or what you want changed or removed, and why.</li>
          </ol>
          <p className="mt-2">
            Podcast creators: if you would prefer your show or an episode not be featured in
            ChipKickMedia, email us and we will remove it — no argument, no need to give a
            reason. The same goes for a club or anyone else who wants their content corrected or taken down. We aim
            to action clear requests promptly and to reply to every request.
          </p>
          <p className="mt-1.5">
            If you believe content in the app uses your material without permission, use the same email and tell us
            what the material is and that it is yours. We will review it and remove it if the claim checks out.
          </p>
        </section>
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">Using the app</h2>
          <p className="mt-1.5">
            Use the app for your own personal use. Please do not try to break, overload or misuse it, scrape it in
            bulk, or use it to break the law. The app is provided as-is — we work hard to keep it accurate and
            running, but we cannot promise it will never have an error or an outage.
          </p>
        </section>
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">Support donations</h2>
          <p className="mt-1.5">
            Support is voluntary, via PayID only, to info@heatstreet.com.au, paid from your own banking app,
            for no goods or services in return. It buys no extra features, and ChipKickMedia uses no payment
            processor — no Stripe, no PayPal, no other payment company. If you ask for an invoice, we email
            one to you; paying it happens in your bank app, never in this app.
          </p>
        </section>
        <section>
          <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">Changes and contact</h2>
          <p className="mt-1.5">
            We may update these terms as the app grows. The current version will always be on this page with its
            date at the top. These terms are governed by Australian law.
          </p>
          <p className="mt-1.5">
            For anything about these terms:{" "}
            <a href={`mailto:${CONTACT_EMAIL}`} className="font-semibold text-[var(--accent)] underline">
              {CONTACT_EMAIL}
            </a>
          </p>
        </section>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
type Ladder = ApiResponse<typeof api, "getStandings">["ladders"][number];

/* One league's full ladder table (Pos, Team, P, W, L, Pts, then
   % for AFL / AFLW, NRR for BBL / BBLW, GD for football and ice
   hockey, PD for rugby; basketball and baseball hide Pts and end
   on Win %). Shared by the Standings detail view and the Teams
   tab's Standings pill, so both render the identical table. */
function LadderTable({ ladder }: { ladder: Ladder }) {
  const isBbl = ladder.key === "bbl" || ladder.key === "bblw";
  const isFootball = FOOTBALL_LEAGUES.some((l) => l.key === ladder.key);
  /* Basketball ladders have no points column — they rank on win
     percentage, so Pts is hidden and the last column is Win %.
     Baseball (MLB) ranks the same way. Rugby's last column is
     points difference (PD); ice hockey's is goal difference. */
  const isBasketball = ladder.key === "nbl" || ladder.key === "nba" || ladder.key === "mlb";
  const isRugby = ladder.key === "srp";
  const isHockey = ladder.key === "nhl";
  const showDraws = ladder.rows.some((r) => r.draws > 0);
  return (
    <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr className="border-b border-[var(--border)] text-left text-[10px] tracking-[0.14em] text-[var(--dim)] uppercase">
            <th scope="col" className="px-2.5 py-2.5 font-black">Pos</th>
            <th scope="col" className="px-1 py-2.5 font-black">Team</th>
            <th scope="col" className="px-1 py-2.5 text-right font-black">P</th>
            <th scope="col" className="px-1 py-2.5 text-right font-black">W</th>
            <th scope="col" className="px-1 py-2.5 text-right font-black">L</th>
            {showDraws && (
              <th scope="col" className="px-1 py-2.5 text-right font-black">{isBbl ? "NR" : "D"}</th>
            )}
            {!isBasketball && (
              <th scope="col" className="px-1 py-2.5 text-right font-black">Pts</th>
            )}
            <th scope="col" className="px-2.5 py-2.5 text-right font-black">{isBbl ? "NRR" : isFootball || isHockey ? "GD" : isRugby ? "PD" : isBasketball ? "Win %" : "%"}</th>
          </tr>
        </thead>
        <tbody>
          {ladder.rows.flatMap((r, i) => {
            /* Grouped competitions (the Champions League) carry a
               group per row — a header row opens each group.
               League ladders have no group and render exactly as
               before. */
            const prevGroup = i > 0 ? ladder.rows[i - 1]?.group : null;
            const nodes = [];
            if (r.group && r.group !== prevGroup) {
              nodes.push(
                <tr key={`group-${r.group}`} className="border-b border-[var(--border)] bg-[var(--surface-alt)]">
                  <td colSpan={(showDraws ? 8 : 7) - (isBasketball ? 1 : 0)} className="px-2.5 py-1.5 text-[11px] font-black tracking-[0.14em] text-[var(--accent)] uppercase">
                    {r.group}
                  </td>
                </tr>,
              );
            }
            nodes.push(
              <tr key={`${r.group ?? ""}-${r.pos}-${r.team}`} className="border-b border-[var(--border)] last:border-b-0">
                <td className="px-2.5 py-2 font-black text-[var(--accent)] tabular-nums">{r.pos}</td>
                <td className="px-1 py-2 font-bold">{r.team}</td>
                <td className="px-1 py-2 text-right tabular-nums">{r.played}</td>
                <td className="px-1 py-2 text-right tabular-nums">{r.wins}</td>
                <td className="px-1 py-2 text-right tabular-nums">{r.losses}</td>
                {showDraws && <td className="px-1 py-2 text-right tabular-nums">{r.draws}</td>}
                {!isBasketball && (
                  <td className="px-1 py-2 text-right font-black tabular-nums">{r.points}</td>
                )}
                <td className="px-2.5 py-2 text-right tabular-nums">
                  {isBbl
                    ? r.nrr !== null
                      ? r.nrr.toFixed(3)
                      : "—"
                    : isFootball || isRugby || isHockey
                      ? r.gd !== null
                        ? r.gd > 0
                          ? `+${r.gd}`
                          : `${r.gd}`
                        : "—"
                      : isBasketball
                        ? r.winPct !== null
                          ? `${(r.winPct * 100).toFixed(1)}%`
                          : "—"
                        : r.pct !== null
                          ? r.pct.toFixed(1)
                          : "—"}
                </td>
              </tr>,
            );
            return nodes;
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Standings tab — its own footer tab (Sports | News | Schedule |  */
/* Standings), no longer a hamburger entry. Like the Schedule tab, */
/* every league is a collapsed pill by default: tap a league to    */
/* open its ladder, tap again to fold it closed, so nobody scrolls */
/* through miles of ladders. Which leagues appear is the reader's  */
/* Sports selection — the same league toggles that drive News and  */
/* Schedule — so a league switched off in Sports shows no ladder   */
/* here, and an empty selection shows the pick-your-leagues        */
/* prompt instead. The expanded set lives only in this component's */
/* state, which unmounts when the tab is left — the reset rule:    */
/* Standings always reopens with every league collapsed. Data      */
/* comes from the server's standings cache, so a ladder is never   */
/* blank: worst case it shows the last cached version with its age.*/
/* ------------------------------------------------------------------ */

function StandingsView({
  ladders,
  loading,
  error,
  onRetry,
  selectedKeys,
  onGoSports,
}: {
  ladders: Ladder[];
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  /* The reader's Sports selection (league keys) — the ladders
     shown here are exactly these leagues. */
  selectedKeys: string[];
  onGoSports: () => void;
}) {
  const [expandedKeys, setExpandedKeys] = useState<ReadonlySet<string>>(new Set());
  const toggleLeague = (key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  /* Ladder search — filters which league pills are shown (by
     league or group name). Searching never changes the Sports
     selection or the hidden set by itself. */
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  /* Hidden ladders — a persisted preference (see
     loadStandingsHidden). The Hidden SECTION's open state is
     not persisted: it starts closed every visit (reset rule). */
  const [hiddenKeys, setHiddenKeys] = useState<string[]>(loadStandingsHidden);
  const [hiddenOpen, setHiddenOpen] = useState(false);
  /* The reader's preferred ladder order (league keys, most
     enjoyed first), set with each pill's up / down buttons and
     persisted on-device — the same pattern as the My Teams
     league boxes in Schedule. */
  const [standingsOrder, setStandingsOrder] = useState<string[]>(loadStandingsOrder);
  const setHidden = (key: string, hidden: boolean) => {
    setHiddenKeys((prev) => {
      const next = hidden ? [...prev, key] : prev.filter((k) => k !== key);
      persistStandingsHidden(next);
      return next;
    });
    /* A ladder that changes lists folds shut — it reopens only
       where the reader taps it open in its new home. */
    setExpandedKeys((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  };
  const matches = (league: LeagueDef, groupLabel: string) =>
    !q || league.label.toLowerCase().includes(q) || groupLabel.toLowerCase().includes(q);
  /* One league's collapsed pill — used by the main list and by
     the Hidden section alike; `hidden` swaps the Hide control
     for Unhide. */
  const renderPill = (
    league: LeagueDef,
    hidden: boolean,
    reorder?: { index: number; count: number },
  ) => {
    const ladder = ladders.find((x) => x.key === league.key);
    const expanded = expandedKeys.has(league.key);
    return (
      <div
        key={league.key}
        className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]"
      >
        {/* Contained header box at the top of the card — the
            league name, its last-updated line and the controls
            row all sit inside this tinted, separated header
            compartment, with the ladder table in its own box
            below it. The Schedule My Teams boxes and the team
            picker boxes use this exact same header-box
            treatment (Rik, 2026-12-08). */}
        <div
          className={`bg-[var(--surface-alt)] px-4 py-3.5 ${
            expanded ? "border-b border-[var(--border)]" : ""
          }`}
        >
          {/* League name gets its own full-width row and is NEVER
              truncated — a long name (English Premier League,
              European Championship, Champions League vs
              Championship) wraps to a second line so it is always
              readable in full. */}
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={
              expanded
                ? `Close the ${league.label} ladder`
                : `Open the ${league.label} ladder`
            }
            onClick={() => toggleLeague(league.key)}
            className="w-full text-left"
          >
            <span className="block text-[16px] leading-snug font-black tracking-wide break-words text-[var(--accent)] uppercase">
              {league.label}
            </span>
            <span className="mt-0.5 block text-[12px] text-[var(--dim)]">
              {ladder ? updatedAgoLabel(ladder.updatedAt) : "Not fetched yet"}
            </span>
          </button>
          {/* Controls on their own row so nothing squeezes or
              overlaps: Show / Close is the ONLY collapse control
              (never called "Hide"), Hide / Unhide is the only
              control that tucks the ladder away, and the reorder
              arrows sit between them — every label is
              whitespace-nowrap and shrink-0 so it is always fully
              visible. The whole row is ONE tidy control bar
              (Rik, 2026-12-08): every control is exactly the
              same height (h-9 / 36px — also the global button
              min-height, so the up / down buttons stay true
              circles instead of stretching into tall ovals),
              aligned on one centre line with even 8px spacing. */}
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              aria-expanded={expanded}
              aria-label={
                expanded
                  ? `Close the ${league.label} ladder`
                  : `Show the ${league.label} ladder`
              }
              onClick={() => toggleLeague(league.key)}
              className="inline-flex h-9 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 text-[12px] font-bold whitespace-nowrap text-[var(--text)]"
            >
              {expanded ? "Close ⌃" : "Show ⌄"}
            </button>
            <div className="ml-auto flex shrink-0 items-center gap-2">
              {reorder && (
                <>
                  <button
                    type="button"
                    aria-label={`Move ${league.label} up in Standings`}
                    disabled={reorder.index === 0}
                    onClick={() => moveLeague(league.key, -1)}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#d9b877] text-[14px] font-black text-[#0e0e0e] disabled:opacity-35"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${league.label} down in Standings`}
                    disabled={reorder.index === reorder.count - 1}
                    onClick={() => moveLeague(league.key, 1)}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#d9b877] text-[14px] font-black text-[#0e0e0e] disabled:opacity-35"
                  >
                    ↓
                  </button>
                </>
              )}
              <button
                type="button"
                aria-label={
                  hidden
                    ? `Unhide the ${league.label} ladder`
                    : `Hide the ${league.label} ladder`
                }
                onClick={() => setHidden(league.key, !hidden)}
                className="inline-flex h-9 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 text-[12px] font-bold whitespace-nowrap text-[var(--dim)]"
              >
                {hidden ? "Unhide" : "Hide"}
              </button>
            </div>
          </div>
        </div>
        {expanded && (
          <div className="expand-fade px-3 py-3">
            {!ladder || ladder.rows.length === 0 ? (
              <p className="py-2 text-sm leading-relaxed text-[var(--dim)]">
                {!ladder || ladder.updatedAt === null
                  ? "Ladder not fetched yet — waiting for the first scan. Ladders update daily at 6am Adelaide."
                  : OUT_OF_SEASON_KEYS.has(league.key)
                    ? "No ladder right now — this competition is out of season."
                    : "This ladder hasn't loaded yet."}
              </p>
            ) : (
              <>
                <LadderTable ladder={ladder} />
                <p className="mt-2.5 flex flex-wrap items-center gap-x-3 text-[12px] text-[var(--dim)]">
                  <span>{updatedAgoLabel(ladder.updatedAt)}</span>
                  <a
                    href={ladder.officialUrl}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`View the official ladder for ${ladder.label} (opens in a new tab)`}
                    className="font-bold text-[var(--accent)] underline underline-offset-4"
                  >
                    Official ladder ↗
                  </a>
                </p>
              </>
            )}
          </div>
        )}
      </div>
    );
  };
  /* The main list: selected and not hidden, in the reader's
     preferred order — leagues named in the saved order come
     first, in that order (most-enjoyed first); any league not
     named yet (picked in Sports after the order was last set)
     follows in the DEFAULT order, which is plain alphabetical
     by league name across every sport (Rik, 2026-12-08:
     "Ladders need to be in alphabetical order to start too") —
     so a fresh, never-reordered list starts A–Z (A-League Men,
     A-League Women, AFL, AFLW, BBL, …), not grouped by sport.
     Alphabetical is only the starting order: once the reader
     shuffles with the arrows, their saved order overrides it.
     The search then filters that list. */
  const defaultMainLeagues = SPORT_GROUPS.flatMap((g) =>
    g.leagues
      .filter((l) => selectedKeys.includes(l.key) && !hiddenKeys.includes(l.key))
      .map((l) => ({ league: l, groupLabel: g.label })),
  ).sort((a, b) => a.league.label.localeCompare(b.league.label));
  const orderedMainLeagues = [
    ...standingsOrder
      .map((k) => defaultMainLeagues.find((x) => x.league.key === k))
      .filter((x): x is { league: LeagueDef; groupLabel: string } => !!x),
    ...defaultMainLeagues.filter((x) => !standingsOrder.includes(x.league.key)),
  ];
  const visibleLeagues = orderedMainLeagues.filter((x) => matches(x.league, x.groupLabel));
  const visibleCount = visibleLeagues.length;
  /* Move one ladder up or down. The FULL displayed order is
     what gets saved, so the arrangement the reader sees is
     exactly the arrangement that comes back on the next visit. */
  const moveLeague = (key: string, dir: -1 | 1) => {
    const keys = orderedMainLeagues.map((x) => x.league.key);
    const idx = keys.indexOf(key);
    const swap = idx + dir;
    if (idx < 0 || swap < 0 || swap >= keys.length) return;
    const next = [...keys];
    const [moved] = next.splice(idx, 1);
    if (moved === undefined) return;
    next.splice(swap, 0, moved);
    setStandingsOrder(next);
    persistStandingsOrder(next);
  };
  /* Hidden ladders list alphabetically by league name too —
     the same starting order as the main list. */
  const hiddenLeagues = SPORT_GROUPS.flatMap((g) =>
    g.leagues.filter(
      (l) => selectedKeys.includes(l.key) && hiddenKeys.includes(l.key) && matches(l, g.label),
    ),
  ).sort(byLabel);
  const allHidden =
    selectedKeys.length > 0 && selectedKeys.every((k) => hiddenKeys.includes(k));
  return (
    <div className="pt-2">
      <h1 className="text-2xl font-black tracking-wide uppercase">Standings</h1>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Ladders for the leagues you&rsquo;ve picked in Sports — tap a league to open it, tap
        again to close it. Hide tucks a ladder away at the bottom.
      </p>
      {loading && ladders.length === 0 ? (
        <p className="py-16 text-center text-[var(--dim)]">Loading the ladders…</p>
      ) : error && ladders.length === 0 ? (
        <div className="py-16 text-center">
          <p className="font-semibold">The ladders didn&rsquo;t load.</p>
          <button
            type="button"
            aria-label="Retry loading the standings"
            onClick={onRetry}
            className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 font-semibold text-[var(--accent-ink)]"
          >
            Try again
          </button>
        </div>
      ) : selectedKeys.length === 0 ? (
        <div className="mt-6 rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)] px-5 py-10 text-center">
          <p className="text-lg font-black tracking-wide uppercase">No leagues selected</p>
          <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-[var(--dim)]">
            Standings shows the ladders for the leagues you&rsquo;ve picked. Head to Sports
            and switch on the leagues you want here.
          </p>
          <button
            type="button"
            aria-label="Go to Sports to pick your leagues"
            onClick={onGoSports}
            className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 font-semibold text-[var(--accent-ink)]"
          >
            Pick leagues in Sports
          </button>
        </div>
      ) : (
        <>
          {/* Search — filters the ladder list only. */}
          <div className="relative mt-4">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3.5 h-4.5 w-4.5 -translate-y-1/2 text-[var(--dim)]"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.8-3.8" strokeLinecap="round" />
            </svg>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search ladders — try Premier, AFL…"
              aria-label="Search ladders by league"
              className="w-full rounded-full border border-[var(--border)] bg-[var(--surface)] py-2.5 pr-10 pl-10 text-sm text-[var(--text)] placeholder:text-[var(--dim)]"
            />
            {query !== "" && (
              <button
                type="button"
                aria-label="Clear ladder search"
                onClick={() => setQuery("")}
                className="absolute top-1/2 right-2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-[var(--dim)]"
              >
                ✕
              </button>
            )}
          </div>

          {q && visibleCount === 0 && hiddenLeagues.length === 0 ? (
            <div className="mt-6 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-5 text-center">
              <p className="text-sm font-bold">No ladders match &ldquo;{query.trim()}&rdquo;</p>
              <button
                type="button"
                onClick={() => setQuery("")}
                className="mt-3 rounded-full bg-[var(--accent)] px-4 py-2 text-[13px] font-bold text-[var(--accent-ink)]"
              >
                Clear search
              </button>
            </div>
          ) : visibleCount === 0 && !q ? (
            <p className="mt-6 px-1 text-sm font-semibold text-[var(--dim)]">
              All your ladders are hidden — they&rsquo;re tucked away under Hidden at the
              bottom.
            </p>
          ) : (
            <>
              {visibleCount > 1 && !q && (
                <p className="mt-3 px-1 text-[12px] font-semibold text-[var(--dim)]">
                  Your order — use the arrows on a ladder to put what you enjoy most first.
                </p>
              )}
              <div className="mt-3 flex flex-col gap-2.5">
                {visibleLeagues.map((x, i) =>
                  renderPill(
                    x.league,
                    false,
                    /* Reorder controls ride the full ordered
                       list, so they hide while a search is
                       filtering it. */
                    q ? undefined : { index: i, count: visibleCount },
                  ),
                )}
              </div>
            </>
          )}

          {/* Hidden — the ladders the reader tucked away, behind
              one collapsed section at the very bottom of the
              list. It starts closed on every visit (reset rule);
              unhide from here to bring a ladder back. */}
          {hiddenLeagues.length > 0 && (
            <section aria-label="Hidden ladders" className="mt-8">
              <button
                type="button"
                aria-expanded={hiddenOpen}
                aria-label={
                  hiddenOpen
                    ? "Close the hidden ladders section"
                    : `Open the hidden ladders section — ${hiddenLeagues.length} hidden`
                }
                onClick={() => setHiddenOpen((v) => !v)}
                className="flex w-full items-center justify-between gap-3 rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-left"
              >
                <span className="text-[13px] font-black tracking-[0.16em] text-[var(--dim)] uppercase">
                  Hidden ({hiddenLeagues.length})
                </span>
                <span className="shrink-0 text-[12px] font-bold whitespace-nowrap text-[var(--dim)]">
                  {hiddenOpen ? "Close ⌃" : "Show ⌄"}
                </span>
              </button>
              {hiddenOpen && (
                <div className="expand-fade mt-2.5 flex flex-col gap-2.5">
                  {hiddenLeagues.map((league) => renderPill(league, true))}
                </div>
              )}
            </section>
          )}
          {allHidden && hiddenLeagues.length === 0 && q && (
            <p className="mt-6 px-1 text-sm font-semibold text-[var(--dim)]">
              Your hidden ladders don&rsquo;t match that search.
            </p>
          )}
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Fixtures view — the AFL, AFLW, BBL and EPL games, reached from  */
/* hamburger menu and from the Up Next card under each sport's feed    */
/* pills. Opens on the fixtures list (AFL / AFLW / BBL / EPL,     */
/* with its last-updated time); tapping one opens that sport's full    */
/* fixtures: Upcoming first, then Results, grouped by round (AFL /     */
/* AFLW / EPL) or by date (BBL). Every game shows home v away, date    */
/* and time in Australian Eastern time, venue where the source         */
/* provides one, and the score once played. Data comes from the        */
/* server's fixtures cache — refreshed hourly — so the view is never   */
/* blank: worst case it shows the last cached games with their age.    */
/* ------------------------------------------------------------------ */

type FixtureSet = ApiResponse<typeof api, "getFixtures">["sets"][number];
type FixtureGame = FixtureSet["upcoming"][number];

/* A game's start, in Melbourne time (Australia/Melbourne) — the
   zone abbreviation comes from the formatter, so it reads AEST or
   AEDT as the date falls. */
function fixtureWhenLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-AU", {
    timeZone: "Australia/Melbourne",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZoneName: "short",
  }).format(d);
}

/* Games arrive pre-sorted (upcoming ascending, results descending);
   grouping just runs consecutive games sharing a group label
   together, preserving that order. */
function groupFixtureGames(games: FixtureGame[]): Array<{ label: string; games: FixtureGame[] }> {
  const groups: Array<{ label: string; games: FixtureGame[] }> = [];
  for (const g of games) {
    const last = groups[groups.length - 1];
    if (last && last.label === g.group) last.games.push(g);
    else groups.push({ label: g.group, games: [g] });
  }
  return groups;
}

/* Full team lists per league, in the exact names each league's own
   source uses (Squiggle for the AFL, the AFL API for the AFLW,
   Cricket Australia for the BBL, TheSportsDB / football-data.org
   for football — the picker's name matching strips a trailing "FC",
   so "Arsenal" still matches football-data's "Arsenal FC"). The
   picker reads its teams from the cached ladders first; these
   lists are the fallback so the picker works before the first
   standings scan has ever run (empty cache on a brand-new site)
   and in the off-season — it never collapses to just "Skip". */
const FALLBACK_TEAMS: Record<string, string[]> = {
  afl: [
    "Adelaide",
    "Brisbane Lions",
    "Carlton",
    "Collingwood",
    "Essendon",
    "Fremantle",
    "Geelong",
    "Gold Coast",
    "Greater Western Sydney",
    "Hawthorn",
    "Melbourne",
    "North Melbourne",
    "Port Adelaide",
    "Richmond",
    "St Kilda",
    "Sydney",
    "West Coast",
    "Western Bulldogs",
  ],
  aflw: [
    "Adelaide Crows",
    "Brisbane Lions",
    "Carlton",
    "Collingwood",
    "Essendon",
    "Fremantle",
    "Geelong Cats",
    "Gold Coast Suns",
    "GWS Giants",
    "Hawthorn",
    "Melbourne",
    "North Melbourne",
    "Port Adelaide",
    "Richmond",
    "St Kilda",
    "Sydney Swans",
    "West Coast Eagles",
    "Western Bulldogs",
  ],
  bbl: [
    "Adelaide Strikers",
    "Brisbane Heat",
    "Hobart Hurricanes",
    "Melbourne Renegades",
    "Melbourne Stars",
    "Perth Scorchers",
    "Sydney Sixers",
    "Sydney Thunder",
  ],
  bblw: [
    "Adelaide Strikers",
    "Brisbane Heat",
    "Hobart Hurricanes",
    "Melbourne Renegades",
    "Melbourne Stars",
    "Perth Scorchers",
    "Sydney Sixers",
    "Sydney Thunder",
  ],
  pl: [
    "Arsenal",
    "Aston Villa",
    "Bournemouth",
    "Brentford",
    "Brighton and Hove Albion",
    "Chelsea",
    "Coventry City",
    "Crystal Palace",
    "Everton",
    "Fulham",
    "Hull City",
    "Ipswich Town",
    "Leeds United",
    "Liverpool",
    "Manchester City",
    "Manchester United",
    "Newcastle United",
    "Nottingham Forest",
    "Sunderland",
    "Tottenham Hotspur",
  ],
  cl: [
    "Arsenal", "Aston Villa", "Atalanta", "Athletic Club", "Atlético Madrid", "Barcelona",
    "Bayer Leverkusen", "Bayern Munich", "Benfica", "Borussia Dortmund", "Chelsea", "Club Brugge",
    "FC Copenhagen", "Eintracht Frankfurt", "Galatasaray", "Inter", "Juventus", "Liverpool",
    "Manchester City", "Marseille", "Monaco", "Napoli", "Newcastle United", "Olympiacos",
    "Paris Saint-Germain", "Porto", "Real Madrid", "Sporting CP", "Tottenham Hotspur",
    "Union Saint-Gilloise", "Villarreal",
  ],
  alm: [
    "Adelaide United", "Auckland FC", "Brisbane Roar", "Central Coast Mariners", "Macarthur FC",
    "Melbourne City", "Melbourne Victory", "Newcastle Jets", "Perth Glory", "Sydney FC",
    "Wellington Phoenix", "Western Sydney Wanderers", "Western United",
  ],
  alw: [
    "Adelaide United", "Brisbane Roar", "Canberra United", "Central Coast Mariners", "Melbourne City",
    "Melbourne Victory", "Newcastle Jets", "Perth Glory", "Sydney FC", "Wellington Phoenix",
    "Western Sydney Wanderers", "Western United",
  ],
  pd: [
    "Alavés", "Athletic Club", "Atlético Madrid", "Barcelona", "Celta Vigo", "Elche", "Espanyol",
    "Getafe", "Girona", "Levante", "Mallorca", "Osasuna", "Rayo Vallecano", "Real Betis",
    "Real Madrid", "Real Oviedo", "Real Sociedad", "Sevilla", "Valencia", "Villarreal",
  ],
  sa: [
    "Atalanta", "Bologna", "Cagliari", "Como", "Cremonese", "Fiorentina", "Genoa", "Hellas Verona",
    "Inter", "Juventus", "Lazio", "Lecce", "Milan", "Napoli", "Parma", "Pisa", "Roma", "Sassuolo",
    "Torino", "Udinese",
  ],
  bl1: [
    "Augsburg", "Bayer Leverkusen", "Bayern Munich", "Borussia Dortmund", "Borussia Mönchengladbach",
    "Eintracht Frankfurt", "Freiburg", "Hamburg", "Heidenheim", "Hoffenheim", "Köln", "Mainz 05",
    "RB Leipzig", "St. Pauli", "Stuttgart", "Union Berlin", "Werder Bremen", "Wolfsburg",
  ],
  fl1: [
    "Angers", "Auxerre", "Brest", "Le Havre", "Lens", "Lille", "Lorient", "Lyon", "Marseille",
    "Metz", "Monaco", "Nantes", "Nice", "Paris FC", "Paris Saint-Germain", "Rennes", "Strasbourg",
    "Toulouse",
  ],
  ded: [
    "Ajax", "AZ Alkmaar", "Excelsior", "Feyenoord", "Fortuna Sittard", "Go Ahead Eagles",
    "Groningen", "Heerenveen", "Heracles Almelo", "NAC Breda", "NEC Nijmegen", "PEC Zwolle",
    "PSV Eindhoven", "Sparta Rotterdam", "Telstar", "Twente", "Utrecht", "Volendam",
  ],
  ppl: [
    "Alverca", "Arouca", "AVS", "Benfica", "Braga", "Casa Pia", "Estoril", "Estrela Amadora",
    "Famalicão", "Gil Vicente", "Moreirense", "Nacional", "Porto", "Rio Ave", "Santa Clara",
    "Sporting CP", "Tondela", "Vitória Guimarães",
  ],
  bsa: [
    "Atlético Mineiro", "Bahia", "Botafogo", "Ceará", "Corinthians", "Cruzeiro", "Flamengo",
    "Fluminense", "Fortaleza", "Grêmio", "Internacional", "Juventude", "Mirassol", "Palmeiras",
    "Red Bull Bragantino", "Santos", "São Paulo", "Sport Recife", "Vasco da Gama", "Vitória",
  ],
  elc: [
    "Birmingham City", "Blackburn Rovers", "Bristol City", "Charlton Athletic", "Coventry City",
    "Derby County", "Hull City", "Ipswich Town", "Leicester City", "Middlesbrough", "Millwall",
    "Norwich City", "Oxford United", "Portsmouth", "Preston North End", "Queens Park Rangers",
    "Sheffield United", "Sheffield Wednesday", "Southampton", "Stoke City", "Swansea City",
    "Watford", "West Bromwich Albion", "Wrexham",
  ],
  wc: [
    "Argentina", "Australia", "Belgium", "Brazil", "Canada", "Croatia", "Denmark", "England",
    "France", "Germany", "Italy", "Japan", "Mexico", "Morocco", "Netherlands", "Norway",
    "Portugal", "Spain", "Switzerland", "United States", "Uruguay",
  ],
  ec: [
    "Austria", "Belgium", "Croatia", "Czechia", "Denmark", "England", "France", "Germany",
    "Hungary", "Italy", "Netherlands", "Norway", "Poland", "Portugal", "Scotland", "Spain",
    "Sweden", "Switzerland", "Türkiye", "Ukraine", "Wales",
  ],
  scot: [
    "Aberdeen", "Celtic", "Dundee", "Dundee United", "Falkirk", "Heart of Midlothian",
    "Hibernian", "Kilmarnock", "Livingston", "Motherwell", "Rangers", "St Mirren",
  ],
  saudi: [
    "Al-Ahli", "Al-Ettifaq", "Al-Fateh", "Al-Fayha", "Al-Hazem", "Al-Hilal", "Al-Ittihad",
    "Al-Khaleej", "Al-Kholood", "Al-Najma", "Al-Nassr", "Al-Okhdood", "Al-Qadsiah",
    "Al-Riyadh", "Al-Shabab", "Al-Taawoun", "Damac", "Neom SC",
  ],
  mls: [
    "Atlanta United", "Austin FC", "Charlotte FC", "Chicago Fire", "FC Cincinnati",
    "Colorado Rapids", "Columbus Crew", "D.C. United", "FC Dallas", "Houston Dynamo",
    "Inter Miami", "LA Galaxy", "Los Angeles FC", "Minnesota United", "CF Montréal",
    "Nashville SC", "New England Revolution", "New York City FC", "New York Red Bulls",
    "Orlando City", "Philadelphia Union", "Portland Timbers", "Real Salt Lake",
    "San Diego FC", "San Jose Earthquakes", "Seattle Sounders", "Sporting Kansas City",
    "St. Louis City", "Toronto FC", "Vancouver Whitecaps",
  ],
  srp: [
    "Blues", "Brumbies", "Chiefs", "Crusaders", "Fijian Drua", "Highlanders", "Hurricanes",
    "Moana Pasifika", "Reds", "Waratahs", "Western Force",
  ],
  nbl: [
    "Adelaide 36ers", "Brisbane Bullets", "Cairns Taipans", "Illawarra Hawks",
    "Melbourne United", "New Zealand Breakers", "Perth Wildcats",
    "South East Melbourne Phoenix", "Sydney Kings", "Tasmania JackJumpers",
  ],
  nba: [
    "Atlanta Hawks", "Boston Celtics", "Brooklyn Nets", "Charlotte Hornets",
    "Chicago Bulls", "Cleveland Cavaliers", "Dallas Mavericks", "Denver Nuggets",
    "Detroit Pistons", "Golden State Warriors", "Houston Rockets", "Indiana Pacers",
    "Los Angeles Clippers", "Los Angeles Lakers", "Memphis Grizzlies", "Miami Heat",
    "Milwaukee Bucks", "Minnesota Timberwolves", "New Orleans Pelicans",
    "New York Knicks", "Oklahoma City Thunder", "Orlando Magic", "Philadelphia 76ers",
    "Phoenix Suns", "Portland Trail Blazers", "Sacramento Kings", "San Antonio Spurs",
    "Toronto Raptors", "Utah Jazz", "Washington Wizards",
  ],
  nhl: [
    "Anaheim Ducks", "Boston Bruins", "Buffalo Sabres", "Calgary Flames",
    "Carolina Hurricanes", "Chicago Blackhawks", "Colorado Avalanche",
    "Columbus Blue Jackets", "Dallas Stars", "Detroit Red Wings", "Edmonton Oilers",
    "Florida Panthers", "Los Angeles Kings", "Minnesota Wild", "Montreal Canadiens",
    "Nashville Predators", "New Jersey Devils", "New York Islanders", "New York Rangers",
    "Ottawa Senators", "Philadelphia Flyers", "Pittsburgh Penguins", "San Jose Sharks",
    "Seattle Kraken", "St. Louis Blues", "Tampa Bay Lightning", "Toronto Maple Leafs",
    "Utah Mammoth", "Vancouver Canucks", "Vegas Golden Knights", "Washington Capitals",
    "Winnipeg Jets",
  ],
  mlb: [
    "Arizona Diamondbacks", "Athletics", "Atlanta Braves", "Baltimore Orioles",
    "Boston Red Sox", "Chicago Cubs", "Chicago White Sox", "Cincinnati Reds",
    "Cleveland Guardians", "Colorado Rockies", "Detroit Tigers", "Houston Astros",
    "Kansas City Royals", "Los Angeles Angels", "Los Angeles Dodgers", "Miami Marlins",
    "Milwaukee Brewers", "Minnesota Twins", "New York Mets", "New York Yankees",
    "Philadelphia Phillies", "Pittsburgh Pirates", "San Diego Padres",
    "San Francisco Giants", "Seattle Mariners", "St. Louis Cardinals", "Tampa Bay Rays",
    "Texas Rangers", "Toronto Blue Jays", "Washington Nationals",
  ],
};

/* ------------------------------------------------------------------ */
/* Sports view — a filter menu only: every league as a toggle,      */
/* grouped by family. No news, no fixtures, no ladder here. The     */
/* selection drives News, Schedule and Standings. The All Sports    */
/* at the top is a real toggle: on selects every league, off        */
/* clears the selection so individual leagues can be picked. (The   */
/* per-league in-season / off-season markers were removed           */
/* 2026-12-08 at Rik's request — they proved inaccurate; league     */
/* rows are just the league name and its toggle again.)             */
/* ------------------------------------------------------------------ */

function SportsView({
  selected,
  onToggle,
  onToggleAll,
  stickyTop,
}: {
  /* null = All (every league on); [] = All switched off, no
     league picked yet. */
  selected: string[] | null;
  onToggle: (key: string) => void;
  onToggleAll: () => void;
  /* The header pill's height — the search bar sticks flush
     underneath it, like the Podcasts search. */
  stickyTop: number;
}) {
  const isOn = (key: string) => selected === null || selected.includes(key);
  /* Directory search: filters which league toggles are shown (and
     their section with them). Searching never changes the News /
     Schedule selection by itself — tapping a toggle still does. */
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const visibleGroups = SPORT_GROUPS.map((g) => ({
    ...g,
    leagues: g.leagues.filter(
      (l) => !q || l.label.toLowerCase().includes(q) || g.label.toLowerCase().includes(q),
    ),
  })).filter((g) => g.leagues.length > 0);
  const matchCount = visibleGroups.reduce((n, g) => n + g.leagues.length, 0);
  const toggleRow = (on: boolean) => (
    <span
      aria-hidden
      className={`relative h-6 w-11 shrink-0 rounded-full border transition-colors ${
        on ? "border-[var(--accent)] bg-[var(--accent)]" : "border-[var(--border)] bg-[var(--surface-alt)]"
      }`}
    >
      <span
        className={`absolute top-1/2 h-4.5 w-4.5 -translate-y-1/2 rounded-full ${
          on ? "right-1 bg-[var(--accent-ink)]" : "left-1 bg-[var(--dim)]"
        }`}
        style={{ height: 18, width: 18 }}
      />
    </span>
  );
  return (
    <div className="pt-3">
      <h1 className="text-2xl font-black tracking-wide uppercase">Sports</h1>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Pick your leagues — News, Schedule and Standings follow your picks.
      </p>

      <div
        className="sticky z-20 -mx-4 bg-[var(--bg)] px-4 pt-3 pb-2"
        style={{ top: stickyTop }}
      >
        <div className="relative">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3.5 h-4.5 w-4.5 -translate-y-1/2 text-[var(--dim)]"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.8-3.8" strokeLinecap="round" />
          </svg>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search leagues — try LaLiga, AFLW, BBL…"
            aria-label="Search leagues"
            className="w-full rounded-full border border-[var(--border)] bg-[var(--surface)] py-2.5 pr-10 pl-10 text-sm text-[var(--text)] placeholder:text-[var(--dim)]"
          />
          {query !== "" && (
            <button
              type="button"
              aria-label="Clear league search"
              onClick={() => setQuery("")}
              className="absolute top-1/2 right-2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-[var(--dim)]"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {!q && (
        <>
          <button
            type="button"
            aria-label={
              selected === null
                ? "All sports — on. Tap to turn all sports off and pick leagues individually"
                : "All sports — off. Tap to turn all sports on"
            }
            aria-pressed={selected === null}
            onClick={onToggleAll}
            className="mt-2 flex w-full items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-left"
          >
            <span className="text-[15px] font-black tracking-wide uppercase">All sports</span>
            {toggleRow(selected === null)}
          </button>
          {selected !== null && selected.length === 0 && (
            <p className="mt-2 px-1 text-sm text-[var(--dim)]">
              All sports is off — turn on the leagues you want below. News, Schedule and Standings follow
              your picks.
            </p>
          )}
        </>
      )}

      {q && matchCount === 0 ? (
        <div className="mt-6 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-5 text-center">
          <p className="text-sm font-bold">No leagues match &ldquo;{query.trim()}&rdquo;</p>
          <button
            type="button"
            onClick={() => setQuery("")}
            className="mt-3 rounded-full bg-[var(--accent)] px-4 py-2 text-[13px] font-bold text-[var(--accent-ink)]"
          >
            Clear search
          </button>
        </div>
      ) : (
        <div className="mt-6 flex flex-col gap-6">
          {visibleGroups.map((g) => (
            <section key={g.id} aria-label={`${g.label} leagues`}>
              <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--accent)] uppercase">
                {g.label}
              </h2>
              <div className="mt-2 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
                {g.leagues.map((l) => (
                  <button
                    key={l.key}
                    type="button"
                    aria-label={`${l.label} — ${isOn(l.key) ? "on" : "off"}`}
                    aria-pressed={isOn(l.key)}
                    onClick={() => onToggle(l.key)}
                    className="flex w-full items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-3 text-left last:border-b-0"
                  >
                    <span
                      className={`min-w-0 flex-1 text-[15px] leading-snug font-bold break-words ${isOn(l.key) ? "" : "text-[var(--dim)]"}`}
                    >
                      {l.label}
                    </span>
                    {toggleRow(isOn(l.key))}
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Schedule view — the team picker and My Teams ONLY. Pick as     */
/* many teams per league as you like in the picker's per-league   */
/* boxes (Select all picks a whole league in one tap). Every      */
/* league box starts COLLAPSED to its title bar — the reader taps */
/* a league to open it, picks teams, and can collapse it again    */
/* with the labelled Close control (the same Show / Close layout  */
/* as the Standings ladders: league name on its own row, the      */
/* control on its own row below); which leagues are open is NOT   */
/* persisted — the reset rule collapses them all on leaving. A    */
/* search */
/* bar at the top of the picker filters leagues and teams (a      */
/* match shows that league open with its matching teams);         */
/* searching never changes picks by itself. The picker edits a    */
/* draft: every tap autosaves the draft on-device, and only the   */
/* Save button commits it — the Save / Cancel row is sticky at    */
/* the TOP of the picker, pinned under the header while the       */
/* league boxes scroll, so saving never means scrolling to the    */
/* bottom first. Save writes the picks, reads them straight back  */
/* and only reports success when the read-back matches, so a      */
/* failed write can never look saved. Cancel discards the draft.  */
/* Saved picks stay on reload, and My Teams shows each picked     */
/* team's NEXT match, whatever date it is, grouped in a titled    */
/* box per league — unless EVERY team in a league is picked, when */
/* that box shows just the league's NEXT round (the next          */
/* matchday's games, who v who) instead of a line per team —      */
/* never the whole season. My Teams league boxes can be reordered */
/* with their up / down buttons (most-enjoyed first); the order   */
/* persists on-device. There is nothing else in this tab: full    */
/* schedules live only in the hamburger menu (Full Schedule) and  */
/* ladders live in the footer's Standings tab. Team lists come   */
/* from the cached ladders, with FALLBACK_TEAMS standing in until */
/* a league's ladder has been fetched once; games come from the   */
/* cached fixtures, all times in Melbourne time                   */
/* (Australia/Melbourne).                                         */
/* ------------------------------------------------------------------ */

const HOME_PICKS_KEY = "chipkickmedia-home-picks-v1";
/* The picker's in-progress draft, written on EVERY tap (not just
   on Save): if the page reloads or the view remounts mid-edit —
   an aggressive mobile webview refresh, a tab switch during the
   first-load population — the reader's taps are still there when
   the picker comes back, instead of silently reverting to the
   last saved picks. Save commits the draft to HOME_PICKS_KEY and
   clears this key; Cancel clears it too. */
const HOME_PICKS_DRAFT_KEY = "chipkickmedia-home-picks-draft-v1";
/* Leagues the reader has OPENED in the team picker are NOT
   persisted (Rik, 2026-12-08 reset rule): every league starts
   collapsed to its title bar each time the Schedule tab is
   opened — "have these hidden as default — I'll open a league
   I'm interested in" — and leaving the page collapses them all
   back, so the picker never reopens where it was left. The
   opened set lives only in ScheduleView state. (The old
   persisted key chipkickmedia-picker-expanded-v1 is simply no
   longer read.) */
/* The reader's own order for the My Teams league boxes — most
   enjoyed first, set with each box's up / down buttons. Stored
   as league keys; boxes not in the list (a league picked after
   the order was last set) follow in the default order. */
const MY_TEAMS_ORDER_KEY = "chipkickmedia-my-teams-order-v1";

/* Whether the user has ever saved team picks (including Skip for
   every league) — the picks key only exists once a pick is made. */
function hasSavedHomePicks(): boolean {
  try {
    return window.localStorage.getItem(HOME_PICKS_KEY) !== null;
  } catch {
    return false;
  }
}

/* Picker visibility is NOT persisted (the 2026-12-08 reset
   rule): the picker is in its original state every time the
   Schedule pill is opened — open only when no picks have ever
   been saved, closed once picks exist — never wherever it was
   left. (The old persisted key chipkickmedia-home-picker-open-v1
   is simply no longer read.) */
function loadPickerOpen(): boolean {
  return !hasSavedHomePicks();
}

/* No cap on teams per league: a reader can pick one team, a few,
   or every team in a league (Select all). Picking every team is
   what turns that league's My Teams box into its condensed full
   schedule instead of a line per team. */
type TeamPicks = Record<string, string[]>;

/* Parse a stored picks value (the saved picks or the autosaved
   draft — same shape, same migration) into a full TeamPicks
   record, or null when there is nothing usable stored. The old
   single-team picker's format migrates on read: a stored string
   becomes a one-element array, and the older legacy football pick
   ("footballLeague" + "football" / "epl") lands as that league's
   first pick — existing picks carry over, nothing is wiped. */
function parseTeamPicks(raw: string | null): TeamPicks | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const rec = parsed as Record<string, unknown>;
  const out: TeamPicks = {};
  for (const key of ALL_LEAGUE_KEYS) {
    const v = rec[key];
    if (Array.isArray(v)) {
      out[key] = v.filter((t): t is string => typeof t === "string" && !!t);
    } else if (typeof v === "string" && v) {
      out[key] = [v];
    } else {
      out[key] = [];
    }
  }
  /* Legacy picks: the old picker kept ONE football pick, stored
     as a league key ("footballLeague") plus a team ("football",
     or "epl" before that). It becomes that league's pick here. */
  if (!FOOTBALL_LEAGUES.some((l) => (out[l.key] ?? []).length > 0)) {
    const fl = rec["footballLeague"];
    const leagueKey =
      typeof fl === "string" && FOOTBALL_LEAGUES.some((l) => l.key === fl) ? fl : "pl";
    const ft = rec["football"];
    const legacyEpl = rec["epl"];
    const team =
      typeof ft === "string" && ft
        ? ft
        : typeof legacyEpl === "string" && legacyEpl
          ? legacyEpl
          : null;
    if (team) out[leagueKey] = [team];
  }
  return out;
}

function readPicksKey(key: string): TeamPicks | null {
  try {
    return parseTeamPicks(window.localStorage.getItem(key));
  } catch {
    /* private mode etc. — picks just won't persist */
    return null;
  }
}

function loadTeamPicks(): TeamPicks {
  return readPicksKey(HOME_PICKS_KEY) ?? {};
}

/* The autosaved in-progress draft, or null when no edit is in
   progress (never started, saved, or cancelled). */
function loadDraftPicks(): TeamPicks | null {
  return readPicksKey(HOME_PICKS_DRAFT_KEY);
}

function persistDraftPicks(next: TeamPicks) {
  try {
    window.localStorage.setItem(HOME_PICKS_DRAFT_KEY, JSON.stringify(next));
  } catch {
    /* private mode etc. — the draft just won't survive a reload */
  }
}

function clearDraftPicks() {
  try {
    window.localStorage.removeItem(HOME_PICKS_DRAFT_KEY);
  } catch {
    /* ignore — nothing to clear */
  }
}

function loadMyTeamsOrder(): string[] {
  try {
    const raw = window.localStorage.getItem(MY_TEAMS_ORDER_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (k): k is string => typeof k === "string" && ALL_LEAGUE_KEYS.includes(k),
      );
    }
  } catch {
    /* private mode etc. — the order just won't persist */
  }
  return [];
}

function persistMyTeamsOrder(keys: string[]) {
  try {
    window.localStorage.setItem(MY_TEAMS_ORDER_KEY, JSON.stringify(keys));
  } catch {
    /* private mode etc. — the order just won't persist */
  }
}

/* Ladders the reader has hidden in the Standings tab. Hiding is
   a preference, so the hidden SET persists on-device (unlike
   expanded / collapsed state, which never does — the reset
   rule). Hidden ladders sit in the Hidden section at the bottom
   of the Standings list and can be unhidden from there. Hiding
   never touches the Sports selection: the league stays picked,
   its news and fixtures still flow — only its ladder is tucked
   away. */
const STANDINGS_HIDDEN_KEY = "chipkickmedia-standings-hidden-v1";

function loadStandingsHidden(): string[] {
  try {
    const raw = window.localStorage.getItem(STANDINGS_HIDDEN_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (k): k is string => typeof k === "string" && ALL_LEAGUE_KEYS.includes(k),
      );
    }
  } catch {
    /* private mode etc. — hidden ladders just won't persist */
  }
  return [];
}

function persistStandingsHidden(keys: string[]) {
  try {
    window.localStorage.setItem(STANDINGS_HIDDEN_KEY, JSON.stringify(keys));
  } catch {
    /* private mode etc. — hidden ladders just won't persist */
  }
}

/* The reader's own order for the Standings ladder list — most
   enjoyed first, set with each pill's up / down buttons, exactly
   like the My Teams league boxes. Stored as league keys; a
   league not in the list (picked in Sports after the order was
   last set) follows in the default order — plain alphabetical
   by league name, which is also the starting order for a fresh,
   never-reordered list (Rik, 2026-12-08). */
const STANDINGS_ORDER_KEY = "chipkickmedia-standings-order-v1";

function loadStandingsOrder(): string[] {
  try {
    const raw = window.localStorage.getItem(STANDINGS_ORDER_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (k): k is string => typeof k === "string" && ALL_LEAGUE_KEYS.includes(k),
      );
    }
  } catch {
    /* private mode etc. — the order just won't persist */
  }
  return [];
}

function persistStandingsOrder(keys: string[]) {
  try {
    window.localStorage.setItem(STANDINGS_ORDER_KEY, JSON.stringify(keys));
  } catch {
    /* private mode etc. — the order just won't persist */
  }
}


/* Ladder team names and fixture team names come from the same
   source per league, but match defensively (case, a trailing
   " FC") so a picked team still finds its game. */
function sameTeamName(a: string, b: string): boolean {
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+fc$/, "");
  return norm(a) === norm(b);
}

/* ------------------------------------------------------------------ */
/* My Teams Only — the ONE filter inside News (Rik, 2026-12-08).   */
/* A single toggle in the News tab: when ON, the feed ignores the  */
/* Sports league selection entirely and shows only stories about   */
/* the teams picked in the Schedule team picker — the same saved   */
/* picks that drive My Teams, read from the same on-device store,  */
/* so there is no second picker and no team selection in News. It  */
/* works with NO leagues selected in Sports at all: the picks      */
/* alone drive it. When OFF, News follows the Sports selection     */
/* exactly as before.                                              */
/*                                                                 */
/* Matching runs here, on the client, over the headline + snippet  */
/* the hourly RSS scan already fetched — no extra API calls. A     */
/* story counts when it names a picked team (the full team name    */
/* first, plus derived short forms and a few well-known aliases)   */
/* AND the story is filed under the pick's league — except         */
/* football, where a club picked in one competition (Aston Villa   */
/* in the English Premier League) also matches that club's stories */
/* in the others (the Champions League). Men's / women's pairs     */
/* (AFL/AFLW, BBL/BBLW, A-League Men/Women) never cross, exactly   */
/* like everywhere else in the app. A story naming two picked      */
/* teams still shows once. The toggle's state persists on-device.  */
/* ------------------------------------------------------------------ */

const MY_TEAMS_ONLY_KEY = "chipkickmedia-news-my-teams-only-v1";
const FOOTBALL_KEY_SET: ReadonlySet<string> = new Set(FOOTBALL_LEAGUES.map((l) => l.key));

function loadMyTeamsOnly(): boolean {
  try {
    return window.localStorage.getItem(MY_TEAMS_ONLY_KEY) === "1";
  } catch {
    return false;
  }
}

function persistMyTeamsOnly(on: boolean) {
  try {
    window.localStorage.setItem(MY_TEAMS_ONLY_KEY, on ? "1" : "0");
  } catch {
    /* private mode etc. — the toggle just won't persist */
  }
}

/* Lowercase, accents stripped, "&" read as "and", punctuation out —
   so "Atlético Madrid", "Brighton & Hove Albion" and "1. FC Köln"
   compare equal however the publisher or the ladder spelled them. */
function normalizeTeamText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/* Trailing words that are part of a club's identity, never a
   headline short form on their own — "United", "City", "Coast"
   (Gold Coast / West Coast) and friends must never match alone. */
const TEAM_LAST_WORD_STOP: ReadonlySet<string> = new Set([
  "united", "city", "town", "rovers", "wanderers", "albion", "athletic",
  "county", "hotspur", "wednesday", "club", "end", "real", "coast",
  "adelaide", "melbourne", "angeles",
]);
/* Trailing words a headline drops when it shortens a club to its
   place name: "Tottenham Hotspur" reads as "Tottenham", "Ipswich
   Town" as "Ipswich", "Derby County" as "Derby". */
const TEAM_DROPPABLE_TAIL: ReadonlySet<string> = new Set([
  "hotspur", "town", "albion", "wanderers", "rovers", "county", "athletic",
]);
/* Well-known headline short forms the derivation can't reach.
   Keys are the normalised picked names. */
const TEAM_NAME_ALIASES: Record<string, string[]> = {
  "greater western sydney": ["gws", "gws giants"],
  "tottenham hotspur": ["spurs"],
  "paris saint germain": ["psg"],
  "heart of midlothian": ["hearts"],
  "hibernian": ["hibs"],
  "west bromwich albion": ["west brom"],
  "atletico madrid": ["atletico"],
  "inter": ["inter milan"],
  "milan": ["ac milan"],
  "sporting cp": ["sporting lisbon"],
  "queens park rangers": ["qpr"],
};

/* The phrases a story can use for one picked team: the full name
   first (full names avoid ambiguity), then the derived short
   forms. Every phrase is matched on word boundaries against the
   story's normalised headline + snippet. */
function teamNamePhrases(team: string): string[] {
  const phrases = new Set<string>();
  const add = (s: string) => {
    const n = normalizeTeamText(s);
    if (n.length >= 3) phrases.add(n);
  };
  /* Club suffixes ("Aston Villa FC") and a leading "FC" ("FC
     Copenhagen") stripped — publishers rarely print them. */
  const base = team
    .trim()
    .replace(/\s+(fc|afc|sc|cf)$/i, "")
    .replace(/^(fc|afc)\s+/i, "");
  add(base);
  const norm = normalizeTeamText(base);
  const words = norm.split(" ").filter(Boolean);
  /* "Brighton and Hove Albion" is "Brighton" in every headline. */
  const andAt = words.indexOf("and");
  if (andAt > 0) add(words.slice(0, andAt).join(" "));
  const last = words[words.length - 1] ?? "";
  if (words.length >= 2 && TEAM_DROPPABLE_TAIL.has(last)) add(words.slice(0, -1).join(" "));
  /* The last two words cover prefixed ladder names ("1. FC Köln"
     prints as "FC Köln" / "Köln"; "SV Werder Bremen" as "Werder
     Bremen"). */
  if (words.length >= 3) add(words.slice(-2).join(" "));
  /* The nickname word alone ("Lakers", "Renegades", "Forest") —
     only when it is long enough and not a shared identity word. */
  if (last.length >= 4 && !TEAM_LAST_WORD_STOP.has(last)) add(last);
  for (const alias of TEAM_NAME_ALIASES[norm] ?? []) add(alias);
  return [...phrases];
}

/* One picked team, pre-compiled for matching: its league (the
   scope its stories must sit in) and its name phrases. */
type PickedTeamMatcher = { league: string; phrases: string[] };

function buildPickedTeamMatchers(picks: TeamPicks): PickedTeamMatcher[] {
  const out: PickedTeamMatcher[] = [];
  for (const key of ALL_LEAGUE_KEYS) {
    for (const team of picks[key] ?? []) {
      out.push({ league: key, phrases: teamNamePhrases(team) });
    }
  }
  return out;
}

/* Whether a pick from one league may claim a story filed under
   another: only football crosses, because the same club plays in
   several competitions at once. Every other league — and both
   halves of each men's / women's pair — matches only its own
   stories. */
function pickScopeCovers(pickLeague: string, storyLeague: string): boolean {
  if (pickLeague === storyLeague) return true;
  return FOOTBALL_KEY_SET.has(pickLeague) && FOOTBALL_KEY_SET.has(storyLeague);
}

function storyMatchesPickedTeams(
  headline: string,
  excerpt: string,
  storyLeague: string,
  matchers: PickedTeamMatcher[],
): boolean {
  const scoped = matchers.filter((m) => pickScopeCovers(m.league, storyLeague));
  if (scoped.length === 0) return false;
  const text = ` ${normalizeTeamText(`${headline} ${excerpt}`)} `;
  return scoped.some((m) => m.phrases.some((p) => text.includes(` ${p} `)));
}

/* A picked team's next-game time — Melbourne time, in the shape:
   "Sat 14 Mar, 7:25 pm". */
function homeGameWhenLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-AU", {
    timeZone: "Australia/Melbourne",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(d);
}

function ScheduleView({
  ladders,
  fixtureSets,
  fetchingLatest,
  stickyTop,
}: {
  ladders: Ladder[];
  fixtureSets: FixtureSet[];
  /* True while the automatic first-load population is running.
     There is no manual refresh anywhere in the app. */
  fetchingLatest: boolean;
  /* The app header's height — the picker's sticky Save bar pins
     directly underneath it, the same offset the other views'
     sticky bars use. */
  stickyTop: number;
}) {
  const [picks, setPicks] = useState<TeamPicks>(loadTeamPicks);
  /* The picker edits a DRAFT of the saved picks. Every draft
     change is autosaved to the draft key the moment it happens,
     so a page reload or view remount mid-edit (mobile webviews
     refresh backgrounded pages) can never silently revert the
     reader's taps to the last saved picks — the draft comes back
     exactly as it was left. Save commits the draft; Cancel (or
     the Hide button) throws it away, so there is always a clear
     "I'm done" moment. The draft starts from an autosaved draft
     when one exists, otherwise from the saved picks. */
  const [draft, setDraftState] = useState<TeamPicks>(() => loadDraftPicks() ?? loadTeamPicks());
  const applyDraft = (next: TeamPicks) => {
    setDraftState(next);
    persistDraftPicks(next);
  };
  const [savedFlash, setSavedFlash] = useState(false);
  /* Set when a Save write could not be verified on read-back —
     the reader is told plainly instead of seeing a success flash
     for picks that never landed. */
  const [saveError, setSaveError] = useState(false);
  /* Leagues OPEN in the picker; every league starts collapsed to
     its title bar, and the opened set lives ONLY in this state —
     the reset rule: leaving the Schedule tab (this view unmounts)
     or switching pills collapses them all back, so the picker
     always opens tidy. A collapsed league shows only its title
     bar with a Show control; tapping it opens the league, and
     the labelled Close control inside the open box folds it
     back. */
  const [expandedLeagues, setExpandedLeagues] = useState<string[]>([]);
  /* My Teams league boxes the reader has folded shut with their
     labelled Show / Close control (the same control as the
     Standings ladders, on its own row, away from the reorder
     arrows). Original state is open (the next-game lines
     showing); like every collapsible here, the folded set lives
     only in this state and resets when the page is left. */
  const [collapsedMyTeams, setCollapsedMyTeams] = useState<ReadonlySet<string>>(new Set());
  const toggleMyTeamsBox = (key: string) => {
    setCollapsedMyTeams((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  /* Every collapsible in this view (picker leagues, My Teams
     boxes) lives only in this component's state, and this view
     unmounts when the reader leaves the Schedule tab — the reset
     rule: coming back always starts tidy, nothing stays open
     where it was left. */
  /* Picker search: filters which leagues / teams are shown (a
     match renders that league open with its matching teams).
     Searching never changes picks by itself. */
  const [pickerQuery, setPickerQuery] = useState("");
  /* The reader's order for the My Teams league boxes (league
     keys, most-enjoyed first), set with each box's up / down
     buttons and persisted on-device. */
  const [myTeamsOrder, setMyTeamsOrder] = useState<string[]>(loadMyTeamsOrder);
  /* The picker can be hidden once teams are picked and opened again
     to change them; its open / closed state is NOT persisted (the
     reset rule): open on the very first visit (no picks saved
     yet), closed on every later visit once picks exist, and only
     reopened by the Change team picks button. */
  const [pickerOpen, setPickerOpen] = useState<boolean>(loadPickerOpen);
  const openPicker = () => {
    /* An autosaved draft (an edit interrupted by a reload) wins;
       otherwise the draft starts from the saved picks. */
    const saved = loadDraftPicks();
    if (saved) setDraftState(saved);
    else setDraftState(picks);
    setSavedFlash(false);
    setSaveError(false);
    setPickerOpen(true);
  };
  const cancelPicker = () => {
    clearDraftPicks();
    setDraftState(picks);
    setSaveError(false);
    setPickerOpen(false);
  };
  const togglePicker = () => {
    if (pickerOpen) cancelPicker();
    else openPicker();
  };
  const saveDraft = () => {
    /* Write, then READ BACK and compare: the success flash and
       the My Teams update only happen when the picks on the
       device match the draft exactly. A write that silently
       failed (storage blocked, quota, a webview that drops it)
       keeps the picker open with an honest error instead of
       closing as if the picks had saved. */
    let verified = false;
    try {
      window.localStorage.setItem(HOME_PICKS_KEY, JSON.stringify(draft));
      const readBack = loadTeamPicks();
      const expected = parseTeamPicks(JSON.stringify(draft)) ?? {};
      verified = JSON.stringify(readBack) === JSON.stringify(expected);
    } catch {
      verified = false;
    }
    if (!verified) {
      setSaveError(true);
      return;
    }
    setSaveError(false);
    clearDraftPicks();
    setPicks(draft);
    setPickerOpen(false);
    setSavedFlash(true);
  };
  const toggleDraftTeam = (key: string, team: string) => {
    const current = draft[key] ?? [];
    const next = current.includes(team)
      ? current.filter((t) => t !== team)
      : [...current, team];
    applyDraft({ ...draft, [key]: next });
  };
  /* One tap picks every team in the league (the easy way to get
     that league's next round in My Teams); when every team is
     already picked it clears the league instead. */
  const toggleSelectAll = (key: string, teams: string[]) => {
    const current = draft[key] ?? [];
    const allOn = teams.length > 0 && teams.every((t) => current.includes(t));
    applyDraft({ ...draft, [key]: allOn ? [] : [...teams] });
  };
  const expandLeague = (key: string) => {
    if (expandedLeagues.includes(key)) return;
    setExpandedLeagues([...expandedLeagues, key]);
  };
  const collapseLeague = (key: string) => {
    setExpandedLeagues(expandedLeagues.filter((k) => k !== key));
  };
  /* A league's pickable teams: the cached ladder's teams, with
     the full fallback list standing in until that league's
     ladder has ever been fetched. */
  const leagueTeamList = (key: string): string[] => {
    const ladder = ladders.find((l) => l.key === key);
    const ladderTeams = [...new Set((ladder?.rows ?? []).map((r) => r.team))];
    return (ladderTeams.length > 0 ? ladderTeams : (FALLBACK_TEAMS[key] ?? [])).sort((a, b) =>
      a.localeCompare(b),
    );
  };

  const now = Date.now();
  const nextGameLine = (key: string, label: string, team: string) => {
    const set = fixtureSets.find((s) => s.key === key);
    /* This league's fixtures have never been fetched (empty cache,
       first scan still to run) — say so plainly instead of claiming
       there is no game coming. The league label is returned
       separately so it can render in gold — a reader with the same
       team in two leagues (e.g. Aston Villa in the Champions
       League and the Premier League) can tell at a glance which
       league each line belongs to. */
    if (!set || !set.updatedAt) {
      return {
        key,
        matchup: team,
        when: null as string | null,
        status: "Fixtures not fetched yet",
        label,
      };
    }
    /* Always the team's NEXT match, whatever date it falls on —
       there is no 7-day window and no "No game this week": the
       upcoming list is sorted ascending, so the first unplayed
       future game naming the team is the next match, even if it
       is months away (an off-season AFL pick shows its Round 1
       game next year, not a dead end). */
    const game = set.upcoming.find((g) => {
      if (g.played) return false;
      const t = new Date(g.startUtc).getTime();
      if (Number.isNaN(t) || t < now) return false;
      return sameTeamName(g.homeTeam, team) || sameTeamName(g.awayTeam, team);
    });
    if (!game)
      return {
        key,
        matchup: team,
        when: null as string | null,
        status: "Season complete — no upcoming match",
        label,
      };
    const opponent = sameTeamName(game.homeTeam, team) ? game.awayTeam : game.homeTeam;
    return {
      key,
      matchup: `${team} vs ${opponent}`,
      when: homeGameWhenLabel(game.startUtc) as string | null,
      status: null as string | null,
      label,
    };
  };
  /* My Teams is categorised by league, never one flat list: each
     league with picks gets its own titled box (gold title). With
     some of a league's teams picked, the box holds one simple
     next-game line per picked team (the line text drops its
     trailing league label — the box title carries the league).
     With EVERY team in the league picked, per-team lines would
     just repeat the same fixtures over and over, so the box
     condenses to that league's NEXT round instead: just the next
     round / matchday's games, who v who — never the whole
     season (the full schedule lives only in the hamburger menu). */
  type MyTeamsGroup =
    | {
        key: string;
        label: string;
        mode: "teams";
        lines: Array<{
          lineKey: string;
          matchup: string;
          when: string | null;
          status: string | null;
        }>;
      }
    | {
        key: string;
        label: string;
        mode: "next";
        note: string | null;
        fixtureGroups: Array<{ label: string; games: FixtureGame[] }>;
      };
  const defaultLineGroups: MyTeamsGroup[] = SPORT_GROUPS.flatMap((g) =>
    g.leagues.flatMap((l): MyTeamsGroup[] => {
      const picked = picks[l.key] ?? [];
      if (picked.length === 0) return [];
      const allTeams = leagueTeamList(l.key);
      const everyTeamPicked =
        allTeams.length > 0 && allTeams.every((t) => picked.some((p) => sameTeamName(p, t)));
      if (!everyTeamPicked) {
        return [
          {
            key: l.key,
            label: l.label,
            mode: "teams",
            lines: picked.map((team) => {
              const line = nextGameLine(l.key, l.label, team);
              return {
                lineKey: `${l.key}::${team}`,
                matchup: line.matchup,
                when: line.when,
                status: line.status,
              };
            }),
          },
        ];
      }
      const set = fixtureSets.find((s) => s.key === l.key);
      if (!set || !set.updatedAt) {
        return [
          {
            key: l.key,
            label: l.label,
            mode: "next",
            note: "Fixtures not fetched yet",
            fixtureGroups: [],
          },
        ];
      }
      const upcoming = set.upcoming.filter((game) => {
        if (game.played) return false;
        const t = new Date(game.startUtc).getTime();
        return !Number.isNaN(t) && t >= now;
      });
      if (upcoming.length === 0) {
        return [
          {
            key: l.key,
            label: l.label,
            mode: "next",
            note: "Season complete — no upcoming matches",
            fixtureGroups: [],
          },
        ];
      }
      /* Only the FIRST group — the next round / matchday. The
         rest of the season stays in the hamburger's Full
         Schedule; a whole season here would scroll forever. */
      return [
        {
          key: l.key,
          label: l.label,
          mode: "next",
          note: null,
          fixtureGroups: groupFixtureGames(upcoming).slice(0, 1),
        },
      ];
    }),
  );
  /* My Teams in the reader's own order: boxes named in the saved
     order come first, in that order (most-enjoyed first); any box
     not named yet (a league picked after the order was last set)
     follows in the default order. */
  const lineGroups: MyTeamsGroup[] = [
    ...myTeamsOrder
      .map((k) => defaultLineGroups.find((g) => g.key === k))
      .filter((g): g is MyTeamsGroup => !!g),
    ...defaultLineGroups.filter((g) => !myTeamsOrder.includes(g.key)),
  ];
  /* Move one My Teams league box up or down. The FULL displayed
     order is what gets saved, so the arrangement the reader sees
     is exactly the arrangement that comes back on the next visit. */
  const moveMyTeamsGroup = (key: string, dir: -1 | 1) => {
    const keys = lineGroups.map((g) => g.key);
    const idx = keys.indexOf(key);
    const swap = idx + dir;
    if (idx < 0 || swap < 0 || swap >= keys.length) return;
    const next = [...keys];
    const [moved] = next.splice(idx, 1);
    if (moved === undefined) return;
    next.splice(swap, 0, moved);
    setMyTeamsOrder(next);
    persistMyTeamsOrder(next);
  };
  return (
    <div className="pt-2">
      <div className="flex items-start justify-between gap-3">
        <h1 className="text-2xl font-black tracking-wide uppercase">Schedule</h1>
        <button
          type="button"
          aria-expanded={pickerOpen}
          aria-label={pickerOpen ? "Hide team picks" : "Change team picks"}
          onClick={togglePicker}
          className="shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-sm font-bold text-[var(--accent)]"
        >
          {pickerOpen ? "Hide team picks" : "Change team picks"}
        </button>
      </div>

      {savedFlash && !pickerOpen && (
        <p
          role="status"
          className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-bold text-[var(--accent)]"
        >
          ✓ Team picks saved — My Teams below is up to date.
        </p>
      )}

      {pickerOpen && (
        <div className="content-fade mt-5 flex flex-col gap-5">
          {/* Save lives at the TOP of the picker, sticky: this row
              pins under the app header while the league boxes
              scroll beneath it, so saving never means scrolling
              to the bottom of the picker first. Cancel sits beside
              it, and a failed save reports inside the bar, where
              the tap happened. */}
          <div
            className="sticky z-20 -mx-4 bg-[var(--bg)] px-4 pt-1 pb-2"
            style={{ top: stickyTop }}
          >
            <div className="flex gap-3">
              <button
                type="button"
                aria-label="Cancel team picks without saving"
                onClick={cancelPicker}
                className="shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface)] px-5 py-2.5 text-sm font-bold text-[var(--text)]"
              >
                Cancel
              </button>
              <button
                type="button"
                aria-label="Save team picks"
                onClick={saveDraft}
                className="flex-1 rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-black tracking-wide text-[var(--accent-ink)] uppercase"
              >
                Save picks
              </button>
            </div>
            {saveError && (
              <p
                role="alert"
                className="mt-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-bold text-[var(--text)]"
              >
                Those picks couldn&rsquo;t be saved on this device — storage seems unavailable.
                Your picks are still selected below; tap Save picks to try again.
              </p>
            )}
            {/* Picker search — lives in the sticky bar so it stays
                reachable while the league list scrolls. It filters
                leagues and teams (try "Premier" or "Aston Villa");
                searching never changes picks by itself. */}
            <div className="relative mt-2.5">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden
                className="pointer-events-none absolute top-1/2 left-3.5 h-4.5 w-4.5 -translate-y-1/2 text-[var(--dim)]"
              >
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.8-3.8" strokeLinecap="round" />
              </svg>
              <input
                type="search"
                value={pickerQuery}
                onChange={(e) => setPickerQuery(e.target.value)}
                placeholder="Search leagues or teams — try Premier, Aston Villa…"
                aria-label="Search leagues or teams in the picker"
                className="w-full rounded-full border border-[var(--border)] bg-[var(--surface)] py-2.5 pr-10 pl-10 text-sm text-[var(--text)] placeholder:text-[var(--dim)]"
              />
              {pickerQuery !== "" && (
                <button
                  type="button"
                  aria-label="Clear picker search"
                  onClick={() => setPickerQuery("")}
                  className="absolute top-1/2 right-2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-[var(--dim)]"
                >
                  ✕
                </button>
              )}
            </div>
          </div>
          <p className="text-sm font-semibold text-[var(--dim)]">
            Tap a league to open it, then tap teams to pick them — pick as many as you
            like, or Select all for a whole league. Nothing is saved until you tap Save.
          </p>
          {(() => {
            const pq = pickerQuery.trim().toLowerCase();
            const searching = pq !== "";
            /* While searching, a league shows when its label, its
               group label or any of its team names matches; a
               league / group match shows every team, a team-only
               match shows just the matching teams. Matching
               leagues render open so the matches are right there;
               clearing the search returns every league to its
               opened / collapsed state. */
            const pickerGroups = SPORT_GROUPS.map((g) => ({
              ...g,
              leagues: g.leagues
                .map((league) => {
                  const allTeams = leagueTeamList(league.key);
                  if (!searching) return { league, teams: allTeams };
                  const leagueMatch =
                    league.label.toLowerCase().includes(pq) ||
                    g.label.toLowerCase().includes(pq);
                  const teams = leagueMatch
                    ? allTeams
                    : allTeams.filter((t) => t.toLowerCase().includes(pq));
                  return leagueMatch || teams.length > 0 ? { league, teams } : null;
                })
                .filter((x): x is { league: LeagueDef; teams: string[] } => !!x),
            })).filter((g) => g.leagues.length > 0);
            if (searching && pickerGroups.length === 0) {
              return (
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-5 text-center">
                  <p className="text-sm font-bold">
                    No leagues or teams match &ldquo;{pickerQuery.trim()}&rdquo;
                  </p>
                  <button
                    type="button"
                    onClick={() => setPickerQuery("")}
                    className="mt-3 rounded-full bg-[var(--accent)] px-4 py-2 text-[13px] font-bold text-[var(--accent-ink)]"
                  >
                    Clear search
                  </button>
                </div>
              );
            }
            return pickerGroups.map((g) => (
              <div key={g.id}>
                <h2 className="text-[12px] font-black tracking-[0.16em] text-[var(--accent)] uppercase">
                  {g.label}
                </h2>
                <div className="mt-2 flex flex-col gap-3">
                  {g.leagues.map(({ league, teams }) => {
                    /* Collapsed by default: until the reader opens
                       a league it is just its title bar with a Show
                       control — no chips, no team buttons. The layout
                       matches the Standings ladders and the My Teams
                       boxes: the league name on its own full-width
                       row (tapping it opens the league too), and the
                       labelled Show pill on its own row below, never
                       a small arrow squeezed against other controls.
                       Close on the same row inside the open box folds
                       it back, so a mistaken tap is undone right
                       where it happened. */
                    if (!searching && !expandedLeagues.includes(league.key)) {
                      return (
                        <div
                          key={league.key}
                          className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]"
                        >
                          {/* Collapsed picker box is just its
                              contained header box — the same
                              tinted header compartment as the
                              Standings ladders and the My Teams
                              boxes: league name on its own row,
                              the labelled Show pill on its own
                              row below, inside the box. */}
                          <div className="bg-[var(--surface-alt)] px-4 py-3.5">
                          <button
                            type="button"
                            aria-expanded={false}
                            aria-label={`Show ${league.label} in the picker`}
                            onClick={() => expandLeague(league.key)}
                            className="w-full text-left"
                          >
                            <span className="block text-[13px] leading-snug font-black tracking-[0.08em] break-words text-[var(--accent)] uppercase">
                              {league.label}
                            </span>
                          </button>
                          <div className="mt-3 flex items-center gap-2">
                            <button
                              type="button"
                              aria-expanded={false}
                              aria-label={`Show ${league.label} in the picker`}
                              onClick={() => expandLeague(league.key)}
                              className="inline-flex h-9 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 text-[12px] font-bold whitespace-nowrap text-[var(--text)]"
                            >
                              Show ⌄
                            </button>
                          </div>
                          </div>
                        </div>
                      );
                    }
                    const selected = draft[league.key] ?? [];
                    const allSelected =
                      teams.length > 0 && teams.every((t) => selected.includes(t));
                    return (
                      <div
                        key={league.key}
                        className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]"
                      >
                        {/* Contained header box at the top — the
                            same tinted header compartment as the
                            Standings ladders and the My Teams
                            boxes: league name on its own full-width
                            row, controls on their own row below it,
                            both inside the header box, with the
                            team chips below the box. Inside the
                            box the labelled Close pill sits on the
                            left and Select all is grouped on the
                            right, so the fold control never sits
                            squeezed against another button.
                            (While searching the league renders open
                            with no Close — clearing the search restores
                            the reader's opened / collapsed state.) */}
                        <div className="border-b border-[var(--border)] bg-[var(--surface-alt)] px-4 py-3.5">
                        <h3 className="text-[13px] leading-snug font-black tracking-[0.08em] break-words text-[var(--accent)] uppercase">
                          {league.label}
                        </h3>
                        <div className="mt-3 flex items-center gap-2">
                          {!searching && (
                            <button
                              type="button"
                              aria-expanded={true}
                              aria-label={`Close ${league.label} in the picker`}
                              onClick={() => collapseLeague(league.key)}
                              className="inline-flex h-9 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 text-[12px] font-bold whitespace-nowrap text-[var(--text)]"
                            >
                              Close ⌃
                            </button>
                          )}
                          <div className="ml-auto flex shrink-0 items-center gap-2">
                            <button
                              type="button"
                              aria-label={
                                allSelected
                                  ? `Deselect all ${league.label} teams`
                                  : `Select all ${league.label} teams`
                              }
                              aria-pressed={allSelected}
                              onClick={() => toggleSelectAll(league.key, teams)}
                              className={`inline-flex h-9 shrink-0 items-center justify-center rounded-full border px-3.5 text-[12px] font-bold whitespace-nowrap ${
                                allSelected
                                  ? "border-transparent bg-[var(--accent)] text-[var(--accent-ink)]"
                                  : "border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"
                              }`}
                            >
                              {allSelected ? "Deselect all" : "Select all"}
                            </button>
                          </div>
                        </div>
                        </div>
                        <div
                          className="flex flex-wrap gap-1.5 px-3.5 py-3"
                          role="group"
                          aria-label={`Pick ${league.label} teams`}
                        >
                          {teams.map((t) => {
                            const on = selected.includes(t);
                            return (
                              <button
                                key={t}
                                type="button"
                                aria-pressed={on}
                                aria-label={`${on ? "Remove" : "Add"} ${t} (${league.label})`}
                                onClick={() => toggleDraftTeam(league.key, t)}
                                className={`rounded-full border px-2.5 py-1.5 text-[13px] font-semibold ${
                                  on
                                    ? "border-transparent bg-[var(--accent)] font-bold text-[var(--accent-ink)]"
                                    : "border-[var(--border)] bg-[var(--surface-alt)] text-[var(--text)]"
                                }`}
                              >
                                {t}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ));
          })()}
          {/* NO league's fixtures have ever been fetched (a new
              site before its first scan): the picker above already
              works off the fallback team lists, and this note says
              what's missing — the automatic first-load population
              fills it in, there is no manual refresh. */}
          {fixtureSets.length > 0 && fixtureSets.every((s) => !s.updatedAt) && (
            <div className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)] px-4 py-3">
              <p className="text-sm font-semibold">
                {fetchingLatest
                  ? "Fetching the latest fixtures…"
                  : "Fixtures not fetched yet — waiting for first scan"}
              </p>
              <p className="mt-0.5 text-[13px] text-[var(--dim)]">
                {fetchingLatest
                  ? "The first scan is running — next-game times appear as soon as it lands."
                  : "Team picks work now; next-game times appear once the first fixtures scan lands."}
              </p>
            </div>
          )}
          {/* No bottom button row: every league starts collapsed
              to its title bar above (tap the title to open it,
              Close inside the box to fold it back), and Save /
              Cancel live in the sticky bar at the top of the
              picker, with the picker search. */}
        </div>
      )}

      {/* My Teams — auto-categorised by league: one titled box per
          league with picks, holding that league's teams' next-game
          lines — or, when every team in the league is picked, just
          that league's next round. The boxes render in the reader's
          saved order (each box's up / down buttons), most-enjoyed
          first. With no picks yet this prompt just points at the
          picker. */}
      <div className="mt-7">
        <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">
          My Teams
        </h2>
        {lineGroups.length > 1 && (
          <p className="mt-1 text-[12px] font-semibold text-[var(--dim)]">
            Your order — use the arrows on a league to put what you enjoy most first.
          </p>
        )}
        {lineGroups.length > 0 ? (
          <div className="mt-2.5 flex flex-col gap-2.5">
            {lineGroups.map((grp, grpIdx) => (
              <section
                key={grp.key}
                aria-label={`My Teams — ${grp.label}`}
                className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]"
              >
                {/* Contained header box at the top — the SAME little
                    header box as the Standings ladders (Rik,
                    2026-12-08: "See how ladders have their own
                    little box at the top and schedule doesn't.
                    Tidy schedules so it's like ladders"): the
                    league name on its own full-width row and the
                    controls row below it both sit inside this
                    tinted, separated header compartment, and the
                    fixture list sits below the box, never flowing
                    straight out of the header. Inside the box the
                    labelled Show / Close pill sits on the left,
                    clearly separated from the gold up / down
                    circles grouped on the right, so the fold
                    control is never a tiny arrow squeezed against
                    the move arrows. */}
                <div
                  className={`bg-[var(--surface-alt)] px-4 py-3.5 ${
                    collapsedMyTeams.has(grp.key)
                      ? ""
                      : "border-b border-[var(--border)]"
                  }`}
                >
                <h3 className="text-[16px] leading-snug font-black tracking-wide break-words text-[var(--accent)] uppercase">
                  {grp.label}
                </h3>
                <div className="mt-3 flex items-center gap-2">
                  {/* Fold / unfold this league's box — the same
                      labelled Show / Close control as the Standings
                      ladders. Folding is display only and never
                      persisted — leaving the page restores every
                      box to open (the reset rule). The row is the
                      same tidy control bar as Standings (Rik,
                      2026-12-08): every control exactly h-9 / 36px
                      tall — the global button min-height, so the
                      up / down buttons stay true circles instead
                      of stretching into tall ovals — on one centre
                      line with even 8px spacing. */}
                  <button
                    type="button"
                    aria-expanded={!collapsedMyTeams.has(grp.key)}
                    aria-label={
                      collapsedMyTeams.has(grp.key)
                        ? `Show ${grp.label} in My Teams`
                        : `Close ${grp.label} in My Teams`
                    }
                    onClick={() => toggleMyTeamsBox(grp.key)}
                    className="inline-flex h-9 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 text-[12px] font-bold whitespace-nowrap text-[var(--text)]"
                  >
                    {collapsedMyTeams.has(grp.key) ? "Show ⌄" : "Close ⌃"}
                  </button>
                  <div className="ml-auto flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      aria-label={`Move ${grp.label} up in My Teams`}
                      disabled={grpIdx === 0}
                      onClick={() => moveMyTeamsGroup(grp.key, -1)}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#d9b877] text-[14px] font-black text-[#0e0e0e] disabled:opacity-35"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      aria-label={`Move ${grp.label} down in My Teams`}
                      disabled={grpIdx === lineGroups.length - 1}
                      onClick={() => moveMyTeamsGroup(grp.key, 1)}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#d9b877] text-[14px] font-black text-[#0e0e0e] disabled:opacity-35"
                    >
                      ↓
                    </button>
                  </div>
                </div>
                </div>
                {/* Fixture list below the header box — in the
                    card body, separated from the header box by
                    its bottom border, exactly as the ladder
                    table sits below the Standings header box. */}
                {!collapsedMyTeams.has(grp.key) && (
                <div className="expand-fade px-3 py-3">
                {grp.mode === "teams" ? (
                  <ul className="divide-y divide-[var(--border)]">
                    {grp.lines.map((line) => (
                      <li
                        key={line.lineKey}
                        className="py-1.5 text-[13px] leading-snug font-semibold break-words"
                      >
                        <span>{line.matchup}</span>
                        {line.when ? (
                          <>
                            {" — "}
                            <span className="whitespace-nowrap text-[12px] font-semibold text-[var(--dim)]">
                              {line.when}
                            </span>
                          </>
                        ) : null}
                        {line.status ? <span>{` — ${line.status}`}</span> : null}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="mt-0.5">
                    {grp.note ? (
                      <>
                        <p className="text-[11px] font-semibold text-[var(--dim)]">
                          Every team picked — next round
                        </p>
                        <p className="py-1.5 text-[13px] font-semibold">{grp.note}</p>
                      </>
                    ) : (
                      grp.fixtureGroups.map((fg) => (
                        <div key={fg.label}>
                          <p className="text-[11px] font-semibold text-[var(--dim)]">
                            Every team picked — next round · {fg.label}
                          </p>
                          <ul className="mt-0.5 divide-y divide-[var(--border)]">
                            {fg.games.map((game, gi) => (
                              <li
                                key={`${game.homeTeam}::${game.awayTeam}::${game.startUtc}::${gi}`}
                                className="flex items-baseline gap-2 py-1 text-[13px] leading-snug font-semibold"
                              >
                                <span className="min-w-0 flex-1 break-words">
                                  {game.homeTeam}{" "}
                                  <span className="font-semibold text-[var(--dim)]">v</span>{" "}
                                  {game.awayTeam}
                                </span>
                                <span className="ml-auto shrink-0 text-[11px] font-semibold whitespace-nowrap text-[var(--dim)]">
                                  {homeGameWhenLabel(game.startUtc)}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ))
                    )}
                  </div>
                )}
                </div>
                )}
              </section>
            ))}
          </div>
        ) : (
          <p className="mt-2 text-base font-semibold text-[var(--dim)]">
            Pick teams to highlight your games
          </p>
        )}
      </div>
    </div>
  );
}

function FixtureGameRow({ game, highlight }: { game: FixtureGame; highlight?: boolean }) {
  return (
    <div
      className={`border-b border-[var(--border)] px-3.5 py-2.5 last:border-b-0 ${
        highlight ? "bg-[var(--surface-alt)]" : ""
      }`}
    >
      <p className="text-[14px] leading-snug font-bold">
        {game.homeTeam} <span className="font-semibold text-[var(--dim)]">v</span> {game.awayTeam}
        {highlight && (
          <span className="ml-2 rounded-full bg-[var(--accent)] px-2 py-0.5 align-middle text-[9px] font-black tracking-widest text-[var(--accent-ink)] uppercase">
            Your team
          </span>
        )}
      </p>
      <p className="mt-0.5 text-[12px] text-[var(--dim)]">
        {fixtureWhenLabel(game.startUtc)}
        {game.venue ? ` · ${game.venue}` : ""}
      </p>
      {game.played && game.homeScore && game.awayScore ? (
        <p className="mt-0.5 text-[12px] font-bold text-[var(--accent)]">
          {game.homeTeam} {game.homeScore} — {game.awayTeam} {game.awayScore}
        </p>
      ) : game.played && game.resultText ? (
        <p className="mt-0.5 text-[12px] font-bold text-[var(--accent)]">{game.resultText}</p>
      ) : null}
    </div>
  );
}

function FixtureGroupList({ games }: { games: FixtureGame[] }) {
  return (
    <div className="flex flex-col gap-4">
      {groupFixtureGames(games).map((group) => (
        <div key={group.label}>
          <h3 className="text-[12px] font-black tracking-[0.14em] text-[var(--dim)] uppercase">{group.label}</h3>
          <div className="mt-1.5 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
            {group.games.map((g) => (
              <FixtureGameRow key={g.id} game={g} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function FixturesView({
  sets,
  loading,
  error,
  onRetry,
  focusKey,
  onFocus,
  onBack,
  backLabel,
  stickyTop,
}: {
  sets: FixtureSet[];
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  focusKey: string | null;
  onFocus: (key: string | null) => void;
  onBack?: () => void;
  backLabel?: string;
  stickyTop?: number;
}) {
  const selected = focusKey ? sets.find((s) => s.key === focusKey) : undefined;

  /* Full Schedule navigation stays INSIDE Full Schedule (Rik,
     2026-12-08 fix log): opening a league from the list remembers
     the list's scroll position, and the league detail's Back goes
     to the Full Schedule list — never out to "[Sport] News", which
     is where the shared detail-view Back stack used to send it. */
  const listScrollRef = useRef<number | null>(null);
  const openLeague = (key: string) => {
    listScrollRef.current = window.scrollY;
    onFocus(key);
  };
  const backToList = () => onFocus(null);
  useEffect(() => {
    if (selected || listScrollRef.current === null) return;
    const y = listScrollRef.current;
    listScrollRef.current = null;
    const raf = window.requestAnimationFrame(() => window.scrollTo(0, y));
    return () => window.cancelAnimationFrame(raf);
  }, [selected]);

  if (selected) {
    const hasGames = selected.upcoming.length > 0 || selected.results.length > 0;
    return (
      <div>
        {onBack && (
          <StickyBackBar label="Back to Full Schedule" onBack={backToList} stickyTop={stickyTop} />
        )}
        <button
          type="button"
          aria-label="Back to all fixtures"
          onClick={backToList}
          className="mt-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-semibold"
        >
          ← All fixtures
        </button>
        <h1 className="mt-4 text-2xl font-black tracking-wide text-[var(--accent)] uppercase">
          {selected.label}
        </h1>
        <p className="mt-1 text-[13px] text-[var(--dim)]">{updatedAgoLabel(selected.updatedAt)}</p>

        {!hasGames ? (
          <div className="mt-6 rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)] px-5 py-10 text-center">
            {selected.updatedAt === null ? (
              <>
                <p className="text-lg font-black tracking-wide uppercase">
                  Fixtures not fetched yet
                </p>
                <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-[var(--dim)]">
                  Waiting for the first scan — fixtures update on Tuesday and Friday at 6am Adelaide.
                </p>
              </>
            ) : OUT_OF_SEASON_KEYS.has(selected.key) ? (
              <>
                <p className="text-lg font-black tracking-wide uppercase">
                  No fixtures — out of season
                </p>
                <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-[var(--dim)]">
                  This competition is out of season. Its fixtures appear here when the next edition is scheduled.
                </p>
              </>
            ) : (
              <>
                <p className="text-lg font-black tracking-wide uppercase">
                  No games scheduled right now
                </p>
                <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-[var(--dim)]">
                  This league has no upcoming games or results in the current cache.
                </p>
              </>
            )}
          </div>
        ) : (
          <>
            {selected.upcoming.length > 0 && (
              <section aria-label={`${selected.label} upcoming games`} className="mt-5">
                <h2 className="text-[15px] font-black tracking-[0.14em] text-[var(--accent)] uppercase">Upcoming</h2>
                <div className="mt-2.5">
                  <FixtureGroupList games={selected.upcoming} />
                </div>
              </section>
            )}
            {selected.results.length > 0 && (
              <section aria-label={`${selected.label} results`} className="mt-6">
                <h2 className="text-[15px] font-black tracking-[0.14em] text-[var(--accent)] uppercase">Results</h2>
                <div className="mt-2.5">
                  <FixtureGroupList games={selected.results} />
                </div>
              </section>
            )}
          </>
        )}
      </div>
    );
  }

  return (
    <div>
      {onBack && <StickyBackBar label={backLabel ?? "Back to News"} onBack={onBack} stickyTop={stickyTop} />}
      <h1 className="pt-1 text-2xl font-black tracking-wide uppercase">
        Fixtures
      </h1>
      {loading && sets.length === 0 ? (
        <p className="py-16 text-center text-[var(--dim)]">Loading the fixtures…</p>
      ) : error && sets.length === 0 ? (
        <div className="py-16 text-center">
          <p className="font-semibold">The fixtures didn't load.</p>
          <button
            type="button"
            aria-label="Retry loading the fixtures"
            onClick={onRetry}
            className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 font-semibold text-[var(--accent-ink)]"
          >
            Try again
          </button>
        </div>
      ) : (
        /* Grouped by sport family, leagues alphabetical inside
           each group, exactly like the standings list. */
        <div className="mt-4 flex flex-col gap-5">
          {SPORT_GROUPS.map((g) => {
            const groupSets = g.leagues
              .map((l) => sets.find((x) => x.key === l.key))
              .filter((x): x is FixtureSet => !!x);
            if (groupSets.length === 0) return null;
            return (
              <section key={g.id} aria-label={`${g.label} fixtures`}>
                <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--accent)] uppercase">
                  {g.label}
                </h2>
                <div className="mt-2 flex flex-col gap-3">
                  {groupSets.map((set) => (
                    <div key={set.key} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5">
                      <button
                        type="button"
                        aria-label={`Open the full fixtures: ${set.label}`}
                        onClick={() => openLeague(set.key)}
                        className="block w-full text-left"
                      >
                        <span className="flex items-start justify-between gap-3">
                          <span className="min-w-0 flex-1 text-[16px] leading-snug font-black tracking-wide break-words text-[var(--accent)] uppercase">
                            {set.label}
                          </span>
                          <span aria-hidden className="shrink-0 text-[var(--accent)]">
                            →
                          </span>
                        </span>
                      </button>
                      <p className="mt-1 text-[12px] text-[var(--dim)]">
                        {updatedAgoLabel(set.updatedAt)}
                        {set.upcoming.length > 0
                          ? ` · ${set.upcoming.length} upcoming`
                          : set.results.length > 0
                            ? " · season complete"
                            : OUT_OF_SEASON_KEYS.has(set.key) && set.updatedAt
                              ? " · out of season"
                              : ""}
                        {set.results.length > 0 ? ` · ${set.results.length} results` : ""}
                      </p>
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Podcasts view — the home of every free podcast in the app, reached  */
/* from the Listen (headphones) button in the header. Episodes play   */
/* in-app from each show's own feed. ChipKickMedia is not affiliated  */
/* with any show —                                                     */
/* all credit and subscriptions go to the creators themselves.        */
/* ------------------------------------------------------------------ */

/* Shows list A–Z within each section. A leading "The" is ignored
   for ordering, so "The Sash" files under S where readers look. */
function byShowName(a: PodcastShow, b: PodcastShow): number {
  const key = (name: string) => name.replace(/^the\s+/i, "");
  return key(a.name).localeCompare(key(b.name), "en-AU", { sensitivity: "base" });
}

/* ------------------------------------------------------------------ */
/* Listen — live radio (ABC Sport), podcasts and official           */
/* highlights in one tab. The Live card sits on top, the podcasts   */
/* below it exactly as they were, and the Watch row underneath.     */
/* Radio is ABC Sport ONLY, streamed direct from the ABC to the     */
/* listener's device through the one shared mini player — the app   */
/* never hosts, records or caches it, and starting a podcast stops  */
/* the radio (and the other way round) because both ride the same   */
/* player. The card never claims ABC will broadcast a particular    */
/* match: its "next fixture" line comes from the app's own cached   */
/* fixtures for the reader's selected sports and says so.           */
/* ------------------------------------------------------------------ */

function LiveRadioCard({
  station,
  playing,
  error,
  onPlayToggle,
  nextFixture,
}: {
  station: RadioStation;
  playing: boolean;
  /* A stream error for this station, if the last play attempt failed. */
  error: boolean;
  onPlayToggle: () => void;
  /* The next fixture across the reader's selected sports, from
     the fixtures cache — leagueLabel "BBL" (rendered in gold) and
     rest "Strikers v Heat, Fri 12 Dec, 7:15 pm". */
  nextFixture: { leagueLabel: string; rest: string } | null;
}) {
  return (
    <section aria-label="Live radio — ABC Sport" className="pt-3">
      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-4">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            {playing ? (
              <>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-red-600 px-2 py-0.5 text-[9px] font-black tracking-widest text-white uppercase">
                  <span aria-hidden className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
                  Live
                </span>
                <p className="mt-2 text-lg leading-tight font-black tracking-wide uppercase">
                  ABC Sport — Live Now
                </p>
              </>
            ) : (
              <p className="text-lg leading-tight font-black tracking-wide uppercase">ABC Sport</p>
            )}
            {error ? (
              <p role="alert" className="mt-1 text-sm font-semibold text-red-300">
                Couldn&rsquo;t play — stream unavailable. Tap play to try again.
              </p>
            ) : playing ? (
              <p className="mt-1 text-sm text-[var(--dim)]">{station.covers}</p>
            ) : nextFixture ? (
              <>
                <p className="mt-1 text-sm">
                  Next fixture:{" "}
                  <span className="font-black text-[var(--accent)]">{nextFixture.leagueLabel}</span>
                  {" — "}
                  {nextFixture.rest}
                </p>
                <p className="mt-0.5 text-[12px] leading-snug text-[var(--dim)]">
                  What ABC Sport broadcasts live varies — that&rsquo;s the next fixture in your
                  sports, not a confirmed ABC broadcast.
                </p>
              </>
            ) : (
              <p className="mt-1 text-sm text-[var(--dim)]">{station.covers}</p>
            )}
            <p className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
              <a
                href={station.websiteUrl}
                target="_blank"
                rel="noreferrer"
                aria-label="Check the ABC Sport schedule on the ABC website (opens in a new tab)"
                className="font-bold text-[var(--accent)] underline underline-offset-4"
              >
                Check ABC schedule ↗
              </a>
              <span className="text-[var(--dim)]">Streams direct from the ABC to your device.</span>
            </p>
          </div>
          <button
            type="button"
            aria-label={playing ? `Pause ${station.name}` : `Play ${station.name} — live radio`}
            onClick={onPlayToggle}
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)]"
          >
            {playing ? <PauseIcon /> : <PlayIcon />}
          </button>
        </div>
      </div>
    </section>
  );
}

/* Watch — official highlights, link-out only. A card is the
   publisher's own headline, source and link in the news-card style;
   nothing is hosted, embedded or thumbnailed here. Only the
   reader's selected leagues appear, and a league with no current
   highlights says so plainly — no link is ever invented. */
function WatchSection({ selectedKeys }: { selectedKeys: string[] }) {
  const highlightsQuery = useQuery({
    queryKey: ["highlights"],
    queryFn: () => api.getHighlights({}),
    staleTime: 10 * 60 * 1000,
  });
  const sports = highlightsQuery.data?.sports ?? [];
  return (
    <section aria-label="Watch — official highlights" className="mt-10">
      <h2 className="text-[13px] font-black tracking-[0.16em] uppercase">
        Watch — Official Highlights
      </h2>
      <div className="mt-3 flex flex-col gap-5">
        {SPORT_GROUPS.flatMap((group) =>
          group.leagues
            .filter((league) => selectedKeys.includes(league.key))
            .map((league) => {
              const items = sports.find((s) => s.key === league.key)?.items ?? [];
              return (
                <div key={league.key}>
                  <h3 className="text-[11px] font-black tracking-[0.14em] text-[var(--accent)] uppercase">
                    {league.label}
                  </h3>
                  {highlightsQuery.isPending ? (
                    <p className="mt-1.5 text-sm text-[var(--dim)]">Loading highlights…</p>
                  ) : highlightsQuery.isError ? (
                    <p className="mt-1.5 text-sm text-[var(--dim)]">No highlights right now</p>
                  ) : items.length === 0 ? (
                    <p className="mt-1.5 text-sm text-[var(--dim)]">No highlights right now</p>
                  ) : (
                    <div className="mt-2 flex flex-col gap-2.5">
                      {items.map((item) => (
                        <a
                          key={item.url}
                          href={item.url}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={`Watch highlights on ${item.sourceName}: ${item.headline} (opens in a new tab)`}
                          className="block rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-3"
                        >
                          <span className="block text-[15px] leading-snug font-black tracking-wide uppercase">
                            {item.headline}
                          </span>
                          <span className="mt-1 block text-[12px] text-[var(--dim)]">
                            via {item.sourceName} ·{" "}
                            <span className="text-[var(--accent)]">{newsAgoLabel(item.publishedAt)}</span>
                          </span>
                          <span className="mt-2 inline-block text-[12px] font-bold text-[var(--accent)]">
                            Watch →
                          </span>
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              );
            }),
        )}
      </div>
    </section>
  );
}

function ListenView({
  station,
  radioPlaying,
  radioError,
  onPlayRadio,
  nextFixture,
  player,
  highlightNew,
  focusShowId,
  onSearchFocusChange,
  stickyTop,
  selectedKeys,
}: {
  station: RadioStation | null;
  radioPlaying: boolean;
  radioError: boolean;
  onPlayRadio: (station: RadioStation) => void;
  nextFixture: { leagueLabel: string; rest: string } | null;
  player: PlayerControls;
  highlightNew: Record<string, string>;
  focusShowId: string | null;
  onSearchFocusChange: (focused: boolean) => void;
  stickyTop: number;
  selectedKeys: string[];
}) {
  return (
    <div>
      {station && (
        <LiveRadioCard
          station={station}
          playing={radioPlaying}
          error={radioError}
          onPlayToggle={() => onPlayRadio(station)}
          nextFixture={nextFixture}
        />
      )}
      <div className="mt-6">
        <PodcastsView
          player={player}
          highlightNew={highlightNew}
          focusShowId={focusShowId}
          onSearchFocusChange={onSearchFocusChange}
          stickyTop={stickyTop}
        />
      </div>
      <WatchSection selectedKeys={selectedKeys} />
    </div>
  );
}

function PodcastsView({
  player,
  highlightNew,
  focusShowId,
  onSearchFocusChange,
  stickyTop,
}: {
  player: PlayerControls;
  highlightNew: Record<string, string>;
  focusShowId: string | null;
  onSearchFocusChange: (focused: boolean) => void;
  /* The header pill's height — the search + tabs stick flush
     underneath it, never sliding behind it. */
  stickyTop: number;
}) {
  const [query, setQuery] = useState("");
  /* AFL is open by default on first visit so the shelf is never
     empty. Tapping the active tab again folds the shelf away.
     Search filters within the selected tab only, and every result
     card carries its sport tag. */
  const [sportTab, setSportTab] = useState<PodcastSportId | null>("afl");
  /* Same gentle crossfade as the main tabs: the current shelf
     fades out briefly (~110ms) before the new sport's shelf fades
     in via .content-fade. Latest tap wins; reduced motion switches
     instantly. */
  const [tabFading, setTabFading] = useState(false);
  const pendingTabRef = useRef<{ value: PodcastSportId | null } | null>(null);
  const tabFadeTimerRef = useRef<number | null>(null);
  const pickSportTab = (next: PodcastSportId | null) => {
    try {
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        setSportTab(next);
        return;
      }
    } catch {
      /* fall through to the fade */
    }
    pendingTabRef.current = { value: next };
    if (tabFadeTimerRef.current !== null) return;
    setTabFading(true);
    tabFadeTimerRef.current = window.setTimeout(() => {
      tabFadeTimerRef.current = null;
      const pending = pendingTabRef.current;
      pendingTabRef.current = null;
      setTabFading(false);
      if (pending) setSportTab(pending.value);
    }, 110);
  };
  /* Sport tab switch = top, always (same override as the Home
     pills): switching to a different sport's shelf scrolls to
     the very top of that tab — the previous tab's scroll position
     is never carried over. The first render is skipped (the view
     has just opened where its navigation put it); every later tab
     change scrolls immediately and again after the new shelf has
     rendered, so late layout settling can't carry the old position
     back. Folding the shelf away (tapping the active tab) leaves
     the scroll alone. */
  const firstTabRenderRef = useRef(true);
  useEffect(() => {
    if (firstTabRenderRef.current) {
      firstTabRenderRef.current = false;
      return;
    }
    if (sportTab === null) return;
    scrollWindowToTop();
    const raf = window.requestAnimationFrame(() => scrollWindowToTop());
    const timer = window.setTimeout(scrollWindowToTop, 80);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [sportTab]);
  const q = query.trim().toLowerCase();
  const matches = (show: PodcastShow, groupLabel: string) =>
    !q ||
    [show.name, show.category, show.creator, show.blurb, groupLabel]
      .join(" ")
      .toLowerCase()
      .includes(q);
  const groups = PODCAST_GROUPS.map((group) => ({
    ...group,
    shows: PODCAST_SHOWS.filter(
      (show) => sportTab !== null && (show.sport ?? "afl") === sportTab && show.group === group.id && matches(show, group.label),
    ).sort(byShowName),
  })).filter((group) => group.shows.length > 0);
  const matchCount = groups.reduce((n, group) => n + group.shows.length, 0);
  /* Shows behind the selected tab before the search filter — zero
     means the tab has nothing behind it yet. */
  const tabShowCount =
    sportTab === null ? 0 : PODCAST_SHOWS.filter((show) => (show.sport ?? "afl") === sportTab).length;
  const selectedTabLabel = PODCAST_SPORT_TABS.find((tab) => tab.id === sportTab)?.label ?? "";

  return (
    <div>
      {/* Search + sport tabs stick directly below the header pill and
          stay put while the shelf scrolls underneath — the header
          keeps the higher z-index, and this bar's solid background
          (stretched across the main column's side padding) means no
          podcast card ever shows through or gets cut off behind the
          header. No big "Podcasts" title: the footer button the
          reader tapped already says where they are. */}
      <div
        className="sticky z-20 -mx-4 bg-[var(--bg)] px-4 pt-4 pb-3"
        style={{ top: stickyTop }}
      >
      <div className="relative">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-3.5 h-4.5 w-4.5 -translate-y-1/2 text-[var(--dim)]"
        >
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.8-3.8" strokeLinecap="round" />
        </svg>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => onSearchFocusChange(true)}
          onBlur={() => onSearchFocusChange(false)}
          placeholder="Search by show, club or topic…"
          aria-label="Search podcasts by name, club or topic"
          className="w-full rounded-full border border-[var(--border)] bg-[var(--surface)] py-2.5 pr-10 pl-10 text-sm text-[var(--text)] placeholder:text-[var(--dim)] focus:border-[var(--gold-deep)] focus:outline-none"
        />
        {query && (
          <button
            type="button"
            aria-label="Clear podcast search"
            onClick={() => setQuery("")}
            className="absolute top-1/2 right-2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-[var(--dim)]"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="h-3.5 w-3.5">
              <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
            </svg>
          </button>
        )}
      </div>
      {/* Sport tabs — every show lives behind its sport's tab, so the
          shelf stays tidy as more sports are added. Nothing is
          selected until the reader taps one. */}
      <div role="tablist" aria-label="Podcast sports" className="mt-3 flex flex-wrap gap-2">
        {PODCAST_SPORT_TABS.map((tab) => {
          const count = PODCAST_SHOWS.filter((show) => (show.sport ?? "afl") === tab.id).length;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={sportTab === tab.id}
              aria-label={`${tab.label} podcasts — ${count} shows`}
              onClick={() => pickSportTab(sportTab === tab.id ? null : tab.id)}
              className={`rounded-full px-4 py-1.5 text-sm font-bold ${
                sportTab === tab.id
                  ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                  : "border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"
              }`}
            >
              {tab.label} <span className="text-[11px] font-black">({count})</span>
            </button>
          );
        })}
      </div>
      </div>
      <div key={sportTab ?? "none"} className={tabFading ? "content-fade-out" : "content-fade"}>
      {sportTab === null ? (
        <p className="py-10 text-center text-sm text-[var(--dim)]">Pick a sport above to browse its podcasts.</p>
      ) : tabShowCount === 0 ? (
        <div className="mt-6 rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)] px-5 py-10 text-center">
          <p className="text-lg font-bold" style={{ fontFamily: "var(--font-serif)" }}>
            {selectedTabLabel} podcasts coming soon
          </p>
          <p className="mx-auto mt-1.5 max-w-sm text-sm leading-relaxed text-[var(--dim)]">
            Free, independent {selectedTabLabel} shows will live behind this tab — nothing here yet.
          </p>
        </div>
      ) : q && matchCount === 0 ? (
        <p className="py-10 text-center text-sm text-[var(--dim)]">
          No podcasts match “{query.trim()}”.
          <button
            type="button"
            onClick={() => setQuery("")}
            className="mt-2 block w-full text-[13px] font-bold text-[var(--accent)] underline underline-offset-4"
          >
            Clear search
          </button>
        </p>
      ) : (
        groups.map((group) => (
          <section key={group.id} className="mt-6">
            <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">{group.label}</h2>
            <div className="mt-1 divide-y divide-[var(--border)]">
              {group.shows.map((show) => (
                <PodcastShowCard
                  key={show.id}
                  show={show}
                  player={player}
                  newEpisodeId={highlightNew[show.id] ?? null}
                  autoExpand={focusShowId === show.id}
                />
              ))}
            </div>
          </section>
        ))
      )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Podcast shows — the 5 most recent episodes fetched from the show's  */
/* own RSS feed and played in the shared player; the full back         */
/* catalogue stays on the show's own Apple Podcasts page, linked as    */
/* "View full library". Creators keep the                              */
/* credit and the subscribe relationship.                              */
/* ------------------------------------------------------------------ */

type PodcastEpisode = ApiResponse<typeof api, "getPodcastEpisodes">["episodes"][number];

function episodeTrack(show: PodcastShow, ep: PodcastEpisode): Track {
  return {
    id: `ep-${show.id}-${ep.id}`,
    title: ep.title,
    subtitle: `${show.name} · by ${show.creator}`,
    audioSrc: ep.audioUrl,
    durationSecs: ep.durationSecs ?? 0,
  };
}

function PodcastShowCard({
  show,
  player,
  newEpisodeId = null,
  autoExpand = false,
}: {
  show: PodcastShow;
  player: PlayerControls;
  newEpisodeId?: string | null;
  autoExpand?: boolean;
}) {
  const [expanded, setExpanded] = useState(autoExpand);
  const query = useQuery({
    queryKey: ["podcast-episodes", show.id],
    queryFn: () => api.getPodcastEpisodes({ showId: show.id, limit: 5 }),
    enabled: expanded,
    staleTime: 10 * 60 * 1000,
  });
  /* A stalled episode feed must not sit on "Loading episodes…"
     forever — after 10 seconds it drops to the same error state
     as a failed feed, with its Try again. */
  const episodesStuck = usePendingTimeout(query.isPending, 10000);
  const episodes = query.data?.episodes ?? [];
  const queue = episodes.map((ep) => episodeTrack(show, ep));
  const regionId = `podcast-episodes-${show.id}`;
  /* Every card names its sport (search results included) and shows
     the weekly-check line: shows are re-checked weekly and dropped
     if they go quiet for over 6 months. The date is the day this
     device last loaded the shelf — feeds are fetched live. */
  const sportLabel = PODCAST_SPORT_TABS.find((tab) => tab.id === (show.sport ?? "afl"))?.label ?? "AFL";
  const lastCheckedLabel = new Intl.DateTimeFormat("en-AU", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Australia/Melbourne",
  }).format(new Date());

  return (
    <article className="py-3.5">
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[var(--gold-deep)] bg-[var(--surface-alt)] text-[var(--accent)]"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
            <path d="M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3Z" />
            <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" strokeLinecap="round" />
          </svg>
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 text-[10px] font-black tracking-widest text-[var(--accent)] uppercase">
            <span className="rounded border border-[var(--gold-deep)] px-1.5 py-0.5 text-[var(--accent)]">{sportLabel}</span>
            {show.category}
            {newEpisodeId && (
              <span className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-[9px] font-black tracking-normal text-[var(--accent-ink)] uppercase">
                New episode
              </span>
            )}
          </p>
          <p className="mt-0.5 text-[16px] leading-snug font-black" style={{ fontFamily: "var(--font-serif)" }}>
            {show.name}
          </p>
          <p className="mt-0.5 text-[12px] font-bold text-[var(--text)]">by {show.creator}</p>
          <p className="mt-0.5 line-clamp-2 text-[13px] leading-relaxed text-[var(--dim)]">{show.blurb}</p>
          <p className="mt-1 text-[11px] font-semibold text-[var(--dim)]">
            Updated weekly · Last checked {lastCheckedLabel}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-label={expanded ? `Hide episodes of ${show.name}` : `Show the 5 most recent episodes of ${show.name}`}
              aria-expanded={expanded}
              aria-controls={regionId}
              onClick={() => setExpanded((v) => !v)}
              className="rounded-full border border-[var(--gold-deep)] bg-[var(--surface-alt)] px-3 py-1.5 text-xs font-bold text-[var(--accent)]"
            >
              {expanded ? "Hide episodes ⌃" : "Latest 5 episodes ⌄"}
            </button>
            <a
              href={show.subscribeUrl}
              target="_blank"
              rel="noreferrer"
              aria-label={`Subscribe to ${show.name} by ${show.creator} on Apple Podcasts (opens in a new tab)`}
              className="rounded-full bg-[var(--accent)] px-3 py-1.5 text-xs font-black text-[var(--accent-ink)]"
            >
              Subscribe
            </a>
            {show.homeUrl && (
              <a
                href={show.homeUrl}
                target="_blank"
                rel="noreferrer"
                aria-label={`Visit the home of ${show.name} (opens in a new tab)`}
                className="text-xs font-bold text-[var(--dim)] underline underline-offset-4"
              >
                Show home ↗
              </a>
            )}
          </div>
        </div>
      </div>

      {expanded && (
        <div id={regionId} className="expand-fade mt-3 ml-[56px]">
          {/* Show detail Back — folds the episode list back to the
              Podcasts shelf, exactly where the reader was. */}
          <button
            type="button"
            aria-label={`Back to Podcasts — close ${show.name}`}
            onClick={() => setExpanded(false)}
            className="mb-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-1.5 text-[12px] font-bold text-[var(--accent)]"
          >
            ← Back to Podcasts
          </button>
          {query.isPending && !episodesStuck ? (
            <p className="py-3 text-sm text-[var(--dim)]">Loading episodes…</p>
          ) : query.isError || episodesStuck ? (
            <div className="py-2">
              <p className="text-sm text-[var(--dim)]">The feed didn't load.</p>
              <button
                type="button"
                aria-label={`Retry loading episodes of ${show.name}`}
                onClick={() => query.refetch()}
                className="mt-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-bold"
              >
                Try again
              </button>
            </div>
          ) : episodes.length === 0 ? (
            <p className="py-2 text-sm text-[var(--dim)]">No episodes available.</p>
          ) : (
            <>
            <div className="divide-y divide-[var(--border)]">
              {episodes.map((ep) => {
                const track = episodeTrack(show, ep);
                const isCurrent = player.currentTrack?.id === track.id;
                const isCurrentPlaying = isCurrent && player.isPlaying;
                return (
                  <div key={ep.id} className={`flex items-start gap-3 py-3 ${isCurrent ? "rounded-lg bg-[var(--surface)] px-2" : ""}`}>
                    <button
                      type="button"
                      aria-label={
                        isCurrentPlaying
                          ? `Pause episode: ${ep.title}`
                          : isCurrent
                            ? `Resume episode: ${ep.title}`
                            : `Play episode: ${ep.title} from ${show.name}`
                      }
                      aria-pressed={isCurrentPlaying}
                      onClick={() => player.onPlayEpisode(track, queue)}
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
                        isCurrent
                          ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                          : "border border-[var(--gold-deep)] bg-[var(--surface-alt)] text-[var(--accent)]"
                      }`}
                    >
                      {isCurrentPlaying ? <PauseIcon /> : <PlayIcon />}
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-x-2">
                        {newEpisodeId === ep.id && (
                          <span className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-[9px] font-black text-[var(--accent-ink)] uppercase">
                            New
                          </span>
                        )}
                        {ep.publishedLabel && (
                          <span className="text-[11px] font-semibold text-[var(--dim)]">{ep.publishedLabel}</span>
                        )}
                        {ep.durationLabel && (
                          <span className="text-[11px] font-semibold text-[var(--dim)]">· {ep.durationLabel}</span>
                        )}
                        {isCurrent && (
                          <span className="rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-[10px] font-bold text-[var(--accent)]">
                            {player.isPlaying ? "Playing now" : "Paused"}
                          </span>
                        )}
                      </p>
                      <p className="mt-0.5 text-[15px] leading-snug font-bold">{ep.title}</p>
                      {ep.summary && (
                        <p className="mt-0.5 line-clamp-2 text-[13px] leading-relaxed text-[var(--dim)]">{ep.summary}</p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="border-t border-[var(--border)] pt-3 pb-1 text-[13px] leading-relaxed text-[var(--dim)]">
              Showing the 5 most recent episodes.{" "}
              <a
                href={show.subscribeUrl}
                target="_blank"
                rel="noreferrer"
                aria-label={`See all episodes of ${show.name} by ${show.creator} — view the full library on Apple Podcasts (opens in a new tab)`}
                className="font-bold text-[var(--accent)] underline underline-offset-4"
              >
                View full library ↗
              </a>
            </p>
            </>
          )}
        </div>
      )}
    </article>
  );
}
