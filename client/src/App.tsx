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

/* ------------------------------------------------------------------ */
/* Sport pills — AFL / AFLW / BBL / EPL, in one non-scrolling    */
/* under the header, shared by Home and Play. AFL is the default;     */
/* the last pill picked is remembered on this device (localStorage)   */
/* so the app reopens on the same sport. Articles store AFL and AFLW  */
/* under the one "afl" slug, so the pills filter on the article's     */
/* sport name; BBL stories carry their own "bbl" slug. The EPL has    */
/* no ChipKickMedia articles of its own — its Home feed is the        */
/* external EPL news. Home is news only: pills, a slim Ladder row, a  */
/* slim Fixtures row, then that sport's news, newest first. The fun   */
/* content (poll, trivia, throwbacks) lives in the Play tab, behind   */
/* the same pills. A sport with no news on Home shows a "You are      */
/* caught up" panel with a button through to Play — no other sport's  */
/* stories are ever injected to fill the gap.                         */
/* ------------------------------------------------------------------ */

const FEED_PILL_STORAGE_KEY = "chipkickmedia-feed-pill-v1";
const EVERGREEN_POLL_STORAGE_KEY = "chipkickmedia-evergreen-polls-v1";

/* The active tab (view) + selected league (feed pill), saved on this
   device on every tab change and restored on load / refresh — a
   refresh keeps the reader on the tab they were on (News stays on
   News) instead of resetting to Home. Only the tab and the league
   are stored; an open article is not restored. */
const TAB_STORAGE_KEY = "chipkickmedia-active-tab-v1";
const KNOWN_VIEWS: ReadonlySet<string> = new Set([
  "home",
  "top-news",
  "podcasts",
  "play",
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
      if (typeof v === "string" && (KNOWN_VIEWS.has(v) || sportBySlug(v))) return v;
    }
  } catch {
    /* fall through to Home */
  }
  return "home";
}

const FEED_PILLS = [
  { id: "afl", label: "AFL", feedTitle: "AFL" },
  { id: "aflw", label: "AFLW", feedTitle: "AFLW" },
  { id: "bbl", label: "BBL", feedTitle: "BBL — Summer Cover" },
  { id: "epl", label: "EPL", feedTitle: "EPL" },
] as const;

type FeedPillId = (typeof FEED_PILLS)[number]["id"];

function articleMatchesPill(article: Article, pill: FeedPillId): boolean {
  if (pill === "afl") return article.sport === "AFL";
  if (pill === "aflw") return article.sport === "AFLW";
  if (pill === "epl") return false;
  return article.sport === "BBL" || article.sportSlug === "bbl";
}

/* The Play tab's content per sport — one poll, one trivia question
   and the current throwback, plus an archive of older throwbacks.
   Every fact comes from stories and ladders already verified in
   this app. Scores appear only here (behind the Play tab) and in
   article detail behind the Reveal scores toggle — never on Home. */
type EvergreenSet = {
  throwbackTag: string;
  throwbackTitle: string;
  throwbackBody: string;
  /* Older throwbacks, filed under the month they were archived —
     the Play archive renders them collapsed, grouped by month. */
  throwbackArchive: Array<{ tag: string; title: string; body: string; month: string }>;
  pollQuestion: string;
  pollOptions: string[];
  triviaQuestion: string;
  triviaAnswer: string;
};

const EVERGREEN: Record<FeedPillId, EvergreenSet> = {
  afl: {
    throwbackTag: "Throwback",
    throwbackTitle: "Cochrane goes No.1 — the 2026 draft's big night",
    throwbackBody:
      "The 2026 Telstra AFL Draft ran over two nights at Marvel Stadium, 19–20 November. Port Adelaide matched Essendon's bid to make Dougie Cochrane the No.1 pick — the first No.1 selection in Power history — and Sydney pinched Brisbane Academy prospect Caylen Murray at pick 9 when the Lions couldn't match.",
    throwbackArchive: [
      {
        tag: "Throwback",
        title: "Walker follows his father — pick 3, 2026 draft",
        month: "November 2026",
        body: "Carlton landed Cody Walker at pick 3 in the 2026 draft, matching Richmond's bid for the father-son prospect. Walker is the son of Andrew Walker, who played 202 games for the Blues.",
      },
      {
        tag: "Throwback",
        title: "Essendon's big draft night — Drever at pick 2",
        month: "November 2026",
        body: "Essendon took Ethan Drever at pick 2 in the 2026 AFL Draft and added Archie Elliott at pick 17 — two first-round selections on a night when 65 players found AFL homes.",
      },
    ],
    pollQuestion: "Who takes out the 2027 AFL premiership?",
    pollOptions: ["Fremantle", "Sydney", "Brisbane Lions", "Hawthorn"],
    triviaQuestion: "Who was taken with pick No.1 in the 2026 AFL Draft?",
    triviaAnswer: "Dougie Cochrane — Port Adelaide matched Essendon's bid to land the Central District utility at No.1.",
  },
  aflw: {
    throwbackTag: "Throwback",
    throwbackTitle: "Three-peat in the rain — the 2026 AFLW Grand Final",
    throwbackBody:
      "Friday 27 November 2026, Ikon Park: North Melbourne held off Melbourne 6.8 (44) to 2.6 (18) to become the first team in AFLW history to win three premierships in a row. Jas Garner was best on ground, and Blaithin Bogue goaled twice in the final 70 seconds to blow a six-point nail-biter out to 26.",
    throwbackArchive: [
      {
        tag: "Throwback",
        title: "Essendon's trade haul — King in, Cain out",
        month: "December 2026",
        body: "Essendon were the 2026 trade period's busiest club: Emma King arrived from North Melbourne, former skipper Steph Cain went the other way, and Lilly Baker, Brooke Barwick, Piper Window and Jas Sowden also landed at the Hangar.",
      },
      {
        tag: "Throwback",
        title: "Zippy Fish goes west",
        month: "December 2026",
        body: "Sydney's Zippy Fish — the No.5 pick in the 2024 draft and the 2025 Rising Star — joined Fremantle on a five-year deal through a four-club trade, tying her to the Dockers until the end of 2031.",
      },
    ],
    pollQuestion: "Who wins the 2027 AFLW premiership?",
    pollOptions: ["North Melbourne", "Melbourne", "Brisbane Lions", "Adelaide Crows"],
    triviaQuestion: "Which club completed the first three-peat in AFLW history in 2026?",
    triviaAnswer: "North Melbourne — premiers in 2024, 2025 and 2026, sealed with a 26-point win over Melbourne in the Grand Final.",
  },
  bbl: {
    throwbackTag: "Season preview",
    throwbackTitle: "BBL|16 is set — eight teams, all level",
    throwbackBody:
      "The Big Bash League's 16th season is about to get underway, and the ladder starts dead level: all eight clubs on zero points and a net run rate of 0.000 until the first ball is bowled. Perth Scorchers finished on top last season — the race to knock them off starts now.",
    throwbackArchive: [
      {
        tag: "Throwback",
        title: "Scorchers set the standard",
        month: "December 2026",
        body: "Perth Scorchers finished on top of the ladder in BBL|15 — the team everyone has to chase when BBL|16 gets underway.",
      },
      {
        tag: "Throwback",
        title: "44 games to a champion",
        month: "December 2026",
        body: "BBL|16 runs from 12 December 2026 to 26 January 2027: 40 home-and-away matches, then The Qualifier, The Knockout, The Challenger and The Final.",
      },
    ],
    pollQuestion: "Who lifts the BBL|16 trophy?",
    pollOptions: ["Perth Scorchers", "Sydney Sixers", "Hobart Hurricanes", "Melbourne Stars"],
    triviaQuestion: "How many teams play in the Big Bash League?",
    triviaAnswer: "Eight — the Strikers, Heat, Hurricanes, Renegades, Stars, Scorchers, Sixers and Thunder.",
  },
  epl: {
    throwbackTag: "Throwback",
    throwbackTitle: "United 3-1 Coventry — a first win for Pochettino",
    throwbackBody:
      "From the ChipKickMedia weekend wrap: Manchester United beat Coventry City 3-1 — Matheus Cunha scored twice and Bruno Fernandes added the third — in a match held up for 95 minutes, giving Mauricio Pochettino his first win in charge. On the same weekend Chelsea beat Liverpool 3-0 and Aston Villa came from 3-0 down to draw 3-3 with Crystal Palace.",
    throwbackArchive: [
      {
        tag: "Throwback",
        title: "Chelsea 3-0 Liverpool",
        month: "December 2026",
        body: "From the ChipKickMedia weekend wrap: Chelsea beat Liverpool 3-0, with goals from Moises Caicedo, Emanuel Emegha and Estevao.",
      },
      {
        tag: "Throwback",
        title: "Villa's great escape — 3-3 with Palace",
        month: "December 2026",
        body: "From the ChipKickMedia weekend wrap: Aston Villa came from 3-0 down to draw 3-3 with Crystal Palace, levelled by a 95th-minute goal in one of the weekend's wildest finishes.",
      },
    ],
    pollQuestion: "Who wins the 2026/27 Premier League?",
    pollOptions: ["Arsenal", "Manchester City", "Liverpool", "Chelsea"],
    triviaQuestion: "How many teams play in the Premier League?",
    triviaAnswer: "Twenty — and every one of them is on the EPL ladder in Standings.",
  },};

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
   result given away. Scores live only behind a tap — in Play
   throwbacks and in article detail behind Reveal scores. */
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

const PODCAST_SPORT_TABS = [
  { id: "afl", label: "AFL" },
  { id: "bbl", label: "BBL" },
  { id: "epl", label: "EPL" },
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
    sport: "epl",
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
    sport: "epl",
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
    sport: "epl",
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
    sport: "epl",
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
    sport: "epl",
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
    sport: "epl",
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
   post-render scroll (see the feedSport effect in App) so the top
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

export function App() {
  /* The app reopens on the tab the reader was last on (saved
     on-device on every tab change — see TAB_STORAGE_KEY), so a
     refresh or a relaunch keeps them on News / Fixtures / Podcasts
     rather than resetting to Home. First ever visit opens on Home
     (the team picker). */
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
  /* Set by a sport pill pick so the feedSport effect below scrolls
     to the top AFTER React has rendered the new sport — the
     post-render half of the sport-switch scroll override. */
  const pendingSportTopRef = useRef(false);
  /* True while the podcast search is focused (keyboard open). The
     floating footer pill and mini player slide out of the way so
     they never sit over the podcast cards while the reader types. */
  const [searchActive, setSearchActive] = useState(false);
  /* Home feed sport pill — AFL by default; the last pill picked is
     remembered on this device so the feed reopens on that sport,
     on whichever tab was open last (see TAB_STORAGE_KEY). */
  const [feedSport, setFeedSport] = useState<FeedPillId>(() => {
    try {
      const raw = window.localStorage.getItem(FEED_PILL_STORAGE_KEY);
      if (raw === "afl" || raw === "aflw" || raw === "bbl" || raw === "epl") return raw;
    } catch {
      /* fall through to the AFL default */
    }
    return "afl";
  });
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
  /* Pill unread dots — the last time each sport was visited, on this
     device. A pill carries a gold dot while its sport has a story
     newer than that visit; visiting the sport clears it. */
  const PILL_VISITS_KEY = "chipkickmedia-pill-visits-v1";
  const [pillVisits, setPillVisits] = useState<Record<string, number>>(() => {
    try {
      const raw = window.localStorage.getItem(PILL_VISITS_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === "object") return parsed as Record<string, number>;
    } catch {
      /* fall through to no visits recorded */
    }
    return {};
  });
  const markPillVisited = (pill: FeedPillId) => {
    const now = Date.now();
    setPillVisits((prev) => {
      const next = { ...prev, [pill]: now };
      try {
        window.localStorage.setItem(PILL_VISITS_KEY, JSON.stringify(next));
      } catch {
        /* private mode etc. — the dot just won't persist */
      }
      return next;
    });
  };
  const pickFeedSport = (pill: FeedPillId) => {
    /* Nav override: switching sport always goes to the top of the
       new sport and collapses any expanded tiles — the previous
       sport's scroll position is never kept, restored or carried
       over. The scroll happens twice by design: immediately here,
       and again from the feedSport effect once React has rendered
       the new sport's feed, because a scroll issued only before
       the render can be carried back by the layout settling. A
       pending Back-restore is also cancelled so it can never put
       the old position back after a sport switch. */
    pendingRestoreScrollRef.current = null;
    if (pill !== feedSport) {
      setExpandedIds(new Set());
    }
    pendingSportTopRef.current = true;
    scrollWindowToTop();
    setFeedSport(pill);
    markPillVisited(pill);
    try {
      window.localStorage.setItem(FEED_PILL_STORAGE_KEY, pill);
    } catch {
      /* private mode etc. — the pill just won't persist */
    }
  };
  /* Save the active tab + selected league on every change, so a
     page load / browser refresh restores exactly this tab and
     re-reads that tab's data — the reader never lands back on
     Home by accident. */
  useEffect(() => {
    try {
      window.localStorage.setItem(TAB_STORAGE_KEY, JSON.stringify({ view, feedSport }));
    } catch {
      /* private mode etc. — the tab just won't persist */
    }
  }, [view, feedSport]);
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
  /* Which ladder the Standings view opens on — set by the feed's
     standings shortcut cards; null shows the ladder list. */
  const [ladderFocus, setLadderFocus] = useState<string | null>(null);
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

  /* Manual refresh — the "Refresh now" button on Home (team
     picker), Fixtures and Standings. It runs the combined cache
     refresh (refreshAllCaches: every ladder, fixture set and news
     sport) and then re-reads the caches, so a site whose caches
     are still empty before the first scheduled scan can be filled
     on demand instead of sitting on "Not fetched yet". A failure
     is surfaced as an error line in those views — never a silent
     stuck state. On the Netlify export the same action is served
     by netlify/functions/data.js, which runs the three refresh
     functions and their Blobs writes. */
  const queryClient = useQueryClient();
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const refreshMutation = useMutation({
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
  const refreshData = () => {
    setRefreshError(null);
    refreshMutation.mutate();
  };

  /* First-load self-population — a brand-new site (empty Blobs,
     no cache written yet) must not sit on an empty feed until the
     first scheduled scan or until someone finds the Refresh now
     button. Once the three cache reads have settled, if any cache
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
  const autoRefreshSawPendingRef = useRef(false);
  useEffect(() => {
    if (!cachesSettled || !anyCacheNeverFetched || autoRefreshState !== "idle") return;
    autoRefreshSawPendingRef.current = false;
    setAutoRefreshState("running");
    refreshData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cachesSettled, anyCacheNeverFetched, autoRefreshState]);
  useEffect(() => {
    if (autoRefreshState !== "running") return;
    if (refreshMutation.isPending) {
      autoRefreshSawPendingRef.current = true;
      return;
    }
    if (autoRefreshSawPendingRef.current && cachesSettled) {
      setAutoRefreshState("done");
    }
  }, [autoRefreshState, refreshMutation.isPending, cachesSettled]);
  /* The first-load states only apply while there is genuinely
     nothing to show anywhere — once any cache has data, the normal
     per-view states take over. */
  const firstLoadLoading = allCachesNeverFetched && autoRefreshState !== "done";
  const firstLoadFailed =
    allCachesNeverFetched && autoRefreshState === "done" && !refreshMutation.isPending;
  const retryFirstLoad = () => {
    autoRefreshSawPendingRef.current = false;
    setAutoRefreshState("running");
    refreshData();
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

  /* The Home feed, filtered by the selected sport pill — that
     sport's ChipKickMedia stories plus its external news, and
     nothing else. The external items pass the spoiler filter:
     a headline carrying a scoreline or a winner hint never shows
     on Home. */
  const feedArticles = useMemo(
    () => articles.filter((a) => articleMatchesPill(a, feedSport)),
    [articles, feedSport],
  );
  const feedPill = FEED_PILLS.find((p) => p.id === feedSport) ?? FEED_PILLS[0];
  const feedLadder = ladders.find((l) => l.key === feedSport);
  const feedFixtures = fixtureSets.find((s) => s.key === feedSport);
  const feedNewsRaw = newsSports.find((s) => s.key === feedSport);
  const feedNewsItems = useMemo(
    () => (feedNewsRaw?.items ?? []).filter((item) => isSpoilerFreeHeadline(item.headline)),
    [feedNewsRaw],
  );
  const feedNews = feedNewsRaw ? { ...feedNewsRaw, items: feedNewsItems } : undefined;

  /* Sports with stories newer than the reader's last visit to that
     pill — drives the gold unread dot on the sport pills. The sport
     currently on screen never carries a dot. */
  const unreadPills = useMemo(() => {
    const latestByPill = new Map<FeedPillId, number>();
    for (const sport of newsSports) {
      for (const item of sport.items) {
        const t = new Date(item.publishedAt).getTime();
        if (Number.isNaN(t)) continue;
        const key = sport.key as FeedPillId;
        if (t > (latestByPill.get(key) ?? 0)) latestByPill.set(key, t);
      }
    }
    for (const a of articles) {
      const t = new Date(a.publishedAt).getTime();
      if (Number.isNaN(t)) continue;
      for (const pill of FEED_PILLS) {
        if (articleMatchesPill(a, pill.id) && t > (latestByPill.get(pill.id) ?? 0)) {
          latestByPill.set(pill.id, t);
        }
      }
    }
    const unread = new Set<FeedPillId>();
    for (const pill of FEED_PILLS) {
      if (pill.id === feedSport) continue;
      const latest = latestByPill.get(pill.id) ?? 0;
      if (latest > (pillVisits[pill.id] ?? 0)) unread.add(pill.id);
    }
    return unread;
  }, [newsSports, articles, pillVisits, feedSport]);

  const openArticle = openSlug
    ? articles.find((a) => a.slug === openSlug) ?? archivedArticles.find((a) => a.slug === openSlug) ?? null
    : null;

  /* Detail-view Back stack — opening a detail view (ladder, fixtures,
     archives, an article) first snapshots exactly where the reader
     was: view, open article, ladder / fixture focus and scroll
     position. Back pops the snapshot and restores all of it — same
     sport (feedSport never changes on these trips), same scroll,
     same expanded tiles (expandedIds lives in App state and is only
     cleared by a sport switch). Browser back / swipe back arrives
     as popstate and takes the same path. */
  type NavSnapshot = {
    view: string;
    openSlug: string | null;
    ladderFocus: string | null;
    fixtureFocus: string | null;
    scrollY: number;
  };
  const backStackRef = useRef<NavSnapshot[]>([]);
  const pendingRestoreScrollRef = useRef<number | null>(null);
  const saveSnapshot = () => {
    backStackRef.current.push({
      view,
      openSlug,
      ladderFocus,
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
    setLadderFocus(snap.ladderFocus);
    setFixtureFocus(snap.fixtureFocus);
    return true;
  };
  const handleBack = () => {
    if (!restoreSnapshot()) goHome();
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

  const goHome = () => goSport("home");

  const goNews = () => goSport("top-news");

  const goArchives = () => {
    if (view !== "archives") saveSnapshot();
    setView("archives");
    setOpenSlug(null);
    setMenuOpen(false);
    scrollTopSoon();
  };

  const goStandings = (ladderKey?: string) => {
    if (view !== "standings" || openSlug) saveSnapshot();
    setLadderFocus(ladderKey ?? null);
    setView("standings");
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

  const goPlay = () => {
    setView("play");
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
  }, [view, openSlug, ladderFocus, fixtureFocus]);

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

  /* Sport switch = top, always — the post-render half of the
     override. pickFeedSport scrolls immediately on the tap; this
     effect runs after React has rendered the new sport's feed and
     scrolls again (immediately, next frame, and once more shortly
     after, in case late layout growth — thumbnails, cached news —
     moved things), so the reader always lands at scroll position
     0 on the new sport, never where the previous sport left off.
     Runs on Home and Play alike: both key off feedSport. */
  useEffect(() => {
    if (!pendingSportTopRef.current) return;
    pendingSportTopRef.current = false;
    scrollWindowToTop();
    const raf = window.requestAnimationFrame(() => scrollWindowToTop());
    const timer = window.setTimeout(scrollWindowToTop, 80);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [feedSport]);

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
  const isPlay = view === "play";
  const isSupport = view === "support";
  const isAbout = view === "about";
  const isDisclosures = view === "disclosures";
  const isPrivacy = view === "privacy";
  const isTerms = view === "terms";
  const isHome = view === "home";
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
    !isPlay &&
    !isHome &&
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
      : isPlay
        ? "Play"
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
                  : isHome
                    ? "Home"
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
  const viewFadeKey = `${view}::${openSlug ?? ""}::${feedSport}`;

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
              aria-label="ChipKickMedia — Home"
              onClick={() => {
                /* Header tap = scroll to top, same as a sport
                   switch. From another view it goes Home first,
                   through the gentle crossfade. */
                if (isHome && !openArticle) scrollWindowToTop();
                else withFade(goHome);
              }}
              className="min-w-0 flex-1 px-2 text-center"
            >
              {(isHome || isNews) && !openArticle ? (
                /* The full badge wordmark lives in the header on Home
                   only; everywhere else the header carries just the
                   small ball mark. */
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
            <button
              type="button"
              aria-label={
                radioStation
                  ? radioPlaying
                    ? `Live radio — ${radioStation.name} is playing. Open the radio`
                    : `Live radio — ${radioStation.name} paused. Open the radio`
                  : "Open live radio"
              }
              onClick={() => setRadioSheetOpen(true)}
              className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface-alt)] text-[var(--accent)]"
            >
              <RadioIcon />
              {radioPlaying ? (
                <span className="absolute -top-1 -right-1 flex h-4 items-center justify-center rounded-full bg-[var(--surface)] px-0.5">
                  <RadioEqBars />
                </span>
              ) : radioStation ? (
                <span aria-hidden className="absolute top-0.5 right-0.5 h-2 w-2 rounded-full bg-red-500" />
              ) : null}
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

              {/* Standings — the AFL, AFLW, BBL and EPL ladders,
                  cached server-side and refreshed hourly. */}
              <button
                type="button"
                aria-label="Go to Standings — the AFL, AFLW, BBL and EPL ladders"
                onClick={() => goStandings()}
                className={`mt-1 flex w-full items-center justify-between rounded-lg px-3 py-3 text-left font-bold ${
                  view === "standings" ? "bg-[var(--surface-alt)]" : ""
                }`}
              >
                <span className="flex items-center gap-2">
                  <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4 text-[var(--accent)]">
                    <path d="M4 20V10M9.5 20V4M15 20v-8M20.5 20V7" strokeLinecap="round" />
                  </svg>
                  Standings
                </span>
                <span className="text-xs font-semibold text-[var(--dim)]">AFL · AFLW · BBL · EPL</span>
              </button>

              {/* Fixtures — the AFL, AFLW, BBL and EPL games
                  (upcoming first, then results), cached server-side
                  and refreshed hourly, same as the ladders. */}
              <button
                type="button"
                aria-label="Go to Fixtures — AFL, AFLW, BBL and EPL games and results"
                onClick={() => goFixtures()}
                className={`mt-1 flex w-full items-center justify-between rounded-lg px-3 py-3 text-left font-bold ${
                  view === "fixtures" ? "bg-[var(--surface-alt)]" : ""
                }`}
              >
                <span className="flex items-center gap-2">
                  <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4 text-[var(--accent)]">
                    <rect x="4" y="5.5" width="16" height="15" rx="2" />
                    <path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" strokeLinecap="round" />
                  </svg>
                  Fixtures
                </span>
                <span className="text-xs font-semibold text-[var(--dim)]">AFL · AFLW · BBL · EPL</span>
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
                  Disclosures. Podcasts live in the footer nav now,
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
        {allQuery.isPending ? (
          <p className="py-16 text-center text-[var(--dim)]">Loading AFL news…</p>
        ) : allQuery.isError ? (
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
        ) : isHome ? (
          <HomeView
            ladders={ladders}
            fixtureSets={fixtureSets}
            onRefresh={refreshData}
            refreshing={refreshMutation.isPending}
            refreshError={refreshError}
          />
        ) : isPodcasts ? (
          <PodcastsView
            player={player}
            highlightNew={highlightNew}
            focusShowId={podcastFocus}
            onSearchFocusChange={setSearchActive}
            stickyTop={headerHeight}
          />
        ) : isArchives ? (
          <ArchivesView
            articles={archivedArticles}
            loading={archiveQuery.isPending}
            onOpen={openStory}
            onBack={handleBack}
            backLabel={`Back to ${feedPill.label} News`}
            stickyTop={headerHeight}
          />
        ) : isStandings ? (
          <StandingsView
            ladders={ladders}
            loading={standingsQuery.isPending}
            error={standingsQuery.isError}
            onRetry={() => standingsQuery.refetch()}
            onRefresh={refreshData}
            refreshing={refreshMutation.isPending}
            refreshError={refreshError}
            focusKey={ladderFocus}
            onFocus={setLadderFocus}
            onBack={handleBack}
            backLabel={`Back to ${feedPill.label} News`}
            stickyTop={headerHeight}
          />
        ) : isFixtures ? (
          <FixturesView
            sets={fixtureSets}
            loading={fixturesQuery.isPending}
            error={fixturesQuery.isError}
            onRetry={() => fixturesQuery.refetch()}
            onRefresh={refreshData}
            refreshing={refreshMutation.isPending}
            refreshError={refreshError}
            focusKey={fixtureFocus}
            onFocus={setFixtureFocus}
            onBack={handleBack}
            backLabel={`Back to ${feedPill.label} News`}
            stickyTop={headerHeight}
          />
        ) : isPlay ? (
          <PlayView key={feedSport} pill={feedSport} onPickPill={(pill) => { if (pill === feedSport) pickFeedSport(pill); else withFade(() => pickFeedSport(pill)); }} stickyTop={headerHeight} unread={unreadPills} />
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
            {/* Sport pills — one row, no scrolling: AFL / AFLW / BBL /
                EPL. Sticky directly under the header pill. Dark pills
                with grey text; the active pill gets gold text and a
                thin gold border. */}
            <SportPills active={feedSport} onPick={(pill) => { if (pill === feedSport) pickFeedSport(pill); else withFade(() => pickFeedSport(pill)); }} stickyTop={headerHeight} unread={unreadPills} />

            <div className="pt-1 pb-1">
              <h1 className="text-2xl font-black tracking-wide uppercase">{feedPill.feedTitle}</h1>
            </div>

            {/* Slim Ladder row — one tappable line opening the full
                ladder for this sport, with a preview of who's on
                top. No large standings card. */}
            <button
              type="button"
              aria-label={`Open the ladder — ${feedLadder?.label ?? `${feedPill.label} ladder`}`}
              onClick={() => goStandings(feedSport)}
              className="mt-1 flex w-full items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-left"
            >
              <span className="min-w-0 truncate text-sm">
                <span className="font-black tracking-[0.14em] text-[var(--accent)] uppercase">Ladder</span>
                <span className="font-bold"> — {feedLadder?.label ?? `${feedPill.label} ladder`}</span>
                {feedLadder?.rows[0] && (
                  <span className="text-[var(--dim)]">
                    {" "}
                    · 1. {feedLadder.rows[0].team}{" "}
                    {`${feedLadder.rows[0].points} pts`}
                  </span>
                )}
                <span className="text-[var(--dim)]">
                  {" "}
                  · {standingsQuery.isPending ? "Loading…" : updatedAgoLabel(feedLadder?.updatedAt ?? null)}
                </span>
              </span>
              <span aria-hidden className="shrink-0 text-[var(--accent)]">
                →
              </span>
            </button>

            {/* Slim Fixtures row — one tappable line opening the full
                fixtures for this sport. No scores on Home: the row
                names the next game only. */}
            <button
              type="button"
              aria-label={`Open Fixtures — ${feedPill.label} upcoming games and results`}
              onClick={() => goFixtures(feedSport)}
              className="mt-2 flex w-full items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-left"
            >
              <span className="min-w-0 truncate text-sm">
                <span className="font-black tracking-[0.14em] text-[var(--accent)] uppercase">Fixtures</span>
                {fixturesQuery.isPending ? (
                  <span className="text-[var(--dim)]"> · Loading…</span>
                ) : feedFixtures && feedFixtures.upcoming.length > 0 && feedFixtures.upcoming[0] ? (
                  <span className="text-[var(--dim)]">
                    {" "}
                    · Next: {feedFixtures.upcoming[0].homeTeam} v {feedFixtures.upcoming[0].awayTeam} ·{" "}
                    {fixtureWhenLabel(feedFixtures.upcoming[0].startUtc)}
                  </span>
                ) : (
                  <span className="text-[var(--dim)]"> · Games and results</span>
                )}
              </span>
              <span aria-hidden className="shrink-0 text-[var(--accent)]">
                →
              </span>
            </button>

            {/* News only from here — this sport's ChipKickMedia
                stories, then its external Latest news, newest first.
                No standings or Up Next cards, no poll / trivia /
                throwback cards (they live in Play), and no other
                sport's stories are ever injected. */}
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
                  <section aria-label={`${feedPill.label} stories`} className="mt-3 flex flex-col gap-3">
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
              <section aria-label={`Latest ${feedPill.label} news from around the web`} className="mt-5">
                <h2 className="text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase">
                  Latest {feedPill.label} news
                </h2>
                {feedNews.updatedAt && (
                  <p className="mt-1 text-[11px] text-[var(--dim)]">{updatedAgoLabel(feedNews.updatedAt)}</p>
                )}
                <div className="mt-2 flex flex-col gap-3">
                  {feedNews.items.map((item) => (
                    <NewsCard key={item.id} item={item} />
                  ))}
                </div>
                <SponsoredCard />
              </section>
            )}

            {/* Nothing for this sport right now. Three states:
                while the first-load refresh is still running (the
                caches have never been fetched at all) this is a
                loading state, never "caught up"; if that refresh
                finished and the caches are still completely empty
                it is an error state with a Retry; only once the
                caches hold data is the reader genuinely caught up,
                with a way through to Play. */}
            {feedArticles.length === 0 && !newsQuery.isPending && (!feedNews || feedNews.items.length === 0) && (
              firstLoadLoading ? (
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
                    disabled={refreshMutation.isPending}
                    className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 font-bold text-[var(--accent-ink)] disabled:opacity-60"
                  >
                    {refreshMutation.isPending ? "Refreshing…" : "Try again"}
                  </button>
                  {refreshError && (
                    <p role="alert" className="mx-auto mt-3 max-w-sm text-[13px] font-semibold text-red-300">
                      {refreshError}
                    </p>
                  )}
                </div>
              ) : (
              <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-10 text-center">
                <p className="text-lg font-black tracking-wide uppercase">You are caught up</p>
                <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-[var(--dim)]">
                  No fresh {feedPill.label} stories right now. The poll, trivia and throwbacks are waiting in Play.
                </p>
                <button
                  type="button"
                  aria-label="Go to Play — polls, trivia and throwbacks"
                  onClick={() => withFade(goPlay)}
                  className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 font-bold text-[var(--accent-ink)]"
                >
                  Go to Play
                </button>
              </div>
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
                      aria-label="Open Podcasts"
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
      {/* Footer nav — News ~ Home ~ Podcasts on a dark bar. The
          active tab is gold with no coloured background behind it;
          inactive tabs are grey. Podcasts keeps its new-episode dot. */}
      <nav
        aria-label="Main navigation"
        aria-hidden={searchActive || undefined}
        className={`fixed inset-x-0 bottom-0 z-40 pb-safe transition-all duration-300 ${
          searchActive ? "pointer-events-none translate-y-[130%] opacity-0" : ""
        }`}
      >
        <div className="mx-auto max-w-3xl px-3 pb-3">
          <div className="grid grid-cols-3 rounded-full border border-[var(--border)] bg-[var(--surface)] px-1.5 py-1.5">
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
              aria-label="Home — your teams' next games"
              aria-current={isHome && !openArticle ? "page" : undefined}
              onClick={() => {
                /* Tapping Home while already on Home scrolls to
                   the top; from anywhere else it goes Home
                   (through the gentle crossfade). Home is the
                   centre, larger button. */
                if (isHome && !openArticle) scrollWindowToTop();
                else withFade(goHome);
              }}
              className={`flex flex-col items-center gap-0.5 rounded-full px-2 py-2 text-[12px] font-black ${
                isHome && !openArticle ? "text-[var(--accent)]" : "text-[var(--dim)]"
              }`}
            >
              <span aria-hidden className="scale-125">
                <HomeIcon />
              </span>
              Home
            </button>
            <button
              type="button"
              aria-label={
                hasNewEpisodes
                  ? "Podcasts — free AFL podcasts, new episodes available"
                  : "Podcasts — free AFL podcasts"
              }
              aria-current={isPodcasts ? "page" : undefined}
              onClick={() => { if (!isPodcasts) withFade(() => goPodcasts()); }}
              className={`relative flex flex-col items-center gap-0.5 rounded-full px-2 py-1.5 text-[11px] font-bold ${
                isPodcasts ? "text-[var(--accent)]" : "text-[var(--dim)]"
              }`}
            >
              <PodcastIcon />
              Podcasts
              {hasNewEpisodes && (
                <span aria-hidden className="absolute top-1.5 right-[calc(50%-20px)] h-2 w-2 rounded-full bg-[var(--accent)]" />
              )}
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

function HomeIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
      <path d="M3.5 11 12 3.5 20.5 11M5.5 9.5V20h13V9.5" strokeLinecap="round" strokeLinejoin="round" />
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

function PodcastIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
      <path d="M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3Z" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" strokeLinecap="round" />
    </svg>
  );
}

function RadioIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
      <circle cx="12" cy="12" r="2" fill="currentColor" stroke="none" />
      <path d="M7.5 7.5a6.4 6.4 0 0 0 0 9M16.5 7.5a6.4 6.4 0 0 1 0 9M4.9 4.9a10 10 0 0 0 0 14.2M19.1 4.9a10 10 0 0 1 0 14.2" strokeLinecap="round" />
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
  onOpen,
  onBack,
  backLabel,
  stickyTop,
}: {
  articles: Article[];
  loading: boolean;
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
          <p className="mt-1.5">ChipKickMedia is a free Australian sports app. Home shows your picked teams' next game. News shows headlines with links to the publishers who wrote them. Podcasts shows independent podcasts, played from the creators' own feeds. Radio plays ABC Sport — the ABC's own live stream, direct from the broadcaster to your phone.</p>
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
            <li>Your sport pill pick and your Play poll votes.</li>
            <li>Your Home team picks — one team per league, or Skip.</li>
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
            summer coverage and the EPL alongside, plus a Podcasts section featuring free shows from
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
/* Standings view — the AFL, AFLW, BBL and EPL ladders, reached    */
/* the hamburger menu and from the standings shortcut card at the top  */
/* of each sport's feed. Opens on the ladder list (each with its last- */
/* updated time and a link to the official ladder); tapping one opens  */
/* the full ladder (Pos, Team, P, W, L, Pts, then % for AFL / AFLW,     */
/* NRR for BBL, GD for EPL.         */
/* Data    */
/* comes from the server's standings cache, so a ladder is never       */
/* blank: worst case it shows the last cached version with its age.    */
/* ------------------------------------------------------------------ */

type Ladder = ApiResponse<typeof api, "getStandings">["ladders"][number];

function StandingsView({
  ladders,
  loading,
  error,
  onRetry,
  onRefresh,
  refreshing,
  refreshError,
  focusKey,
  onFocus,
  onBack,
  backLabel,
  stickyTop,
}: {
  ladders: Ladder[];
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  /* Manual refresh — the real cache refresh, so a ladder that has
     never been fetched can be fetched on demand. */
  onRefresh: () => void;
  refreshing: boolean;
  refreshError: string | null;
  focusKey: string | null;
  onFocus: (key: string | null) => void;
  onBack?: () => void;
  backLabel?: string;
  stickyTop?: number;
}) {
  const selected = focusKey ? ladders.find((l) => l.key === focusKey) : undefined;

  if (selected) {
    const isBbl = selected.key === "bbl";
    const isEpl = selected.key === "epl";
    const showDraws = selected.rows.some((r) => r.draws > 0);
    const selectedSportLabel =
      FEED_PILLS.find((p) => p.id === selected.key)?.label ?? backLabel ?? "Back to News";
    return (
      <div>
        {onBack && (
          <StickyBackBar label={`Back to ${selectedSportLabel} News`} onBack={onBack} stickyTop={stickyTop} />
        )}
        <button
          type="button"
          aria-label="Back to all ladders"
          onClick={() => onFocus(null)}
          className="mt-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-semibold"
        >
          ← All ladders
        </button>
        <h1 className="mt-4 text-2xl font-black tracking-wide uppercase">
          {selected.label}
        </h1>
        <p className="mt-1 flex flex-wrap items-center gap-x-3 text-[13px] text-[var(--dim)]">
          <span>{updatedAgoLabel(selected.updatedAt)}</span>
          <a
            href={selected.officialUrl}
            target="_blank"
            rel="noreferrer"
            aria-label={`View the official ladder for ${selected.label} (opens in a new tab)`}
            className="font-bold text-[var(--accent)] underline underline-offset-4"
          >
            Official ladder ↗
          </a>
        </p>

        {selected.rows.length === 0 ? (
          <div className="mt-6 rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)] px-5 py-10 text-center">
            {selected.updatedAt === null ? (
              <>
                <p className="text-lg font-black tracking-wide uppercase">
                  Ladder not fetched yet
                </p>
                <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-[var(--dim)]">
                  Waiting for the first scan — or fetch it right now.
                </p>
                <button
                  type="button"
                  aria-label="Refresh now — fetch the latest ladders"
                  onClick={onRefresh}
                  disabled={refreshing}
                  className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 font-semibold text-[var(--accent-ink)] disabled:opacity-60"
                >
                  {refreshing ? "Refreshing…" : "Refresh now"}
                </button>
                {refreshError && (
                  <p role="alert" className="mt-3 text-sm font-semibold text-red-300">
                    {refreshError}
                  </p>
                )}
              </>
            ) : (
              <>
                <p className="text-lg font-black tracking-wide uppercase">
                  This ladder hasn't loaded yet
                </p>
                <button
                  type="button"
                  aria-label="Retry loading the standings"
                  onClick={onRetry}
                  className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 font-semibold text-[var(--accent-ink)]"
                >
                  Try again
                </button>
              </>
            )}
          </div>
        ) : (
          <div className="mt-4 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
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
                  <th scope="col" className="px-1 py-2.5 text-right font-black">Pts</th>
                  <th scope="col" className="px-2.5 py-2.5 text-right font-black">{isBbl ? "NRR" : isEpl ? "GD" : "%"}</th>
                </tr>
              </thead>
              <tbody>
                {selected.rows.map((r) => (
                  <tr key={r.pos} className="border-b border-[var(--border)] last:border-b-0">
                    <td className="px-2.5 py-2 font-black text-[var(--accent)] tabular-nums">{r.pos}</td>
                    <td className="px-1 py-2 font-bold">{r.team}</td>
                    <td className="px-1 py-2 text-right tabular-nums">{r.played}</td>
                    <td className="px-1 py-2 text-right tabular-nums">{r.wins}</td>
                    <td className="px-1 py-2 text-right tabular-nums">{r.losses}</td>
                    {showDraws && <td className="px-1 py-2 text-right tabular-nums">{r.draws}</td>}
                    <td className="px-1 py-2 text-right font-black tabular-nums">{r.points}</td>
                    <td className="px-2.5 py-2 text-right tabular-nums">
                      {isBbl
                        ? r.nrr !== null
                          ? r.nrr.toFixed(3)
                          : "—"
                        : isEpl
                          ? r.gd !== null
                            ? r.gd > 0
                              ? `+${r.gd}`
                              : `${r.gd}`
                            : "—"
                          : r.pct !== null
                            ? r.pct.toFixed(1)
                            : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  }

  return (
    <div>
      {onBack && <StickyBackBar label={backLabel ?? "Back to News"} onBack={onBack} stickyTop={stickyTop} />}
      <div className="flex items-start justify-between gap-3">
        <h1 className="pt-1 text-2xl font-black tracking-wide uppercase">
          Standings
        </h1>
        <button
          type="button"
          aria-label="Refresh now — fetch the latest ladders"
          onClick={onRefresh}
          disabled={refreshing}
          className="shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-sm font-bold text-[var(--accent)] disabled:opacity-60"
        >
          {refreshing ? "Refreshing…" : "Refresh now"}
        </button>
      </div>
      {refreshError && (
        <p role="alert" className="mt-2 text-sm font-semibold text-red-300">
          {refreshError}
        </p>
      )}
      {loading && ladders.length === 0 ? (
        <p className="py-16 text-center text-[var(--dim)]">Loading the ladders…</p>
      ) : error && ladders.length === 0 ? (
        <div className="py-16 text-center">
          <p className="font-semibold">The ladders didn't load.</p>
          <button
            type="button"
            aria-label="Retry loading the standings"
            onClick={onRetry}
            className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 font-semibold text-[var(--accent-ink)]"
          >
            Try again
          </button>
        </div>
      ) : (
        <div className="mt-4 flex flex-col gap-3">
          {ladders.map((ladder) => (
            <div key={ladder.key} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5">
              <button
                type="button"
                aria-label={`Open the full ladder: ${ladder.label}`}
                onClick={() => onFocus(ladder.key)}
                className="block w-full text-left"
              >
                <span className="flex items-center justify-between gap-3">
                  <span className="text-[16px] font-black tracking-wide uppercase">
                    {ladder.label}
                  </span>
                  <span aria-hidden className="shrink-0 text-[var(--accent)]">
                    →
                  </span>
                </span>
              </button>
              <p className="mt-1 flex flex-wrap items-center gap-x-3 text-[12px] text-[var(--dim)]">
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
            </div>
          ))}
        </div>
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
   for the EPL — the picker's name matching strips a trailing "FC",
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
  epl: [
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
};

/* ------------------------------------------------------------------ */
/* Home — a simple team picker and one next-game line per picked     */
/* team. Pick one team per league (AFL, AFLW, BBL, EPL) or       */
/* Skip; picks save on this device and stay on reload. No news, no    */
/* standings, no cards on Home — just the lines. Team lists come      */
/* from the cached ladders, with FALLBACK_TEAMS standing in until a    */
/* league's ladder has been fetched once; next games come from the    */
/* cached fixtures, all times in Melbourne time (Australia/Melbourne). */
/* ------------------------------------------------------------------ */

const HOME_PICK_LEAGUES = [
  { key: "afl", label: "AFL" },
  { key: "aflw", label: "AFLW" },
  { key: "bbl", label: "BBL" },
  { key: "epl", label: "EPL" },
] as const;

const HOME_PICKS_KEY = "chipkickmedia-home-picks-v1";
const HOME_PICKER_OPEN_KEY = "chipkickmedia-home-picker-open-v1";

/* Whether the user has ever saved team picks (including Skip for
   every league) — the picks key only exists once a pick is made. */
function hasSavedHomePicks(): boolean {
  try {
    return window.localStorage.getItem(HOME_PICKS_KEY) !== null;
  } catch {
    return false;
  }
}

/* Picker visibility: a stored flag wins (the user opened or hid it
   themselves); otherwise the picker starts open only when no picks
   have ever been saved, and closed once picks exist — so it never
   reopens on its own across reloads. */
function loadPickerOpen(): boolean {
  try {
    const raw = window.localStorage.getItem(HOME_PICKER_OPEN_KEY);
    if (raw === "1") return true;
    if (raw === "0") return false;
  } catch {
    /* fall through to the picks-based default */
  }
  return !hasSavedHomePicks();
}

function savePickerOpen(open: boolean) {
  try {
    window.localStorage.setItem(HOME_PICKER_OPEN_KEY, open ? "1" : "0");
  } catch {
    /* private mode etc. — visibility just won't persist */
  }
}

type HomePicks = Record<string, string | null>;

function loadHomePicks(): HomePicks {
  try {
    const raw = window.localStorage.getItem(HOME_PICKS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === "object") {
      const out: HomePicks = {};
      for (const league of HOME_PICK_LEAGUES) {
        const v = (parsed as Record<string, unknown>)[league.key];
        out[league.key] = typeof v === "string" && v ? v : null;
      }
      return out;
    }
  } catch {
    /* private mode etc. — picks just won't persist */
  }
  return {};
}

/* Ladder team names and fixture team names come from the same
   source per league, but match defensively (case, a trailing
   " FC") so a picked team still finds its game. */
function sameTeamName(a: string, b: string): boolean {
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+fc$/, "");
  return norm(a) === norm(b);
}

/* A picked team's next-game time — Melbourne time, in the brief's
   shape: "Sat 14 Mar, 7:25 pm". */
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

function HomeView({
  ladders,
  fixtureSets,
  onRefresh,
  refreshing,
  refreshError,
}: {
  ladders: Ladder[];
  fixtureSets: FixtureSet[];
  /* Manual refresh — runs the combined cache refresh so a picker
     still waiting on the first scan can fetch straight away. */
  onRefresh: () => void;
  refreshing: boolean;
  refreshError: string | null;
}) {
  const [picks, setPicks] = useState<HomePicks>(loadHomePicks);
  /* The picker can be hidden once teams are picked and opened again
     to change them; the next-game lines below stay either way. Its
     open / closed state persists on-device: open on the very first
     visit (no picks saved yet), closed on every later visit once
     picks exist, and only reopened by the Change team picks
     button. */
  const [pickerOpen, setPickerOpen] = useState<boolean>(loadPickerOpen);
  const togglePicker = () => {
    setPickerOpen((open) => {
      savePickerOpen(!open);
      return !open;
    });
  };
  const setPick = (key: string, team: string | null) => {
    setPicks((prev) => {
      const next = { ...prev, [key]: team };
      try {
        window.localStorage.setItem(HOME_PICKS_KEY, JSON.stringify(next));
      } catch {
        /* private mode etc. — picks just won't persist */
      }
      return next;
    });
  };
  const now = Date.now();
  const weekEnd = now + 7 * 24 * 3600 * 1000;
  const lines = HOME_PICK_LEAGUES.flatMap((league) => {
    const team = picks[league.key];
    if (!team) return [];
    const set = fixtureSets.find((s) => s.key === league.key);
    /* This league's fixtures have never been fetched (empty cache,
       first scan still to run) — say so plainly instead of claiming
       there is no game this week. */
    if (!set || !set.updatedAt) {
      return [{ key: league.key, text: `${team} - Fixtures not fetched yet - ${league.label}` }];
    }
    const game = set?.upcoming.find((g) => {
      if (g.played) return false;
      const t = new Date(g.startUtc).getTime();
      if (Number.isNaN(t) || t < now || t > weekEnd) return false;
      return sameTeamName(g.homeTeam, team) || sameTeamName(g.awayTeam, team);
    });
    if (!game) return [{ key: league.key, text: `${team} - No game this week - ${league.label}` }];
    const opponent = sameTeamName(game.homeTeam, team) ? game.awayTeam : game.homeTeam;
    return [
      {
        key: league.key,
        text: `${team} vs ${opponent} - ${homeGameWhenLabel(game.startUtc)} - ${league.label}`,
      },
    ];
  });
  return (
    <div className="pt-2">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black tracking-wide uppercase">Home</h1>
        </div>
        <button
          type="button"
          aria-expanded={pickerOpen}
          onClick={togglePicker}
          className="shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-sm font-bold text-[var(--accent)]"
        >
          {pickerOpen ? "Hide team picks" : "Change team picks"}
        </button>
      </div>

      {pickerOpen && (
      <div className="content-fade mt-5 flex flex-col gap-4">
        {HOME_PICK_LEAGUES.map((league) => {
          const ladder = ladders.find((l) => l.key === league.key);
          /* Teams come from the cached ladder; until that league's
             ladder has ever been fetched, the full fallback list
             stands in so the picker is never just "Skip". */
          const ladderTeams = [...new Set((ladder?.rows ?? []).map((r) => r.team))];
          const teams = (ladderTeams.length > 0 ? ladderTeams : (FALLBACK_TEAMS[league.key] ?? [])).sort(
            (a, b) => a.localeCompare(b),
          );
          return (
            <div key={league.key} className="flex items-center gap-3">
              <label
                htmlFor={`home-pick-${league.key}`}
                className="w-14 shrink-0 text-sm font-black tracking-[0.14em] text-[var(--accent)] uppercase"
              >
                {league.label}
              </label>
              <select
                id={`home-pick-${league.key}`}
                aria-label={`Pick your ${league.label} team, or skip ${league.label}`}
                value={picks[league.key] ?? ""}
                onChange={(e) => setPick(league.key, e.target.value ? e.target.value : null)}
                className="min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm font-semibold text-[var(--text)]"
              >
                <option value="">Skip</option>
                {teams.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
          );
        })}
        {/* NO league's fixtures have ever been fetched (a new
            site before its first scan): the picker above already
            works off the fallback team lists, and this note +
            Refresh button say what's missing and fetch it now
            instead of leaving the reader stuck on "Not fetched
            yet". The note is deliberately all-or-nothing — it reads
            the same fixture sets the Fixtures view reads, and only
            shows while every set is unfetched. The moment any
            league's fixtures land, Home and the Fixtures page
            agree and the note is gone; a single league still
            waiting is reported on that league's own next-game line
            and its Fixtures page, not by a global banner. */}
        {fixtureSets.length > 0 && fixtureSets.every((s) => !s.updatedAt) && (
          <div className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)] px-4 py-3">
            <p className="text-sm font-semibold">
              {refreshing
                ? "Fetching the latest fixtures…"
                : "Fixtures not fetched yet — waiting for first scan"}
            </p>
            <p className="mt-0.5 text-[13px] text-[var(--dim)]">
              {refreshing
                ? "The first scan is running — next-game times appear as soon as it lands."
                : "Team picks work now; next-game times appear once the first fixtures scan lands."}
            </p>
            <button
              type="button"
              aria-label="Refresh now — fetch the latest ladders, fixtures and news"
              onClick={onRefresh}
              disabled={refreshing}
              className="mt-2.5 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-bold text-[var(--accent-ink)] disabled:opacity-60"
            >
              {refreshing ? "Refreshing…" : refreshError ? "Try again" : "Refresh now"}
            </button>
            {refreshError && (
              <p role="alert" className="mt-2 text-[13px] font-semibold text-red-300">
                {refreshError}
              </p>
            )}
          </div>
        )}
      </div>
      )}

      <div className="mt-8">
        {lines.length > 0 ? (
          <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
            {lines.map((line) => (
              <li key={line.key} className="py-3 text-base font-semibold">
                {line.text}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-base font-semibold">
            {pickerOpen
              ? "Pick a team above to see its next game."
              : "Tap Change team picks to pick a team and see its next game."}
          </p>
        )}
      </div>

      {/* Sponsored slot — a paid placement only, always labelled,
          never presented as news or a score. */}
      <div className="mt-10">
        <SponsoredCard />
      </div>
    </div>
  );
}

function FixtureGameRow({ game }: { game: FixtureGame }) {
  return (
    <div className="border-b border-[var(--border)] px-3.5 py-2.5 last:border-b-0">
      <p className="text-[14px] leading-snug font-bold">
        {game.homeTeam} <span className="font-semibold text-[var(--dim)]">v</span> {game.awayTeam}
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
  onRefresh,
  refreshing,
  refreshError,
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
  /* Manual refresh — runs the real cache refresh (not just a
     re-read), so a set that has never been fetched can be fetched
     on demand; a failure shows as an error line, not a stuck
     "Not fetched yet". */
  onRefresh: () => void;
  refreshing: boolean;
  refreshError: string | null;
  focusKey: string | null;
  onFocus: (key: string | null) => void;
  onBack?: () => void;
  backLabel?: string;
  stickyTop?: number;
}) {
  const selected = focusKey ? sets.find((s) => s.key === focusKey) : undefined;

  if (selected) {
    const hasGames = selected.upcoming.length > 0 || selected.results.length > 0;
    const selectedSportLabel =
      FEED_PILLS.find((p) => p.id === selected.key)?.label ?? backLabel ?? "Back to News";
    return (
      <div>
        {onBack && (
          <StickyBackBar label={`Back to ${selectedSportLabel} News`} onBack={onBack} stickyTop={stickyTop} />
        )}
        <button
          type="button"
          aria-label="Back to all fixtures"
          onClick={() => onFocus(null)}
          className="mt-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-semibold"
        >
          ← All fixtures
        </button>
        <h1 className="mt-4 text-2xl font-black tracking-wide uppercase">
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
                  Waiting for the first scan — or fetch them right now.
                </p>
                <button
                  type="button"
                  aria-label="Refresh now — fetch the latest fixtures"
                  onClick={onRefresh}
                  disabled={refreshing}
                  className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 font-semibold text-[var(--accent-ink)] disabled:opacity-60"
                >
                  {refreshing ? "Refreshing…" : "Refresh now"}
                </button>
                {refreshError && (
                  <p role="alert" className="mt-3 text-sm font-semibold text-red-300">
                    {refreshError}
                  </p>
                )}
              </>
            ) : (
              <>
                <p className="text-lg font-black tracking-wide uppercase">
                  These fixtures haven't loaded yet
                </p>
                <button
                  type="button"
                  aria-label="Retry loading the fixtures"
                  onClick={onRetry}
                  className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 font-semibold text-[var(--accent-ink)]"
                >
                  Try again
                </button>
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
      <div className="flex items-start justify-between gap-3">
        <h1 className="pt-1 text-2xl font-black tracking-wide uppercase">
          Fixtures
        </h1>
        <button
          type="button"
          aria-label="Refresh now — fetch the latest fixtures"
          onClick={onRefresh}
          disabled={refreshing}
          className="shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-sm font-bold text-[var(--accent)] disabled:opacity-60"
        >
          {refreshing ? "Refreshing…" : "Refresh now"}
        </button>
      </div>
      {refreshError && (
        <p role="alert" className="mt-2 text-sm font-semibold text-red-300">
          {refreshError}
        </p>
      )}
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
        <div className="mt-4 flex flex-col gap-3">
          {sets.map((set) => (
            <div key={set.key} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5">
              <button
                type="button"
                aria-label={`Open the full fixtures: ${set.label}`}
                onClick={() => onFocus(set.key)}
                className="block w-full text-left"
              >
                <span className="flex items-center justify-between gap-3">
                  <span className="text-[16px] font-black tracking-wide uppercase">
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
                    : ""}
                {set.results.length > 0 ? ` · ${set.results.length} results` : ""}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Sport pills — the shared AFL / AFLW / BBL / EPL row for Home   */
/* Play. One row, no scrolling, sticky under the header. Dark pill,   */
/* grey text; the active pill gets gold text and a thin gold border.  */
/* ------------------------------------------------------------------ */

function SportPills({
  active,
  onPick,
  stickyTop,
  unread,
}: {
  active: FeedPillId;
  onPick: (pill: FeedPillId) => void;
  stickyTop?: number;
  /* Sports with stories newer than the reader's last visit — each
     carries a small gold dot until it is visited. */
  unread?: ReadonlySet<FeedPillId>;
}) {
  return (
    <div className="sticky z-20 -mx-4 bg-[var(--bg)] px-4 pt-3 pb-2" style={{ top: stickyTop ?? 0 }}>
      <div className="grid grid-cols-5 gap-2" role="group" aria-label="Choose a sport">
        {FEED_PILLS.map((pill) => {
          const hasUnread = unread?.has(pill.id) ?? false;
          return (
            <button
              key={pill.id}
              type="button"
              aria-label={hasUnread ? `Show ${pill.label} — new stories since your last visit` : `Show ${pill.label}`}
              aria-pressed={active === pill.id}
              onClick={() => onPick(pill.id)}
              className={`relative rounded-full border px-2 py-2 text-sm font-black tracking-wide ${
                active === pill.id
                  ? "border-[var(--accent)] bg-[var(--surface)] text-[var(--accent)]"
                  : "border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"
              }`}
            >
              {pill.label}
              {hasUnread && (
                <span
                  aria-hidden
                  className="absolute top-1 right-2 h-2 w-2 rounded-full bg-[var(--accent)]"
                />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* The logo's swoosh as a subtle divider motif — a faint curved gold
   line, used sparingly (Play section breaks). */
function SwooshDivider() {
  return (
    <svg aria-hidden viewBox="0 0 320 14" className="mx-auto w-44" fill="none">
      <path
        d="M4 11 C 90 3, 230 3, 316 11"
        stroke="var(--gold-deep)"
        strokeWidth="1.5"
        opacity="0.45"
        strokeLinecap="round"
      />
    </svg>
  );
}

/* ------------------------------------------------------------------ */
/* Play — all the fun content, separated from the news: the same      */
/* sport pills as Home, then Today's Poll (one live poll per sport),  */
/* Daily Trivia (answer behind a Reveal button) and the Throwback     */
/* (one per week, with the older throwbacks archived underneath).    */
/* The poll records only the reader's own pick on this device — no    */
/* invented vote totals. Scores are allowed here: Play is behind a   */
/* tap, never on Home.                                                */
/* ------------------------------------------------------------------ */

const TRIVIA_STORAGE_KEY = "chipkickmedia-trivia-answered-v1";

function PlayView({
  pill,
  onPickPill,
  stickyTop,
  unread,
}: {
  pill: FeedPillId;
  onPickPill: (pill: FeedPillId) => void;
  stickyTop?: number;
  unread?: ReadonlySet<FeedPillId>;
}) {
  const set = EVERGREEN[pill];
  const pillLabel = FEED_PILLS.find((p) => p.id === pill)?.label ?? pill.toUpperCase();
  /* Trivia "You answered" state — persisted per sport on this
     device, so the answer (and the fact you answered) is still
     there on a revisit; it never resets. */
  const [answered, setAnswered] = useState<boolean>(() => {
    try {
      const raw = window.localStorage.getItem(TRIVIA_STORAGE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === "object") {
        return (parsed as Record<string, unknown>)[pill] === true;
      }
    } catch {
      /* fall through to not answered yet */
    }
    return false;
  });
  const [revealed, setRevealed] = useState(answered);
  const revealTrivia = () => {
    setRevealed(true);
    setAnswered(true);
    try {
      const raw = window.localStorage.getItem(TRIVIA_STORAGE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      const prev: Record<string, unknown> =
        parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
      window.localStorage.setItem(TRIVIA_STORAGE_KEY, JSON.stringify({ ...prev, [pill]: true }));
    } catch {
      /* private mode etc. — the answer just won't persist */
    }
  };
  /* Throwback archive months start collapsed; tapping a month
     opens just that month's throwbacks. */
  const [openMonths, setOpenMonths] = useState<ReadonlySet<string>>(new Set());
  const toggleMonth = (month: string) => {
    setOpenMonths((prev) => {
      const next = new Set(prev);
      if (next.has(month)) next.delete(month);
      else next.add(month);
      return next;
    });
  };
  const archiveMonths = useMemo(() => {
    const groups: Array<{ month: string; items: EvergreenSet["throwbackArchive"] }> = [];
    for (const item of set.throwbackArchive) {
      const g = groups.find((x) => x.month === item.month);
      if (g) g.items.push(item);
      else groups.push({ month: item.month, items: [item] });
    }
    return groups;
  }, [set]);
  const [pick, setPick] = useState<string | null>(() => {
    try {
      const raw = window.localStorage.getItem(EVERGREEN_POLL_STORAGE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === "object") {
        const v = (parsed as Record<string, unknown>)[pill];
        return typeof v === "string" ? v : null;
      }
    } catch {
      /* fall through to no pick yet */
    }
    return null;
  });
  const [selection, setSelection] = useState<string | null>(pick);
  const [changingVote, setChangingVote] = useState(false);
  const [pollHint, setPollHint] = useState(false);

  const voted = pick !== null && !changingVote;

  const vote = () => {
    if (!selection) {
      setPollHint(true);
      return;
    }
    setPollHint(false);
    setPick(selection);
    setChangingVote(false);
    try {
      const raw = window.localStorage.getItem(EVERGREEN_POLL_STORAGE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      const prev: Record<string, unknown> =
        parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
      window.localStorage.setItem(EVERGREEN_POLL_STORAGE_KEY, JSON.stringify({ ...prev, [pill]: selection }));
    } catch {
      /* private mode etc. — the pick just won't persist */
    }
  };

  const cardShell = "overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]";
  const sectionLabel = "text-[13px] font-black tracking-[0.16em] text-[var(--text)] uppercase";

  return (
    <div>
      <SportPills active={pill} onPick={onPickPill} stickyTop={stickyTop} unread={unread} />

      <div className="pt-1 pb-1">
        <h1 className="text-2xl font-black tracking-wide uppercase">Play — {pillLabel}</h1>
      </div>

      {/* Today's Poll — one live poll at a time for this sport. */}
      <section aria-label={`Today's ${pillLabel} poll`} className="mt-2">
        <h2 className={sectionLabel}>Today's Poll</h2>
        <article className={`${cardShell} mt-2 px-3.5 py-3`}>
          <h3 className="text-[17px] leading-snug font-black tracking-wide uppercase">{set.pollQuestion}</h3>
          <div className="mt-3 flex flex-col gap-2" role="group" aria-label={set.pollQuestion}>
            {set.pollOptions.map((option) => {
              const isPick = voted && pick === option;
              const isSelected = !voted && selection === option;
              return (
                <button
                  key={option}
                  type="button"
                  aria-label={voted ? `${option}${isPick ? " — your pick" : ""}` : `Choose ${option}`}
                  aria-pressed={isPick || isSelected}
                  onClick={() => {
                    if (voted) return;
                    setSelection(option);
                    setPollHint(false);
                  }}
                  className={`rounded-full px-3.5 py-2 text-left text-[13px] font-bold ${
                    isPick
                      ? "border border-[var(--accent)] text-[var(--accent)]"
                      : isSelected
                        ? "border border-[var(--accent)] bg-[var(--surface-alt)]"
                        : "border border-[var(--border)] bg-[var(--surface-alt)]"
                  }`}
                >
                  {option}
                  {isPick && <span className="ml-2 text-[11px] font-black uppercase">Your pick</span>}
                </button>
              );
            })}
          </div>
          {voted ? (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <span className="rounded-full bg-[var(--accent)] px-2.5 py-0.5 text-[11px] font-black text-[var(--accent-ink)] uppercase">
                You voted
              </span>
              <p className="text-[13px] font-bold text-[var(--accent)]">Vote counted — thanks for playing.</p>
              <button
                type="button"
                aria-label="Change your poll vote"
                onClick={() => {
                  setSelection(pick);
                  setChangingVote(true);
                }}
                className="text-[12px] font-bold text-[var(--dim)] underline underline-offset-4"
              >
                Change vote
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                aria-label={`Vote in today's ${pillLabel} poll`}
                onClick={vote}
                className="mt-3 rounded-full bg-[var(--accent)] px-5 py-2 text-sm font-bold text-[var(--accent-ink)]"
              >
                Vote
              </button>
              {pollHint && (
                <p role="alert" className="mt-2 text-[12px] font-bold text-[var(--accent)]">
                  Pick an option first, then vote.
                </p>
              )}
            </>
          )}
        </article>
      </section>

      <div className="my-4">
        <SwooshDivider />
      </div>

      {/* Daily Trivia — one question a day, answer behind Reveal.
          Once answered, the "You answered" state and the answer
          itself stay put on every revisit. */}
      <section aria-label={`Daily ${pillLabel} trivia`}>
        <h2 className={sectionLabel}>Daily Trivia</h2>
        <article className={`${cardShell} mt-2 px-3.5 py-3`}>
          <h3 className="text-[17px] leading-snug font-black tracking-wide uppercase">{set.triviaQuestion}</h3>
          {answered && (
            <span className="mt-2 inline-block rounded-full bg-[var(--accent)] px-2.5 py-0.5 text-[11px] font-black text-[var(--accent-ink)] uppercase">
              You answered
            </span>
          )}
          {revealed ? (
            <>
              <p className="expand-fade mt-2 text-[13px] leading-relaxed text-[var(--dim)]">{set.triviaAnswer}</p>
              <button
                type="button"
                aria-label="Hide the trivia answer"
                onClick={() => setRevealed(false)}
                className="mt-3 rounded-full border border-[var(--border)] bg-[var(--surface-alt)] px-4 py-2 text-[13px] font-bold text-[var(--accent)]"
              >
                Hide answer
              </button>
            </>
          ) : (
            <button
              type="button"
              aria-label={answered ? "Show the trivia answer again" : "Reveal the trivia answer"}
              onClick={revealTrivia}
              className="mt-3 rounded-full bg-[var(--accent)] px-5 py-2 text-sm font-bold text-[var(--accent-ink)]"
            >
              {answered ? "Show answer" : "Reveal answer"}
            </button>
          )}
        </article>
      </section>

      <div className="my-4">
        <SwooshDivider />
      </div>

      {/* Throwback — this week's, with the older ones archived
          underneath. */}
      <section aria-label={`${pillLabel} throwbacks`}>
        <h2 className={sectionLabel}>Throwback</h2>
        <article className={`${cardShell} mt-2 px-3.5 py-3`}>
          <span className="rounded border border-[var(--border)] bg-[var(--surface-alt)] px-2 py-0.5 text-[10px] font-black tracking-widest text-[var(--dim)] uppercase">
            {set.throwbackTag}
          </span>
          <h3 className="mt-2 text-[17px] leading-snug font-black tracking-wide uppercase">{set.throwbackTitle}</h3>
          <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--dim)]">{set.throwbackBody}</p>
        </article>

        <h3 className="mt-4 text-[11px] font-black tracking-[0.16em] text-[var(--dim)] uppercase">
          Throwback archive
        </h3>
        {/* Older throwbacks sit collapsed, grouped by month — tap a
            month to open just that month's cards. */}
        <div className="mt-2 flex flex-col gap-2">
          {archiveMonths.map((group) => {
            const open = openMonths.has(group.month);
            const regionId = `throwback-archive-${pill}-${group.month.replace(/\s+/g, "-")}`;
            return (
              <div key={group.month} className={`${cardShell} bg-[var(--surface-alt)]`}>
                <button
                  type="button"
                  aria-label={`${open ? "Collapse" : "Expand"} the ${group.month} throwback archive — ${group.items.length} ${group.items.length === 1 ? "throwback" : "throwbacks"}`}
                  aria-expanded={open}
                  aria-controls={regionId}
                  onClick={() => toggleMonth(group.month)}
                  className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left"
                >
                  <span className="text-[13px] font-black tracking-wide uppercase">{group.month}</span>
                  <span className="text-[12px] font-bold text-[var(--dim)]">
                    {group.items.length} {group.items.length === 1 ? "throwback" : "throwbacks"} {open ? "⌃" : "⌄"}
                  </span>
                </button>
                {open && (
                  <div id={regionId} className="expand-fade flex flex-col gap-3 px-3.5 pb-3">
                    {group.items.map((item) => (
                      <article key={item.title} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-3">
                        <span className="rounded border border-[var(--border)] bg-[var(--surface-alt)] px-2 py-0.5 text-[10px] font-black tracking-widest text-[var(--dim)] uppercase">
                          {item.tag}
                        </span>
                        <h4 className="mt-2 text-[15px] leading-snug font-black tracking-wide uppercase">{item.title}</h4>
                        <p className="mt-1 text-[13px] leading-relaxed text-[var(--dim)]">{item.body}</p>
                      </article>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Podcasts view — the home of every free podcast in the app, reached  */
/* from the Podcasts button in the footer nav. Episodes play          */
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
  /* Sport tab switch = top, always (same override as the Home and
     Play pills): switching to a different sport's shelf scrolls to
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
          {query.isPending ? (
            <p className="py-3 text-sm text-[var(--dim)]">Loading episodes…</p>
          ) : query.isError ? (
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
