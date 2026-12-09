import { useEffect, useRef, useState } from "react";
import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  ArrowLeftRight,
  ArrowRight,
  BellPlus,
  CalendarDays,
  ChevronDown,
  Download,
  Headphones,
  Menu,
  Newspaper,
  Pause,
  Play,
  Search,
  X,
} from "lucide-react";
import { api, type ApiResponse } from "./api";
import appIconUrl from "./assets/chipkick-football-icon.webp";
import { VERIFIED_JERSEYS } from "./jerseyLibrary";
import { PODCAST_GROUPS, type PodcastShow } from "./podcasts";
import {
  PODCAST_EPISODES,
  PODCAST_SUBSCRIBE_URLS,
  type PodcastEpisode,
} from "./podcastEpisodes";
import { PODCAST_ARTWORK } from "./podcastArtwork";
import {
  PODCAST_EPISODE_LISTS,
  type PodcastEpisodeEntry,
} from "./podcastEpisodeLists";

type Article = ApiResponse<typeof api, "getNews">["articles"][number];
type Fixture = ApiResponse<typeof api, "getFixtures">["fixtures"][number];
type Standing = ApiResponse<typeof api, "getStandings">["standings"][number];
type Rumour = ApiResponse<typeof api, "getTransfers">["rumours"][number];
type CompletedDeal = ApiResponse<typeof api, "getTransfers">["completed"][number];

type Tab = "news" | "fixtures" | "transfers" | "podcasts";
type LeagueTeams = ApiResponse<typeof api, "getTeams">["leagues"][number];

// The seven leagues, Premier League first / default. The filter choice is
// shared: Fixtures, Results, Standings and Transfers all follow it.
type LeagueId =
  | "premier-league"
  | "champions-league"
  | "la-liga"
  | "serie-a"
  | "bundesliga"
  | "ligue-1"
  | "primeira-liga";

const LEAGUES: { id: LeagueId; label: string }[] = [
  { id: "premier-league", label: "Premier League" },
  { id: "champions-league", label: "Champions League" },
  { id: "la-liga", label: "La Liga" },
  { id: "serie-a", label: "Serie A" },
  { id: "bundesliga", label: "Bundesliga" },
  { id: "ligue-1", label: "Ligue 1" },
  { id: "primeira-liga", label: "Primeira Liga" },
];

function leagueLabel(id: string): string {
  return LEAGUES.find((l) => l.id === id)?.label ?? "Premier League";
}

type FixturesMode = "fixtures" | "results" | "standings";
type TransfersMode = "news" | "rumours" | "completed";

// ---------------------------------------------------------------------------
// View-state persistence — a refresh must never throw the user back to
// News. The app's own background refresh only refetches data (it never
// touches view state), and the footer tab, both sub-tabs, the selected
// league, the News team filter and the scroll position are saved to
// localStorage as the user moves around and restored on load. So a
// browser reload, a pull-to-refresh or the webview reopening the page
// lands the user exactly where they were, with fresh data in place.
// ---------------------------------------------------------------------------

const VIEW_STATE_KEY = "chipkick:view-state:v1";

interface ViewState {
  tab: Tab;
  league: LeagueId;
  fixturesMode: FixturesMode;
  transfersMode: TransfersMode;
  newsTeam: string | null;
  scrollByView: Record<string, number>;
}

const DEFAULT_VIEW_STATE: ViewState = {
  tab: "news",
  league: "premier-league",
  fixturesMode: "fixtures",
  transfersMode: "news",
  newsTeam: null,
  scrollByView: {},
};

function isTabValue(v: unknown): v is Tab {
  return (
    v === "news" || v === "fixtures" || v === "transfers" || v === "podcasts"
  );
}
function isLeagueValue(v: unknown): v is LeagueId {
  return typeof v === "string" && LEAGUES.some((l) => l.id === v);
}
function isFixturesModeValue(v: unknown): v is FixturesMode {
  return v === "fixtures" || v === "results" || v === "standings";
}
function isTransfersModeValue(v: unknown): v is TransfersMode {
  return v === "news" || v === "rumours" || v === "completed";
}

function loadViewState(): ViewState {
  try {
    const raw = window.localStorage.getItem(VIEW_STATE_KEY);
    if (!raw) return DEFAULT_VIEW_STATE;
    const parsed = JSON.parse(raw) as Partial<ViewState>;
    const scrollByView: Record<string, number> = {};
    if (parsed.scrollByView && typeof parsed.scrollByView === "object") {
      for (const [k, v] of Object.entries(parsed.scrollByView)) {
        if (typeof v === "number" && Number.isFinite(v) && v >= 0) {
          scrollByView[k] = v;
        }
      }
    }
    return {
      tab: isTabValue(parsed.tab) ? parsed.tab : DEFAULT_VIEW_STATE.tab,
      league: isLeagueValue(parsed.league)
        ? parsed.league
        : DEFAULT_VIEW_STATE.league,
      fixturesMode: isFixturesModeValue(parsed.fixturesMode)
        ? parsed.fixturesMode
        : DEFAULT_VIEW_STATE.fixturesMode,
      transfersMode: isTransfersModeValue(parsed.transfersMode)
        ? parsed.transfersMode
        : DEFAULT_VIEW_STATE.transfersMode,
      newsTeam: typeof parsed.newsTeam === "string" ? parsed.newsTeam : null,
      scrollByView,
    };
  } catch {
    return DEFAULT_VIEW_STATE;
  }
}

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

function timeAgo(iso: string): string {
  const then = new Date(iso).getTime();
  const mins = Math.max(1, Math.round((Date.now() - then) / 60000));
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  return `${days}d ago`;
}

const dayFmt = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
});
const timeFmt = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
});
function kickoffLabel(iso: string): string {
  const d = new Date(iso);
  return `${dayFmt.format(d)} · ${timeFmt.format(d)}`;
}

// ---------------------------------------------------------------------------
// Team avatars — mini jerseys, no club badges, no logos, no branding.
//
// Every club uses the same approved Villa template: a mini jersey shape
// with a collar, placket, shoulder stripes and sleeve cuffs, drawn in the
// club's own body + trim colours, with its 3-letter initials on the chest.
// Text is white on dark bodies and dark on light bodies (white shirts,
// amber, sky blue) so the initials stay readable at small sizes.
//
// Jersey resolution order — a transfer never shows a random or wrong
// jersey, and never borrows another club's shirt:
//   1. Verified library first (VERIFIED_JERSEYS in jerseyLibrary.ts —
//      the 205 clubs researched in the jersey library, with their exact
//      body / trim / text colours and initials).
//   2. Source colours, where a data source supplies them for a club
//      (SOURCE_JERSEYS — TheSportsDB strColour1/strColour2 fields,
//      looked up for clubs the library lists as "needs check"; clubs
//      whose source record has no colours fall through to step 3).
//   3. Auto-generated: a deterministic colour derived from the club
//      name — the same club always gets the same jersey on every open —
//      drawn in the same Villa template with the club's initials.
//      Auto-generated jerseys are marked internally with
//      data-jersey-source="auto-generated" on the rendered element so
//      they can be replaced with a verified library jersey later; the
//      user just sees a proper jersey.
// ---------------------------------------------------------------------------

interface TeamStyle {
  initials: string;
  body: string;
  trim: string;
  fg: string;
  /** "library" = verified library jersey; "auto" = auto-generated fallback. */
  source: "library" | "source" | "auto";
}

// Step 2: colours supplied by a data source for clubs not in the
// verified library — TheSportsDB team records (strColour1 = body,
// strColour2 = trim, looked up 2026-12-09 via searchteams.php on the
// same free API the app already uses for fixtures/standings). Only
// clubs where TheSportsDB actually returned colours are listed; clubs
// whose record has empty colour fields fall through to step 3.
// Keyed by the same normalised name as the library.
const SOURCE_JERSEYS: Record<string, Omit<TeamStyle, "source">> = {
  "wigan athletic": { initials: "WIG", body: "#1D59AF", trim: "#FFFFFF", fg: "#FFFFFF" },
  kortrijk: { initials: "KOR", body: "#CA2027", trim: "#FFFFFF", fg: "#FFFFFF" },
  bahia: { initials: "BAH", body: "#006CB5", trim: "#ED3237", fg: "#FFFFFF" },
  cruzeiro: { initials: "CRU", body: "#2F529E", trim: "#FFFFFF", fg: "#FFFFFF" },
  "colorado rapids": { initials: "RAP", body: "#960A2C", trim: "#9CC2EA", fg: "#FFFFFF" },
  "real salt lake": { initials: "RSL", body: "#B30838", trim: "#013A81", fg: "#FFFFFF" },
  "san jose earthquakes": { initials: "SJE", body: "#0067B1", trim: "#000000", fg: "#FFFFFF" },
  "plymouth argyle": { initials: "PLY", body: "#005045", trim: "#FFFFFF", fg: "#FFFFFF" },
  "cercle brugge": { initials: "CER", body: "#06D81F", trim: "#000000", fg: "#000000" },
};

const NAME_ALIASES: Record<string, string> = {
  "brighton and hove albion": "brighton",
  hull: "hull city",
  coventry: "coventry city",
  "tottenham hotspur": "tottenham",
  "wolverhampton wanderers": "wolves",
  "west ham united": "west ham",
  psg: "paris saint germain",
  "inter milan": "inter",
  "internazionale": "inter",
  "sporting lisbon": "sporting cp",
  koln: "1 koln",
  cologne: "1 koln",
  "fc koln": "1 koln",
  "man city": "manchester city",
  "man utd": "manchester united",
  "man united": "manchester united",
  spurs: "tottenham",
  "barca": "barcelona",
  "athletic bilbao": "athletic club bilbao",
  "deportivo de a coruna": "deportivo la coruna",
  "espanyol": "rcd espanyol",
  "racing de santander": "racing santander",
  "nacional de madeira": "nacional",
  "vitoria de guimaraes": "vitoria guimaraes",
  "stuttgart": "vfb stuttgart",
  "mainz": "mainz 05",
  "elversberg": "sv elversberg",
  "paderborn": "sc paderborn",
};

function normaliseClubName(name: string): string {
  const key = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\b(fc|afc)\b/g, " ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return NAME_ALIASES[key] ?? key;
}

function deriveInitials(name: string): string {
  const cleaned = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z ]/g, " ")
    .replace(/\b(FC|AFC)\b/gi, " ");
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length >= 3) {
    return words
      .slice(0, 3)
      .map((w) => w[0])
      .join("")
      .toUpperCase();
  }
  if (words.length === 2) {
    const [a = "", b = ""] = words;
    return `${a.slice(0, 2)}${b.slice(0, 1)}`.toUpperCase();
  }
  return (words[0] ?? name).slice(0, 3).toUpperCase();
}

function hslToHex(h: number, s: number, l: number): string {
  const sn = s / 100;
  const ln = l / 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = sn * Math.min(ln, 1 - ln);
  const f = (n: number) =>
    ln - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const to = (x: number) =>
    Math.round(x * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${to(f(0))}${to(f(8))}${to(f(4))}`.toUpperCase();
}

// Deterministic auto-generated jersey: a stable hash of the normalised
// club name picks the hue, so the same club always renders the same
// colours — never random, never another club's jersey.
function autoGeneratedStyle(name: string, key: string): TeamStyle {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hue = Math.abs(hash) % 360;
  const body = hslToHex(hue, 62, 34);
  // Light complementary trim so collar / stripes / cuffs read clearly
  // against the body, with white initials on the mid-dark body.
  const trim = hslToHex((hue + 180) % 360, 55, 78);
  return { initials: deriveInitials(name), body, trim, fg: "#FFFFFF", source: "auto" };
}

function teamStyle(name: string): TeamStyle {
  const key = normaliseClubName(name);
  // 1. Verified library first.
  const verified = VERIFIED_JERSEYS[key];
  if (verified) return { ...verified, source: "library" };
  // 2. Data-source colours where available.
  const fromSource = SOURCE_JERSEYS[key];
  if (fromSource) return { ...fromSource, source: "source" };
  // 3. Deterministic auto-generated fallback.
  return autoGeneratedStyle(name, key);
}

function TeamAvatar({ name, size = 30 }: { name: string; size?: number }) {
  const style = teamStyle(name);
  const height = Math.round(size * 0.92);
  return (
    <span
      aria-hidden
      data-team={name}
      data-jersey-source={
        style.source === "auto"
          ? "auto-generated"
          : style.source === "source"
            ? "data-source"
            : "verified-library"
      }
      className="inline-flex shrink-0 select-none items-center justify-center"
      style={{ width: size, height }}
    >
      <svg
        viewBox="0 0 48 44"
        width={size}
        height={height}
        role="presentation"
        focusable="false"
      >
        {/* Jersey body: torso + short sleeves, one generic shirt shape. */}
        <path
          d="M17.5 4.5 L9 8 L3.5 19.5 L11 22.5 L11 39.5 Q11 41 12.5 41 L35.5 41 Q37 41 37 39.5 L37 22.5 L44.5 19.5 L39 8 L30.5 4.5 Q27.5 7.5 24 7.5 Q20.5 7.5 17.5 4.5 Z"
          fill={style.body}
          stroke="rgba(0,0,0,0.35)"
          strokeWidth="1"
          strokeLinejoin="round"
        />
        {/* Sleeve cuffs */}
        <path d="M4.9 16.9 L10.8 19.3 L11 22.5 L3.5 19.5 Z" fill={style.trim} />
        <path d="M43.1 16.9 L37.2 19.3 L37 22.5 L44.5 19.5 Z" fill={style.trim} />
        {/* Shoulder stripes */}
        <path
          d="M16.2 5.6 L9.8 8.6 M18.6 7.1 L12.4 9.9"
          stroke={style.trim}
          strokeWidth="1.6"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d="M31.8 5.6 L38.2 8.6 M29.4 7.1 L35.6 9.9"
          stroke={style.trim}
          strokeWidth="1.6"
          strokeLinecap="round"
          fill="none"
        />
        {/* Collar + placket */}
        <path
          d="M17.5 4.5 Q20.5 7.5 24 7.5 Q27.5 7.5 30.5 4.5 L28.8 9.2 Q26.4 11 24 11 Q21.6 11 19.2 9.2 Z"
          fill={style.trim}
        />
        <rect x="22.4" y="10.2" width="3.2" height="5.4" rx="0.8" fill={style.trim} />
        {/* Initials on the chest */}
        <text
          x="24"
          y="30.5"
          textAnchor="middle"
          fontFamily="inherit"
          fontWeight="800"
          fontSize="9"
          letterSpacing="-0.3"
          fill={style.fg}
        >
          {style.initials}
        </text>
      </svg>
    </span>
  );
}

// ---------------------------------------------------------------------------
// News — Midnight Badge: the lead story gets a big hero card (charcoal
// card, gold strip and gold accents, no photo), and every source name
// renders as a gold tag on charcoal.
// ---------------------------------------------------------------------------

function sourceTag(_source: string): { bg: string; fg: string } {
  return { bg: "#232323", fg: "#d9b877" };
}

function SourceTag({ source }: { source: string }) {
  const tag = sourceTag(source);
  return (
    <span
      className="inline-block rounded-full px-2 py-0.5 text-[11px] font-bold tracking-wide"
      style={{ background: tag.bg, color: tag.fg }}
    >
      {source}
    </span>
  );
}

function HeroArticle({ article }: { article: Article }) {
  return (
    <a
      href={article.url}
      target="_blank"
      rel="noreferrer"
      className="block overflow-hidden rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--surface)] no-underline"
    >
      <div aria-hidden className="h-1.5" style={{ background: "var(--accent)" }} />
      <div className="px-5 py-5">
        <p className="flex flex-wrap items-center gap-2">
          <span
            className="inline-block rounded-full px-2 py-0.5 text-[11px] font-extrabold tracking-widest"
            style={{ background: "var(--accent)", color: "#0e0e0e" }}
          >
            TOP STORY
          </span>
          <SourceTag source={article.source} />
          <span className="text-xs font-normal text-[var(--dim)]">
            {timeAgo(article.published_at)}
          </span>
        </p>
        <h2 className="mt-3 text-[28px] font-extrabold leading-[1.15] text-[var(--text)]">
          {article.headline}
        </h2>
        {article.snippet ? (
          <p className="mt-2 text-[15px] leading-relaxed text-[var(--dim)]">
            {article.snippet}
          </p>
        ) : null}
        <p className="mt-4 text-sm font-bold text-[var(--accent)]">
          Read full article →
        </p>
      </div>
    </a>
  );
}

function ArticleRow({ article }: { article: Article }) {
  return (
    <a
      href={article.url}
      target="_blank"
      rel="noreferrer"
      className="block rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--surface)] px-4 py-4 no-underline"
    >
      <p className="flex items-center gap-2 text-xs font-semibold tracking-wide">
        <SourceTag source={article.source} />
        <span className="font-normal text-[var(--dim)]">{timeAgo(article.published_at)}</span>
      </p>
      <h3 className="mt-2 font-serif text-lg leading-snug text-[var(--text)]">
        {article.headline}
      </h3>
      {article.snippet ? (
        <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-[var(--dim)]">
          {article.snippet}
        </p>
      ) : null}
      <p className="mt-2 text-xs font-bold text-[var(--accent)]">
        Read full article →
      </p>
    </a>
  );
}

// Searchable team filter for News — every club in all seven leagues,
// grouped by league. Type to search, tap a club and News becomes a
// tailored feed of stories about that club only; Clear returns to all
// news. Filtering happens server-side (getNews with `team`).
function TeamFilter({
  leagues,
  selected,
  onSelect,
  onClear,
}: {
  leagues: LeagueTeams[];
  selected: string | null;
  onSelect: (team: string) => void;
  onClear: () => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const q = query.trim().toLowerCase();
  const groups = leagues
    .map((l) => ({
      id: l.id,
      label: l.label,
      teams: [...new Set(l.teams)].filter(
        (team) => q === "" || team.toLowerCase().includes(q),
      ),
    }))
    .filter((g) => g.teams.length > 0);

  if (selected) {
    const selectedLeague =
      leagues.find((l) => l.teams.includes(selected))?.label ?? "";
    return (
      <div className="mb-4 flex items-center gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5">
        <TeamAvatar name={selected} size={30} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-bold text-[var(--text)]">
            {selected}
          </span>
          <span className="block text-xs text-[var(--dim)]">
            {selectedLeague ? `${selectedLeague} news only` : "News only"}
          </span>
        </span>
        <button
          type="button"
          onClick={onClear}
          aria-label="Clear team filter and show all news"
          className="flex shrink-0 items-center gap-1 rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold text-[var(--accent)]"
        >
          <X size={14} aria-hidden />
          Clear
        </button>
      </div>
    );
  }

  return (
    <div className="relative mb-4">
      <div className="flex items-center gap-2 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--surface)] px-3 py-2">
        <Search size={17} aria-hidden className="shrink-0 text-[var(--dim)]" />
        <input
          type="search"
          value={query}
          aria-label="Search teams to filter news"
          placeholder="Search teams — filter news to one club…"
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          className="min-w-0 flex-1 bg-transparent text-sm text-[var(--text)] outline-none placeholder:text-[var(--dim)]"
        />
        {query ? (
          <button
            type="button"
            aria-label="Clear team search"
            onClick={() => setQuery("")}
            className="shrink-0 text-[var(--dim)]"
          >
            <X size={16} aria-hidden />
          </button>
        ) : null}
      </div>
      {open ? (
        <div className="absolute inset-x-0 top-full z-20 mt-1 max-h-72 overflow-y-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] py-1 shadow-lg">
          {groups.length === 0 ? (
            <p className="px-3 py-3 text-sm text-[var(--dim)]">
              No team matches “{query}”.
            </p>
          ) : (
            groups.map((league) => (
              <div key={league.id}>
                <p className="px-3 pb-1 pt-2 text-[11px] font-extrabold tracking-widest text-[var(--accent)]">
                  {league.label.toUpperCase()}
                </p>
                {league.teams.map((team) => (
                  <button
                    key={team}
                    type="button"
                    onClick={() => {
                      onSelect(team);
                      setQuery("");
                      setOpen(false);
                    }}
                    className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-[var(--text)]"
                  >
                    <TeamAvatar name={team} size={26} />
                    {team}
                  </button>
                ))}
              </div>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}

// League filter — one shared choice for Fixtures, Results, Standings
// and Transfers. Premier League first / default.
function LeagueFilter({
  selected,
  onSelect,
}: {
  selected: LeagueId;
  onSelect: (league: LeagueId) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Choose a league"
      className="mb-4 flex gap-1.5 overflow-x-auto pb-1"
    >
      {LEAGUES.map((l) => {
        const active = selected === l.id;
        return (
          <button
            key={l.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onSelect(l.id)}
            className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-bold whitespace-nowrap sm:text-[13px] ${
              active
                ? "bg-[var(--accent)] text-[var(--on-accent)]"
                : "border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"
            }`}
          >
            {l.label}
          </button>
        );
      })}
    </div>
  );
}

function NewsView({
  articles,
  team,
  onClearTeam,
}: {
  articles: Article[];
  team: string | null;
  onClearTeam: () => void;
}) {
  if (articles.length === 0) {
    return team ? (
      <div className="py-14 text-center">
        <p className="font-serif text-xl text-[var(--text)]">
          No {team} headlines right now
        </p>
        <p className="mx-auto mt-2 max-w-xs text-sm text-[var(--dim)]">
          None of the latest stories mention {team}. Clear the filter to
          see all the news, or check back after the next refresh.
        </p>
        <button
          type="button"
          onClick={onClearTeam}
          className="mt-4 rounded-full border border-[var(--border)] px-4 py-2 text-sm font-bold text-[var(--accent)]"
        >
          Clear — show all news
        </button>
      </div>
    ) : (
      <div className="py-14 text-center">
        <p className="font-serif text-xl text-[var(--text)]">No headlines yet</p>
        <p className="mx-auto mt-2 max-w-xs text-sm text-[var(--dim)]">
          The latest didn't load. The app refreshes itself — the day's
          news will land here shortly.
        </p>
      </div>
    );
  }
  const [lead, ...rest] = articles;
  return (
    <div>
      {lead ? <HeroArticle article={lead} /> : null}
      <div className="mt-3 flex flex-col gap-3">
        {rest.map((a) => (
          <ArticleRow key={a.id} article={a} />
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function MatchRow({ fixture, followed }: { fixture: Fixture; followed: string }) {
  const played = fixture.home_score != null && fixture.away_score != null;
  const mine =
    fixture.home_team === followed || fixture.away_team === followed;
  return (
    <div className={`overflow-hidden px-2 py-3 ${mine ? "bg-[var(--surface-2)]" : ""}`}>
      {/* Always centred: equal 1fr sides around a fixed centre column,
          smaller names that can wrap, avatars kept small so nothing
          pushes the score/time off-centre or overflows. */}
      <div className="grid grid-cols-[1fr_3.75rem_1fr] items-center gap-1.5">
        <span className="flex min-w-0 items-center justify-end gap-1.5">
          <span className={`min-w-0 text-right text-[12px] leading-tight break-words sm:text-[13px] ${fixture.home_team === followed ? "font-bold text-[var(--accent)]" : "text-[var(--text)]"}`}>
            {fixture.home_team}
          </span>
          <TeamAvatar name={fixture.home_team} size={28} />
        </span>
        <span className="flex w-[3.75rem] items-center justify-center justify-self-center">
          {played ? (
            <span className="text-center font-serif text-lg font-bold text-[var(--text)]">
              {fixture.home_score} – {fixture.away_score}
            </span>
          ) : (
            <span
              className="rounded-full px-1.5 py-1 text-center text-[11px] font-extrabold whitespace-nowrap"
              style={{ background: "var(--accent)", color: "#0e0e0e" }}
            >
              {timeFmt.format(new Date(fixture.kickoff_utc))}
            </span>
          )}
        </span>
        <span className="flex min-w-0 items-center justify-start gap-1.5">
          <TeamAvatar name={fixture.away_team} size={28} />
          <span className={`min-w-0 text-left text-[12px] leading-tight break-words sm:text-[13px] ${fixture.away_team === followed ? "font-bold text-[var(--accent)]" : "text-[var(--text)]"}`}>
            {fixture.away_team}
          </span>
        </span>
      </div>
      <p className="mt-1 px-2 text-center text-xs text-[var(--dim)]">
        {kickoffLabel(fixture.kickoff_utc)}
        {fixture.venue ? ` · ${fixture.venue}` : ""}
      </p>
    </div>
  );
}

function FixturesView({
  fixtures,
  followed,
  mode,
  league,
  loading,
  onRetry,
}: {
  fixtures: Fixture[];
  followed: string;
  mode: "upcoming" | "results";
  league: LeagueId;
  loading: boolean;
  onRetry: () => void;
}) {
  const upcoming = fixtures
    .filter((f) => f.home_score == null)
    .sort((a, b) => a.round - b.round || a.kickoff_utc.localeCompare(b.kickoff_utc));
  const results = fixtures
    .filter((f) => f.home_score != null)
    .sort((a, b) => b.round - a.round || b.kickoff_utc.localeCompare(a.kickoff_utc));
  const list = mode === "upcoming" ? upcoming : results;

  const groups = new Map<number, Fixture[]>();
  for (const f of list) {
    const g = groups.get(f.round) ?? [];
    g.push(f);
    groups.set(f.round, g);
  }

  return (
    <div className="mx-auto w-full max-w-xl">
      {list.length === 0 ? (
        loading ? (
          <p className="py-12 text-center text-sm text-[var(--dim)]">
            Loading {leagueLabel(league)} fixtures…
          </p>
        ) : (
          <div className="py-12 text-center">
            <p className="text-sm text-[var(--dim)]">
              {mode === "upcoming"
                ? `No upcoming ${leagueLabel(league)} fixtures loaded yet.`
                : `No ${leagueLabel(league)} results loaded yet.`}
            </p>
            <button
              type="button"
              onClick={onRetry}
              className="mt-4 rounded-full border border-[var(--border)] px-4 py-2 text-sm font-bold text-[var(--accent)]"
            >
              Try again
            </button>
          </div>
        )
      ) : (
        [...groups.entries()].map(([round, matches]) => (
          <section key={round} className="mb-5">
            <h3 className="mb-1 flex items-baseline justify-between text-center font-serif text-base text-[var(--text)]">
              <span className="flex items-center gap-2">
                <span
                  aria-hidden
                  className="inline-block h-4 w-1 rounded-full"
                  style={{ background: "var(--accent)" }}
                />
                {league === "champions-league" ? `Matchday ${round}` : `Round ${round}`}
              </span>
              {mode === "upcoming" && matches[0] ? (
                <span className="text-xs font-sans font-normal text-[var(--dim)]">
                  {dayFmt.format(new Date(matches[0].kickoff_utc))}
                </span>
              ) : null}
            </h3>
            <div className="divide-y divide-[var(--border-soft)] rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--surface)]">
              {matches.map((f) => (
                <MatchRow key={f.id} fixture={f} followed={followed} />
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Standings
// ---------------------------------------------------------------------------

function zoneColor(zone: string): string | null {
  const z = zone.toLowerCase();
  if (z.includes("round of 16")) return "var(--accent)";
  if (z.includes("knockout")) return "var(--border)";
  if (z.includes("eliminated")) return "var(--loss)";
  if (z.includes("champions league")) return "var(--accent)";
  if (z.includes("europa league")) return "var(--border)";
  if (z.includes("conference")) return "var(--dim)";
  if (z.includes("relegation")) return "var(--loss)";
  return null;
}

function FormDots({ form }: { form: string }) {
  const letters = form.slice(-5).split("");
  if (letters.length === 0) return <span className="text-[var(--dim)]">—</span>;
  return (
    <span className="flex gap-1" aria-label={`Form: ${form}`}>
      {letters.map((l, i) => (
        <span
          key={i}
          className="flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-bold text-white"
          style={{
            background:
              l === "W"
                ? "var(--win)"
                : l === "L"
                  ? "var(--loss)"
                  : "var(--draw)",
          }}
        >
          {l}
        </span>
      ))}
    </span>
  );
}

function StandingsView({
  standings,
  followed,
  updatedAt,
  league,
  loading,
  onRetry,
}: {
  standings: Standing[];
  followed: string;
  updatedAt: string | null;
  league: LeagueId;
  loading: boolean;
  onRetry: () => void;
}) {
  if (standings.length === 0) {
    if (loading) {
      return (
        <p className="py-12 text-center text-sm text-[var(--dim)]">
          Loading the {leagueLabel(league)} table…
        </p>
      );
    }
    return (
      <div className="py-12 text-center">
        <p className="text-sm text-[var(--dim)]">
          The {leagueLabel(league)} table hasn't loaded yet.
        </p>
        <button
          type="button"
          onClick={onRetry}
          className="mt-4 rounded-full border border-[var(--border)] px-4 py-2 text-sm font-bold text-[var(--accent)]"
        >
          Try again
        </button>
      </div>
    );
  }
  // Legend from the zones actually present in this league's table, in
  // rank order — each league qualifies for different competitions.
  const legend: { label: string; color: string }[] = [];
  for (const s of standings) {
    if (!s.zone) continue;
    const color = zoneColor(s.zone);
    if (!color) continue;
    if (!legend.some((l) => l.label === s.zone)) {
      legend.push({ label: s.zone, color });
    }
  }
  return (
    <div>
      {/* Minimal ladder by default: # / Team / P / W / D / L / Pts fill
          the screen exactly — no overflow, no squashing. The table is
          the visible width PLUS the extra columns (GD 2.5rem + GF
          2.5rem + GA 2.5rem + Form 7rem = 14.5rem), laid out fixed so
          the numeric columns never shrink and the Team column absorbs
          all the flexible space (long names truncate instead of
          pushing Pts off screen). GD / GF / GA / Form start exactly at
          the right edge — not visible at rest — and are only revealed
          by sliding the table across horizontally. Same for every
          league, since every league renders through this view. */}
      <div
        className="overflow-x-auto rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--surface)]"
        aria-label="League table — slide sideways for goal difference, goals for, goals against and form"
      >
        <table
          className="border-collapse text-sm"
          style={{ width: "calc(100% + 14.5rem)", tableLayout: "fixed" }}
        >
          <colgroup>
            <col style={{ width: "1.75rem" }} />
            <col />
            <col style={{ width: "1.75rem" }} />
            <col style={{ width: "1.75rem" }} />
            <col style={{ width: "1.75rem" }} />
            <col style={{ width: "1.75rem" }} />
            <col style={{ width: "2.375rem" }} />
            <col style={{ width: "2.5rem" }} />
            <col style={{ width: "2.5rem" }} />
            <col style={{ width: "2.5rem" }} />
            <col style={{ width: "7rem" }} />
          </colgroup>
          <thead>
            <tr className="border-b border-[var(--border-soft)] text-left text-xs text-[var(--dim)]">
              <th scope="col" className="py-2 pl-3 pr-1 font-medium">#</th>
              <th scope="col" className="py-2 pr-1 font-medium">Team</th>
              <th scope="col" className="py-2 text-center font-medium">P</th>
              <th scope="col" className="py-2 text-center font-medium">W</th>
              <th scope="col" className="py-2 text-center font-medium">D</th>
              <th scope="col" className="py-2 text-center font-medium">L</th>
              <th scope="col" className="py-2 text-center font-medium">Pts</th>
              <th scope="col" className="py-2 text-center font-medium">GD</th>
              <th scope="col" className="py-2 text-center font-medium">GF</th>
              <th scope="col" className="py-2 text-center font-medium">GA</th>
              <th scope="col" className="py-2 pr-3 font-medium">Form</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-soft)]">
            {standings.map((s) => {
              const zone = zoneColor(s.zone);
              const mine = s.team === followed;
              const leftColour = mine ? "var(--accent)" : zone;
              return (
                <tr
                  key={s.team}
                  className={mine ? "bg-[var(--surface-2)]" : ""}
                  style={
                    leftColour
                      ? { boxShadow: `inset 3px 0 0 ${leftColour}` }
                      : undefined
                  }
                >
                  <td className="py-2 pl-3 pr-1 font-semibold text-[var(--text)]">{s.rank}</td>
                  <td className="min-w-0 py-2 pr-1">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <TeamAvatar name={s.team} size={26} />
                      <span
                        className={`min-w-0 truncate text-[13px] ${mine ? "font-bold text-[var(--accent)]" : "text-[var(--text)]"}`}
                      >
                        {s.team}
                      </span>
                    </span>
                  </td>
                  <td className="py-2 text-center text-[var(--dim)]">{s.played}</td>
                  <td className="py-2 text-center text-[var(--dim)]">{s.won}</td>
                  <td className="py-2 text-center text-[var(--dim)]">{s.drawn}</td>
                  <td className="py-2 text-center text-[var(--dim)]">{s.lost}</td>
                  <td className="py-2 text-center font-bold text-[var(--text)]">{s.points}</td>
                  <td className="py-2 text-center text-[var(--dim)]">
                    {s.goal_difference > 0 ? `+${s.goal_difference}` : s.goal_difference}
                  </td>
                  <td className="py-2 text-center text-[var(--dim)]">{s.goals_for}</td>
                  <td className="py-2 text-center text-[var(--dim)]">{s.goals_against}</td>
                  <td className="py-2 pr-3">
                    <FormDots form={s.form} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-[var(--dim)]" aria-hidden>
        Slide the table across for GD, GF, GA and form →
      </p>
      {legend.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--dim)]">
          {legend.map((l) => (
            <span key={l.label}>
              <span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: l.color }} />
              {l.label}
            </span>
          ))}
        </div>
      ) : null}
      {updatedAt ? (
        <p className="mt-2 text-xs text-[var(--dim)]">
          Table updated{" "}
          {Number.isNaN(Date.parse(updatedAt))
            ? updatedAt
            : new Intl.DateTimeFormat(undefined, {
                day: "numeric",
                month: "short",
                hour: "numeric",
                minute: "2-digit",
              }).format(new Date(updatedAt))}
        </p>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Fixtures tab — one single row of three sub-tabs, like Transfers:
// Fixtures (upcoming matches — "Fixtures" and "Upcoming" are the same
// thing), Results (played matches), and Standings (the table).
// ---------------------------------------------------------------------------

function FixturesTabView({
  fixtures,
  standings,
  followed,
  standingsUpdatedAt,
  league,
  onLeagueChange,
  mode,
  onModeChange,
  loading,
  onRetry,
}: {
  fixtures: Fixture[];
  standings: Standing[];
  followed: string;
  standingsUpdatedAt: string | null;
  league: LeagueId;
  onLeagueChange: (league: LeagueId) => void;
  // Sub-tab lives in App state (persisted), so a data refresh or a tab
  // switch away and back never resets it to "Fixtures".
  mode: FixturesMode;
  onModeChange: (mode: FixturesMode) => void;
  loading: boolean;
  onRetry: () => void;
}) {
  const modes = [
    { id: "fixtures", label: "Fixtures" },
    { id: "results", label: "Results" },
    { id: "standings", label: "Standings" },
  ] as const;
  return (
    <div>
      <LeagueFilter selected={league} onSelect={onLeagueChange} />
      <div
        role="tablist"
        aria-label="Fixtures, results or standings"
        className="mx-auto mb-4 grid w-full max-w-xl grid-cols-3 gap-1 rounded-[var(--radius)] bg-[var(--surface)] p-1"
      >
        {modes.map((m) => (
          <button
            key={m.id}
            role="tab"
            aria-selected={mode === m.id}
            onClick={() => onModeChange(m.id)}
            className={`rounded-md px-1 py-2 text-[12px] font-semibold sm:text-sm ${
              mode === m.id
                ? "bg-[var(--accent)] text-[var(--on-accent)]"
                : "text-[var(--dim)]"
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>
      {mode === "standings" ? (
        <StandingsView
          standings={standings}
          followed={followed}
          updatedAt={standingsUpdatedAt}
          league={league}
          loading={loading}
          onRetry={onRetry}
        />
      ) : (
        <FixturesView
          fixtures={fixtures}
          followed={followed}
          mode={mode === "fixtures" ? "upcoming" : "results"}
          league={league}
          loading={loading}
          onRetry={onRetry}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Transfers — three sub-tabs that are never mixed: confirmed Transfer News,
// Rumours (every item labelled RUMOUR, with who reported it), and Completed
// Transfers (done deals only, like a results list).
// ---------------------------------------------------------------------------

function RumourRow({ rumour }: { rumour: Rumour }) {
  return (
    <a
      href={rumour.url}
      target="_blank"
      rel="noreferrer"
      className="block rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--surface)] px-4 py-4 no-underline"
    >
      <p className="flex flex-wrap items-center gap-2 text-xs font-semibold tracking-wide">
        <span
          className="inline-block rounded-full border border-dashed border-[var(--accent)] px-2 py-0.5 text-[11px] font-extrabold tracking-widest text-[var(--accent)]"
        >
          RUMOUR
        </span>
        <SourceTag source={rumour.source} />
        <span className="font-normal text-[var(--dim)]">{timeAgo(rumour.published_at)}</span>
      </p>
      <h3 className="mt-2 font-serif text-lg leading-snug text-[var(--text)]">
        {rumour.headline}
      </h3>
      {rumour.snippet ? (
        <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-[var(--dim)]">
          {rumour.snippet}
        </p>
      ) : null}
      <p className="mt-2 text-xs text-[var(--dim)]">
        Reported by {rumour.reported_by} — unconfirmed, not a done deal.
      </p>
      <p className="mt-1 text-xs font-bold text-[var(--accent)]">
        Read the report →
      </p>
    </a>
  );
}

function CompletedDealRow({ deal }: { deal: CompletedDeal }) {
  return (
    <div className="px-4 py-3">
      <div className="flex items-baseline justify-between gap-3">
        <p className="min-w-0 font-bold text-[var(--text)]">{deal.player}</p>
        {deal.fee ? (
          <span
            className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-extrabold whitespace-nowrap"
            style={{ background: "var(--accent)", color: "#0e0e0e" }}
          >
            {deal.fee}
          </span>
        ) : (
          <span className="shrink-0 text-[11px] whitespace-nowrap text-[var(--dim)]">
            Fee not reported
          </span>
        )}
      </div>
      <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px] text-[var(--text)]">
        <TeamAvatar name={deal.from_club} size={24} />
        <span>{deal.from_club}</span>
        <ArrowRight size={14} aria-hidden className="shrink-0 text-[var(--accent)]" />
        <TeamAvatar name={deal.to_club} size={24} />
        <span>{deal.to_club}</span>
      </div>
      <p className="mt-1 text-xs text-[var(--dim)]">{deal.deal_date}</p>
    </div>
  );
}

// January 2027 transfer window — Premier League opens 1 January 2027,
// closes 1 February 2027. The banner is deliberately minimal: just the
// line "Transfer market opens" with the days/hours timer underneath.
// Before it opens the timer counts down to the opening; once open it
// counts down the days left until it closes; after that it shows the
// market as closed.
const WINDOW_OPEN_MS = Date.parse("2027-01-01T00:00:00Z");
const WINDOW_CLOSE_MS = Date.parse("2027-02-01T00:00:00Z");

function daysHours(ms: number): { days: number; hours: number } {
  const total = Math.max(0, ms);
  return {
    days: Math.floor(total / 86_400_000),
    hours: Math.floor((total % 86_400_000) / 3_600_000),
  };
}

function WindowCountdown() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  const open = now < WINDOW_OPEN_MS;
  const closed = now >= WINDOW_CLOSE_MS;
  const target = open
    ? daysHours(WINDOW_OPEN_MS - now)
    : daysHours(WINDOW_CLOSE_MS - now);

  return (
    <div
      role="timer"
      aria-label={
        closed
          ? "The transfer market closed on 1 February 2027"
          : open
            ? `Transfer market opens in ${target.days} days and ${target.hours} hours`
            : `Transfer market open, ${target.days} days and ${target.hours} hours left until it closes`
      }
      className="mb-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-4 text-center"
    >
      <p className="font-serif text-lg font-bold text-[var(--text)]">
        {closed ? "Transfer market closed" : open ? "Transfer market opens" : "Transfer market open"}
      </p>
      {!closed && (
        <p className="mt-1 font-serif text-xl font-bold text-[var(--accent)]">
          {target.days} {target.days === 1 ? "day" : "days"}
          {" · "}
          {target.hours} {target.hours === 1 ? "hr" : "hrs"}
          {open ? "" : " left"}
        </p>
      )}
    </div>
  );
}

function TransfersView({
  news,
  rumours,
  completed,
  mode,
  onModeChange,
}: {
  news: Article[];
  rumours: Rumour[];
  completed: CompletedDeal[];
  // Sub-tab lives in App state (persisted), so a data refresh or a tab
  // switch away and back never resets it to "Transfer News".
  mode: TransfersMode;
  onModeChange: (mode: TransfersMode) => void;
}) {
  const modes = [
    { id: "news", label: "Transfer News" },
    { id: "rumours", label: "Rumours" },
    { id: "completed", label: "Completed" },
  ] as const;
  return (
    <div>
      {/* One combined tracker for every league — no league picker here
          by design. The header makes that clear up front. */}
      <div className="mb-4 text-center">
        <h2 className="font-serif text-2xl font-bold text-[var(--text)]">
          The Transfer Tracker
        </h2>
        <p className="mx-auto mt-1 max-w-md text-sm leading-relaxed text-[var(--dim)]">
          Every league, one list — confirmed moves, rumours and done
          deals from across all seven competitions, newest first.
        </p>
      </div>
      <WindowCountdown />
      <div
        role="tablist"
        aria-label="Transfer lists"
        className="mb-4 grid grid-cols-3 gap-1 rounded-[var(--radius)] bg-[var(--surface)] p-1"
      >
        {modes.map((m) => (
          <button
            key={m.id}
            role="tab"
            aria-selected={mode === m.id}
            onClick={() => onModeChange(m.id)}
            className={`rounded-md px-1 py-2 text-[12px] font-semibold sm:text-sm ${
              mode === m.id
                ? "bg-[var(--accent)] text-[var(--on-accent)]"
                : "text-[var(--dim)]"
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>

      {mode === "news" ? (
        news.length === 0 ? (
          <div className="py-14 text-center">
            <p className="font-serif text-xl text-[var(--text)]">No confirmed transfer news</p>
            <p className="mx-auto mt-2 max-w-xs text-sm text-[var(--dim)]">
              Nothing confirmed has been reported by the allowlisted
              sources across any league right now. Confirmed
              deals and agreed moves will land here — rumours stay in the
              Rumours tab.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {news.map((a) => (
              <ArticleRow key={a.id} article={a} />
            ))}
          </div>
        )
      ) : null}

      {mode === "rumours" ? (
        rumours.length === 0 ? (
          <div className="py-14 text-center">
            <p className="font-serif text-xl text-[var(--text)]">No rumours doing the rounds</p>
            <p className="mx-auto mt-2 max-w-xs text-sm text-[var(--dim)]">
              No transfer rumours from the gossip columns
              right now, in any league. When they appear, every one is labelled RUMOUR
              with who reported it — never presented as fact.
            </p>
          </div>
        ) : (
          <div>
            <p className="mb-3 text-xs leading-relaxed text-[var(--dim)]">
              Unconfirmed reports only — a rumour is not a done deal, and
              nothing here is presented as fact.
            </p>
            <div className="flex flex-col gap-3">
              {rumours.map((r) => (
                <RumourRow key={r.id} rumour={r} />
              ))}
            </div>
          </div>
        )
      ) : null}

      {mode === "completed" ? (
        completed.length === 0 ? (
          <div className="py-14 text-center">
            <p className="font-serif text-xl text-[var(--text)]">No completed transfers listed</p>
            <p className="mx-auto mt-2 max-w-xs text-sm text-[var(--dim)]">
              BBC Sport's done-deals list has no deals
              to show right now. Done deals only here — no rumours, no
              speculation.
            </p>
          </div>
        ) : (
          <div>
            <div className="divide-y divide-[var(--border-soft)] rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--surface)]">
              {completed.map((d) => (
                <CompletedDealRow key={d.id} deal={d} />
              ))}
            </div>
            {completed[0] ? (
              <p className="mt-3 text-xs text-[var(--dim)]">
                Done deals as listed by{" "}
                <a
                  href={completed[0].source_url}
                  target="_blank"
                  rel="noreferrer"
                  className="font-bold text-[var(--accent)]"
                >
                  BBC Sport
                </a>{" "}
                — deals from every league in the tracker
                , fees shown exactly as reported there.
              </p>
            ) : null}
          </div>
        )
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Podcasts — the verified library (27 shows, grouped by league), plus
// the thin pill player. Listening happens via the creator's own feed:
// "Play here" streams the latest episode's audio straight from the
// creator's own host (the enclosure in the show's official RSS feed)
// behind the pill — no embed card, no audio hosted by this app, and
// the listen counts at the source. "Subscribe" goes to the show's
// official subscribe page (Apple Podcasts / the creator's page).
// Full credit stays with the creators / publishers named on every
// card. A show with no verified playable feed episode gets NO Play
// here button at all — Subscribe only.
// ---------------------------------------------------------------------------

function episodeDateLabel(iso: string): string {
  if (!iso) return "";
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(d);
}

function PodcastCard({
  show,
  isActive,
  activeAudioUrl,
  onPlayHere,
  onPlayEpisode,
}: {
  show: PodcastShow;
  isActive: boolean;
  activeAudioUrl: string | null;
  onPlayHere: (show: PodcastShow) => void;
  onPlayEpisode: (show: PodcastShow, entry: PodcastEpisodeEntry) => void;
}) {
  const episode: PodcastEpisode | undefined = PODCAST_EPISODES[show.id];
  const subscribeUrl: string | undefined = PODCAST_SUBSCRIBE_URLS[show.id];
  const episodes: PodcastEpisodeEntry[] =
    PODCAST_EPISODE_LISTS[show.id] ?? [];
  const [expanded, setExpanded] = useState(false);
  return (
    <div
      className={`rounded-[var(--radius)] border bg-[var(--surface)] px-4 py-3 ${
        isActive ? "border-[var(--border)]" : "border-[var(--border-soft)]"
      }`}
    >
      {episodes.length > 0 ? (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          aria-label={`${show.name} — ${expanded ? "hide" : "show"} the 5 latest episodes`}
          className="block w-full text-left"
        >
          <span className="flex items-start justify-between gap-2">
            <span className="font-serif text-lg leading-snug text-[var(--text)]">
              {show.name}
            </span>
            <span className="mt-1 flex shrink-0 items-center gap-1 text-xs font-bold whitespace-nowrap text-[var(--accent)]">
              {expanded ? "Hide episodes" : "More episodes"}
              <ChevronDown
                size={15}
                aria-hidden
                className={`shrink-0 ${expanded ? "rotate-180" : ""}`}
              />
            </span>
          </span>
          <span className="mt-0.5 block text-sm leading-snug text-[var(--dim)]">
            {show.hosts}
          </span>
          <span className="mt-1 block text-xs text-[var(--dim)]">
            {show.publisher} · {show.frequency} · {show.latest}
          </span>
        </button>
      ) : (
        <>
          <h3 className="font-serif text-lg leading-snug text-[var(--text)]">
            {show.name}
          </h3>
          <p className="mt-0.5 text-sm leading-snug text-[var(--dim)]">
            {show.hosts}
          </p>
          <p className="mt-1 text-xs text-[var(--dim)]">
            {show.publisher} · {show.frequency} · {show.latest}
          </p>
        </>
      )}
      <p className="mt-2 flex flex-wrap items-center gap-1.5">
        <span className="inline-block rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[11px] font-bold tracking-wide text-[var(--dim)]">
          {show.language}
        </span>
        <span className="inline-block rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[11px] font-bold tracking-wide text-[var(--dim)]">
          {show.access}
        </span>
      </p>
      <p className="mt-2.5 flex flex-wrap items-center gap-2">
        {episode ? (
          <button
            type="button"
            onClick={() => onPlayHere(show)}
            aria-label={`Play the latest episode of ${show.name} here`}
            className="flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-bold"
            style={{ background: "var(--accent)", color: "#0e0e0e" }}
          >
            <Play size={15} aria-hidden />
            Play here
          </button>
        ) : null}
        {subscribeUrl ? (
          <a
            href={subscribeUrl}
            target="_blank"
            rel="noreferrer"
            aria-label={`Subscribe to ${show.name}`}
            className="flex items-center gap-1.5 rounded-full border border-[var(--border-soft)] px-3.5 py-1.5 text-sm font-bold text-[var(--text)] no-underline"
          >
            <BellPlus size={14} aria-hidden />
            Subscribe
          </a>
        ) : null}
      </p>
      {expanded && episodes.length > 0 ? (
        <ul className="mt-1 divide-y divide-[var(--border-soft)] border-t border-[var(--border-soft)]">
          {episodes.map((entry) => {
            const isCurrent = activeAudioUrl === entry.audioUrl;
            return (
              <li
                key={entry.audioUrl}
                className="flex items-center gap-2.5 py-2"
              >
                <button
                  type="button"
                  onClick={() => onPlayEpisode(show, entry)}
                  aria-label={`Play episode: ${entry.title}`}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
                  style={
                    isCurrent
                      ? {
                          background: "var(--accent)",
                          color: "#0e0e0e",
                        }
                      : {
                          border: "1px solid var(--border)",
                          color: "var(--accent)",
                        }
                  }
                >
                  <Play size={13} aria-hidden className="ml-0.5" />
                </button>
                <span className="min-w-0 flex-1">
                  <span
                    className={`block truncate text-[13px] leading-snug ${
                      isCurrent
                        ? "font-bold text-[var(--accent)]"
                        : "text-[var(--text)]"
                    }`}
                  >
                    {entry.title}
                  </span>
                  <span className="block text-[11px] leading-snug text-[var(--dim)]">
                    {episodeDateLabel(entry.dateIso)}
                    {entry.durationSecs > 0
                      ? ` · ${formatClock(entry.durationSecs)}`
                      : ""}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

function PodcastsView({
  activeShowId,
  activeAudioUrl,
  onPlayHere,
  onPlayEpisode,
}: {
  activeShowId: string | null;
  activeAudioUrl: string | null;
  onPlayHere: (show: PodcastShow) => void;
  onPlayEpisode: (show: PodcastShow, entry: PodcastEpisodeEntry) => void;
}) {
  return (
    <div>
      <h2 className="mb-4 text-center font-serif text-2xl font-bold text-[var(--text)]">
        Podcast Library
      </h2>
      {PODCAST_GROUPS.map((group) => (
        <section key={group.id} className="mb-5">
          <h3 className="mb-2 flex items-center gap-2 font-serif text-base text-[var(--text)]">
            <span
              aria-hidden
              className="inline-block h-4 w-1 rounded-full"
              style={{ background: "var(--accent)" }}
            />
            {group.label}
          </h3>
          {group.note ? (
            <p className="mb-2 text-xs leading-relaxed text-[var(--dim)]">
              {group.note}
            </p>
          ) : null}
          <div className="flex flex-col gap-2.5">
            {group.shows.map((show) => (
              <PodcastCard
                key={show.id}
                show={show}
                isActive={activeShowId === show.id}
                activeAudioUrl={activeAudioUrl}
                onPlayHere={onPlayHere}
                onPlayEpisode={onPlayEpisode}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Pill player — the ONLY player UI: one thin pill fixed just above the
// footer tabs, Midnight Badge dark + gold. There is no embed card
// anywhere (the Apple Podcasts embed was removed completely). The
// audio itself is a hidden <audio> element (rendered by App, never
// visible) streaming the episode file from the creator's own host;
// every control here drives that real audio: play / pause, skip back
// 10s, skip forward 30s, a seekable progress bar, and the time as
// elapsed / total. The total is the episode's real duration — the
// feed's itunes:duration until the audio loads, then the duration the
// audio itself reports. Nothing is invented and no fake progress is
// shown. The pill only exists while a show is loaded; Close stops
// the audio and hides the pill.
// ---------------------------------------------------------------------------

function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

// Two-letter monogram — only the fallback for the pill's small
// avatar if the show's own artwork image cannot load.
function showInitials(name: string): string {
  const words = name
    .replace(/[^A-Za-z0-9 ]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const first = words[0] ?? "";
  const second = words[1] ?? "";
  const a = first.charAt(0);
  const b = second.charAt(0) || first.charAt(1);
  return (a + b).toUpperCase();
}

interface PlayerEpisode {
  title: string;
  audioUrl: string;
  durationSecs: number;
}

// Skip back / forward — the circular arrow is drawn large (36px in a
// 44px button) so its ring wraps cleanly AROUND the number: the ring's
// clear inside is about 26px across, and the number sits exactly in the
// centre of the ring at a readable 11px, with clear space on every side
// — the arrow never touches or overlaps it. The paths are the standard
// rotate-ccw / rotate-cw shapes (same geometry as Lucide's icons),
// drawn inline so the ring can be sized independently of the number.
function SkipButton({
  seconds,
  direction,
  onSkip,
}: {
  seconds: number; // 10 back, 30 forward
  direction: "back" | "forward";
  onSkip: (deltaSeconds: number) => void;
}) {
  const back = direction === "back";
  return (
    <button
      type="button"
      onClick={() => onSkip(back ? -seconds : seconds)}
      aria-label={
        back
          ? `Skip back ${seconds} seconds`
          : `Skip forward ${seconds} seconds`
      }
      className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--dim)]"
    >
      <svg
        viewBox="0 0 24 24"
        width={36}
        height={36}
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
        focusable="false"
      >
        {back ? (
          <>
            <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
            <path d="M3 3v5h5" />
          </>
        ) : (
          <>
            <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
            <path d="M21 3v5h-5" />
          </>
        )}
      </svg>
      <span
        aria-hidden
        className="absolute inset-0 flex items-center justify-center text-[11px] font-extrabold leading-none text-[var(--text)]"
      >
        {seconds}
      </span>
    </button>
  );
}

function PillPlayer({
  show,
  episode,
  playing,
  currentTime,
  duration,
  failed,
  onToggle,
  onSkip,
  onSeek,
  onClose,
}: {
  show: PodcastShow;
  episode: PlayerEpisode;
  playing: boolean;
  currentTime: number;
  duration: number;
  failed: boolean;
  onToggle: () => void;
  onSkip: (deltaSeconds: number) => void;
  onSeek: (seconds: number) => void;
  onClose: () => void;
}) {
  const total = duration > 0 ? duration : episode.durationSecs;
  const artwork: string | undefined = PODCAST_ARTWORK[show.id];
  const [artworkFailed, setArtworkFailed] = useState(false);
  return (
    <div
      role="region"
      aria-label={`Podcast player — ${show.name}: ${episode.title}`}
      className="pointer-events-auto flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 shadow-lg"
    >
      {/* Small avatar — the show's own artwork; the initials monogram
          is just the fallback if the artwork cannot load. */}
      {artwork && !artworkFailed ? (
        <img
          src={artwork}
          alt=""
          width={36}
          height={36}
          onError={() => setArtworkFailed(true)}
          className="h-9 w-9 shrink-0 rounded-full border border-[var(--border)] object-cover"
        />
      ) : (
        <span
          aria-hidden
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface-2)] text-[11px] font-extrabold tracking-wide text-[var(--accent)]"
        >
          {showInitials(show.name)}
        </span>
      )}
      <SkipButton seconds={10} direction="back" onSkip={onSkip} />
      <button
        type="button"
        onClick={onToggle}
        disabled={failed}
        aria-label={playing ? `Pause ${show.name}` : `Play ${show.name}`}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full disabled:opacity-40"
        style={{ background: "var(--accent)", color: "#0e0e0e" }}
      >
        {playing ? (
          <Pause size={18} aria-hidden />
        ) : (
          <Play size={18} aria-hidden className="ml-0.5" />
        )}
      </button>
      <SkipButton seconds={30} direction="forward" onSkip={onSkip} />
      {failed ? (
        <span className="min-w-0 flex-1 truncate px-1 text-[11px] text-[var(--dim)]">
          Couldn't play this episode
        </span>
      ) : (
        <>
          <input
            type="range"
            min={0}
            max={total}
            step={1}
            value={Math.min(currentTime, total)}
            onChange={(e) => onSeek(Number(e.target.value))}
            aria-label={`Seek — ${formatClock(currentTime)} of ${formatClock(total)}`}
            className="h-4 min-w-[2.5rem] flex-1 cursor-pointer"
            style={{ accentColor: "var(--accent)" }}
          />
          <span className="shrink-0 whitespace-nowrap text-[11px] font-bold tabular-nums text-[var(--text)]">
            {formatClock(currentTime)} / {formatClock(total)}
          </span>
        </>
      )}
      <button
        type="button"
        onClick={onClose}
        aria-label="Close podcast player"
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--dim)]"
      >
        <X size={16} aria-hidden />
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Install — the ChipKick Football badge is the home-screen icon (the
// manifest and PNG sizes live in client/public/, wired up in
// client/index.html). Two ways in:
//   1. A pop-up on FIRST load only. The moment it is dismissed, or the
//      install is accepted / completes, a localStorage flag is set and
//      it never appears again on this device.
//   2. A permanent "Install app" button in the hamburger menu, so the
//      app can be installed from there any time later.
// On Chrome / Android the browser's own beforeinstallprompt event is
// captured and fired from either control. Where the browser never
// offers that event (iOS Safari, in-app webviews), the controls show
// the Add to Home Screen steps instead — honest instructions, never a
// button that pretends to install.
// ---------------------------------------------------------------------------

const INSTALL_SEEN_KEY = "chipkick:install-seen:v1";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

// Captured at module scope: beforeinstallprompt can fire before React
// finishes mounting, and a listener attached in an effect could miss
// it. The App subscribes for changes via installPromptListeners.
let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
let installCompletedFlag = false;
const installPromptListeners = new Set<() => void>();

function notifyInstallListeners() {
  for (const fn of installPromptListeners) fn();
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstallPrompt = e as BeforeInstallPromptEvent;
    notifyInstallListeners();
  });
  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    installCompletedFlag = true;
    try {
      window.localStorage.setItem(INSTALL_SEEN_KEY, "1");
    } catch {
      // Storage unavailable — nothing more we can do.
    }
    notifyInstallListeners();
  });
}

function isStandaloneApp(): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (window.matchMedia("(display-mode: standalone)").matches) return true;
  } catch {
    // fall through to the iOS check
  }
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return nav.standalone === true;
}

function isIosDevice(): boolean {
  if (typeof window === "undefined") return false;
  return (
    /iphone|ipad|ipod/i.test(window.navigator.userAgent) ||
    (window.navigator.platform === "MacIntel" &&
      window.navigator.maxTouchPoints > 1)
  );
}

function loadInstallSeen(): boolean {
  try {
    return window.localStorage.getItem(INSTALL_SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

function markInstallSeen() {
  try {
    window.localStorage.setItem(INSTALL_SEEN_KEY, "1");
  } catch {
    // Storage unavailable — nothing more we can do.
  }
}

// ---------------------------------------------------------------------------
// App shell — wordmark header (Unbounded, exact "ChipKick" casing),
// tab bar in the footer.
// The layered accuracy system still runs behind every refresh on the
// server (fail-closed: bad data never overwrites the last good cache);
// it just isn't displayed in the app any more.
// ---------------------------------------------------------------------------

export function App() {
  // View state is restored from localStorage on load and saved on every
  // change, so no kind of refresh — the app's background refresh, a
  // browser reload, pull-to-refresh — can revert the user to News.
  const [initialView] = useState<ViewState>(loadViewState);
  const [tab, setTab] = useState<Tab>(initialView.tab);
  const [menuOpen, setMenuOpen] = useState(false);
  // Whole-app search — opened by the magnifying-glass button at the
  // top right of the header (same size / position as the hamburger on
  // the left). It searches the app's own real content only: cached
  // news headlines, every league's fixtures, the combined transfers
  // tracker, the team list and the podcast library.
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [menuSection, setMenuSection] = useState<"how" | "about" | null>(null);
  // Install pop-up + menu button state (see the install section
  // above). `installSeen` starts from the stored flag; dismissing the
  // pop-up or completing an install sets it for good. The pop-up waits
  // a moment after first load so the browser's deferred install
  // prompt has a chance to arrive before the pop-up decides what its
  // Install button can do.
  const [installSeen, setInstallSeen] = useState<boolean>(loadInstallSeen);
  const [installPromptReady, setInstallPromptReady] = useState(false);
  const [popupShowSteps, setPopupShowSteps] = useState(false);
  const [menuInstallNote, setMenuInstallNote] = useState(false);
  const [appInstalled, setAppInstalled] = useState<boolean>(isStandaloneApp);
  const [, setInstallUiTick] = useState(0);

  useEffect(() => {
    const onChange = () => {
      setInstallUiTick((n) => n + 1);
      if (installCompletedFlag) {
        setAppInstalled(true);
        setInstallSeen(true);
      }
    };
    installPromptListeners.add(onChange);
    return () => {
      installPromptListeners.delete(onChange);
    };
  }, []);

  useEffect(() => {
    if (installSeen || appInstalled) return;
    const t = window.setTimeout(() => setInstallPromptReady(true), 1200);
    return () => window.clearTimeout(t);
  }, [installSeen, appInstalled]);

  const showInstallPopup =
    installPromptReady && !installSeen && !appInstalled;

  const dismissInstallPopup = () => {
    markInstallSeen();
    setInstallSeen(true);
  };

  // Shared by the pop-up and the menu button. Resolves true when the
  // browser's own install prompt was shown (accepting it sets the
  // seen flag here and via the appinstalled event); false when no
  // prompt is available and the caller should show the manual Add to
  // Home Screen steps instead.
  const tryNativeInstall = async (): Promise<boolean> => {
    const promptEvent = deferredInstallPrompt;
    if (!promptEvent) return false;
    deferredInstallPrompt = null;
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice.outcome === "accepted") {
        markInstallSeen();
        setInstallSeen(true);
      }
    } catch {
      // The browser refused the prompt — fall back to instructions.
      notifyInstallListeners();
      return false;
    }
    notifyInstallListeners();
    return true;
  };

  const onPopupInstall = async () => {
    const shown = await tryNativeInstall();
    if (!shown) setPopupShowSteps(true);
  };

  const onMenuInstall = async () => {
    const shown = await tryNativeInstall();
    if (!shown) setMenuInstallNote((v) => !v);
  };
  // Podcast pill player — a show is loaded only while the pill is on
  // screen (playing or paused); closing the pill stops the audio and
  // unloads it. The hidden <audio> element (rendered with the pill)
  // streams the episode from the creator's own host; `playerPlaying`,
  // `playerTime` and `playerDuration` are driven by that element's
  // real events, never by a timer.
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playerShow, setPlayerShow] = useState<PodcastShow | null>(null);
  const [playerEpisodeObj, setPlayerEpisodeObj] =
    useState<PlayerEpisode | null>(null);
  const [playerPlaying, setPlayerPlaying] = useState(false);
  const [playerTime, setPlayerTime] = useState(0);
  const [playerDuration, setPlayerDuration] = useState(0);
  const [playerFailed, setPlayerFailed] = useState(false);

  const startEpisode = (show: PodcastShow, episode: PlayerEpisode) => {
    setPlayerShow(show);
    setPlayerEpisodeObj(episode);
    setPlayerTime(0);
    setPlayerDuration(episode.durationSecs);
    setPlayerFailed(false);
    setPlayerPlaying(false);
    // The <audio> element mounts with the pill; start it once it is
    // in the DOM (next frame). If the browser refuses, the pill stays
    // paused and honest — pressing Play starts it from the tap.
    requestAnimationFrame(() => {
      const el = audioRef.current;
      if (!el) return;
      el.play().catch(() => setPlayerPlaying(false));
    });
  };
  const playShowHere = (show: PodcastShow) => {
    const episode = PODCAST_EPISODES[show.id];
    if (!episode) return; // no verified playable episode — no player
    startEpisode(show, {
      title: episode.episodeTitle,
      audioUrl: episode.audioUrl,
      durationSecs: episode.durationSecs,
    });
  };
  const playEpisodeHere = (
    show: PodcastShow,
    entry: PodcastEpisodeEntry,
  ) => {
    startEpisode(show, {
      title: entry.title,
      audioUrl: entry.audioUrl,
      durationSecs: entry.durationSecs,
    });
  };
  const togglePlayer = () => {
    const el = audioRef.current;
    if (!el || playerFailed) return;
    if (el.paused) {
      el.play().catch(() => setPlayerPlaying(false));
    } else {
      el.pause();
    }
  };
  const skipPlayer = (deltaSeconds: number) => {
    const el = audioRef.current;
    if (!el) return;
    const total =
      Number.isFinite(el.duration) && el.duration > 0
        ? el.duration
        : playerDuration;
    el.currentTime = Math.min(
      Math.max(0, el.currentTime + deltaSeconds),
      total > 0 ? total : el.currentTime + deltaSeconds,
    );
  };
  const seekPlayer = (seconds: number) => {
    const el = audioRef.current;
    if (!el) return;
    el.currentTime = seconds;
    setPlayerTime(seconds);
  };
  const closePlayer = () => {
    const el = audioRef.current;
    if (el) {
      el.pause();
      el.removeAttribute("src");
      el.load();
    }
    setPlayerShow(null);
    setPlayerEpisodeObj(null);
    setPlayerPlaying(false);
    setPlayerTime(0);
    setPlayerDuration(0);
    setPlayerFailed(false);
  };

  // Background playback — the audio keeps playing when the phone
  // sleeps / the screen locks or the user swaps to another app: the
  // <audio> element is never paused on visibility changes, and the
  // Media Session API registers it with the OS (lock-screen /
  // notification controls: play, pause, back 10, forward 30, seek)
  // so the system treats it as background media instead of a web page
  // making noise. Closing the app for real still stops it: a pagehide
  // that isn't a bfcache freeze pauses and unloads the audio, and the
  // element itself dies with the page — nothing keeps playing after
  // the app is gone.
  useEffect(() => {
    if (!playerShow || !playerEpisodeObj) return;
    if (!("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    try {
      const artworkSrc = PODCAST_ARTWORK[playerShow.id];
      ms.metadata = new MediaMetadata({
        title: playerEpisodeObj.title,
        artist: playerShow.name,
        album: "ChipKick Podcasts",
        artwork: artworkSrc
          ? [
              {
                src: new URL(artworkSrc, window.location.href).href,
                sizes: "512x512",
                type: "image/jpeg",
              },
            ]
          : [],
      });
    } catch {
      // Metadata is a nicety — playback itself doesn't depend on it.
    }
    const setHandler = (
      action: MediaSessionAction,
      handler: MediaSessionActionHandler | null,
    ) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // Unsupported action on this browser — skip it.
      }
    };
    setHandler("play", () => {
      audioRef.current?.play().catch(() => setPlayerPlaying(false));
    });
    setHandler("pause", () => {
      audioRef.current?.pause();
    });
    setHandler("seekbackward", (details) => {
      skipPlayer(-(details.seekOffset || 10));
    });
    setHandler("seekforward", (details) => {
      skipPlayer(details.seekOffset || 30);
    });
    setHandler("seekto", (details) => {
      if (details.seekTime != null) seekPlayer(details.seekTime);
    });
    return () => {
      setHandler("play", null);
      setHandler("pause", null);
      setHandler("seekbackward", null);
      setHandler("seekforward", null);
      setHandler("seekto", null);
      try {
        ms.metadata = null;
      } catch {
        // ignore
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playerShow, playerEpisodeObj]);

  // Keep the OS media controls in sync with the real playback state
  // and position, from the audio element's own events.
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    try {
      ms.playbackState = playerShow
        ? playerPlaying
          ? "playing"
          : "paused"
        : "none";
    } catch {
      // ignore
    }
    if (playerShow && playerDuration > 0) {
      try {
        ms.setPositionState({
          duration: playerDuration,
          position: Math.min(playerTime, playerDuration),
          playbackRate: 1,
        });
      } catch {
        // Position state is best-effort.
      }
    }
  }, [playerShow, playerPlaying, playerTime, playerDuration]);

  // Full app close stops the audio. pagehide with persisted=false
  // means the page is really going away (tab/app closed, navigation);
  // a bfcache freeze (persisted=true) leaves the element untouched.
  useEffect(() => {
    const onPageHide = (e: PageTransitionEvent) => {
      if (e.persisted) return;
      const el = audioRef.current;
      if (el) {
        el.pause();
        el.removeAttribute("src");
        el.load();
      }
    };
    window.addEventListener("pagehide", onPageHide);
    return () => window.removeEventListener("pagehide", onPageHide);
  }, []);
  const [newsTeam, setNewsTeam] = useState<string | null>(initialView.newsTeam);
  // The league choice belongs to the Fixtures tab only: Fixtures,
  // Results and Standings follow it. Transfers is a combined
  // all-league tracker and never filters by league.
  // Premier League first / default.
  const [league, setLeague] = useState<LeagueId>(initialView.league);
  const [fixturesMode, setFixturesMode] = useState<FixturesMode>(
    initialView.fixturesMode,
  );
  const [transfersMode, setTransfersMode] = useState<TransfersMode>(
    initialView.transfersMode,
  );
  const queryClient = useQueryClient();
  const autoRefreshed = useRef(false);
  const emptyRetries = useRef(0);

  // --- Persist the view + track scroll, restore scroll per view -------
  const scrollByView = useRef<Record<string, number>>({
    ...initialView.scrollByView,
  });
  const viewStateRef = useRef({ tab, league, fixturesMode, transfersMode, newsTeam });
  viewStateRef.current = { tab, league, fixturesMode, transfersMode, newsTeam };
  const viewKey =
    tab === "fixtures"
      ? `fixtures:${league}:${fixturesMode}`
      : tab === "transfers"
        ? `transfers:${transfersMode}`
        : tab === "podcasts"
          ? "podcasts"
          : `news:${newsTeam ?? "all"}`;
  const viewKeyRef = useRef(viewKey);
  viewKeyRef.current = viewKey;
  const suppressScrollSave = useRef(false);

  const writeStoredViewState = () => {
    try {
      const s = viewStateRef.current;
      window.localStorage.setItem(
        VIEW_STATE_KEY,
        JSON.stringify({ ...s, scrollByView: scrollByView.current }),
      );
    } catch {
      // Storage unavailable (private mode, webview limits) — the
      // in-memory state still keeps the view steady during the session.
    }
  };

  // Save whenever any part of the view changes.
  useEffect(() => {
    writeStoredViewState();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, league, fixturesMode, transfersMode, newsTeam]);

  // Record the scroll position for the current view as the user scrolls,
  // and make sure the latest position is saved before the page goes away.
  useEffect(() => {
    let raf = 0;
    const onScroll = () => {
      if (suppressScrollSave.current) return;
      scrollByView.current[viewKeyRef.current] = window.scrollY;
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        writeStoredViewState();
      });
    };
    const onHide = () => {
      if (!suppressScrollSave.current) {
        scrollByView.current[viewKeyRef.current] = window.scrollY;
      }
      writeStoredViewState();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") onHide();
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("beforeunload", onHide);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("beforeunload", onHide);
      document.removeEventListener("visibilitychange", onVisibility);
      if (raf) cancelAnimationFrame(raf);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const news = useQuery({
    queryKey: ["news", newsTeam ?? "all"],
    queryFn: async () =>
      newsTeam ? await api.getNews({ team: newsTeam }) : await api.getNews({}),
  });
  const fixturesQ = useQuery({
    queryKey: ["fixtures", league],
    queryFn: () => api.getFixtures({ league }),
  });
  const standingsQ = useQuery({
    queryKey: ["standings", league],
    queryFn: () => api.getStandings({ league }),
  });
  const followedQ = useQuery({
    queryKey: ["followed-team"],
    queryFn: () => api.getFollowedTeam({}),
  });
  // Transfers is one combined all-league tracker — it never follows
  // the league choice, so its query is not keyed by league.
  const transfersQ = useQuery({
    queryKey: ["transfers"],
    queryFn: () => api.getTransfers({}),
  });
  const teamsQ = useQuery({
    queryKey: ["teams"],
    queryFn: () => api.getTeams({}),
  });
  // Search-only data: the unfiltered all-league news list (the main
  // news query may be narrowed to one team) and every league's
  // fixtures (the main fixtures query follows the selected league
  // only). Both only fetch while the search panel is open, and share
  // the React Query cache with the main queries.
  const searchNewsQ = useQuery({
    queryKey: ["news", "all"],
    queryFn: () => api.getNews({}),
    enabled: searchOpen,
  });
  const searchFixturesQs = useQueries({
    queries: LEAGUES.map((l) => ({
      queryKey: ["fixtures", l.id] as const,
      queryFn: () => api.getFixtures({ league: l.id }),
      enabled: searchOpen,
    })),
  });

  // Background data refresh only. On success it invalidates the queries
  // so every view refetches in place — it must never touch tab, sub-tab,
  // league or scroll state; the user stays exactly where they are.
  const refresh = useMutation({
    mutationFn: async () => await api.refreshData({}),
    onSuccess: () => {
      void queryClient.invalidateQueries();
    },
    onError: () => {
      // The failure notice is shown by the alert at the top of main.
    },
  });

  // The app refreshes itself — there is no refresh button. On open, pull
  // the live sources once if the cache is empty or the news is more than
  // six hours old; a daily server-side refresh also keeps the cache
  // current between visits.
  useEffect(() => {
    if (autoRefreshed.current) return;
    if (!news.isSuccess || refresh.isPending) return;
    const updatedAt = news.data.updated_at
      ? new Date(news.data.updated_at).getTime()
      : 0;
    const stale = Date.now() - updatedAt > 6 * 60 * 60 * 1000;
    const transfersEmpty =
      transfersQ.isSuccess &&
      transfersQ.data.news.length === 0 &&
      transfersQ.data.rumours.length === 0 &&
      transfersQ.data.completed.length === 0;
    if (news.data.articles.length === 0 || stale || transfersEmpty) {
      autoRefreshed.current = true;
      refresh.mutate();
    }
  }, [news.isSuccess, news.data, refresh, transfersQ.isSuccess, transfersQ.data]);

  // First-load fix: if Fixtures / Standings settle empty while no
  // refresh is running (a read landing mid-publish, or a cold cache),
  // retry twice a few seconds apart instead of showing an empty state.
  // The views themselves also show "Loading…" — never an empty list —
  // while any fixtures/standings query or the auto-refresh is in flight.
  useEffect(() => {
    emptyRetries.current = 0;
  }, [league]);
  useEffect(() => {
    if (
      fixturesQ.isSuccess &&
      standingsQ.isSuccess &&
      (fixturesQ.data?.fixtures.length ?? 0) === 0 &&
      (standingsQ.data?.standings.length ?? 0) === 0 &&
      !refresh.isPending &&
      emptyRetries.current < 2
    ) {
      emptyRetries.current += 1;
      const t = setTimeout(() => {
        void fixturesQ.refetch();
        void standingsQ.refetch();
      }, 2500);
      return () => clearTimeout(t);
    }
  }, [fixturesQ, standingsQ, refresh.isPending]);

  const followed = followedQ.data?.team ?? "Aston Villa";
  const fixtures = fixturesQ.data?.fixtures ?? [];
  const articles = news.data?.articles ?? [];
  const standings = standingsQ.data?.standings ?? [];
  const fixturesLoading =
    fixturesQ.isPending ||
    fixturesQ.isFetching ||
    standingsQ.isPending ||
    standingsQ.isFetching ||
    refresh.isPending;
  // The full-page "Loading…" gate only applies to the tab actually on
  // screen, and only while that tab has nothing to show yet. A background
  // refresh refetches with data already present (isFetching, not
  // isPending), so it never blanks the current view or unmounts it.
  const loading =
    (tab === "news" && news.isPending && articles.length === 0) ||
    (tab === "fixtures" &&
      (fixturesQ.isPending || standingsQ.isPending) &&
      fixtures.length === 0 &&
      standings.length === 0);

  // Restore the saved scroll position once the current view has content
  // on screen — after a reload, and when returning to a tab / sub-tab /
  // league the user was part-way down. Runs once per view; a background
  // refresh keeps the view mounted, so the browser holds the position
  // itself and this does not fire again.
  const restoredForKey = useRef<string | null>(null);
  useEffect(() => {
    if (loading || transfersQ.isPending) return;
    if (restoredForKey.current === viewKey) return;
    restoredForKey.current = viewKey;
    const y = scrollByView.current[viewKey];
    if (typeof y !== "number" || y <= 0) return;
    suppressScrollSave.current = true;
    const raf = requestAnimationFrame(() => {
      window.scrollTo(0, y);
      window.setTimeout(() => {
        suppressScrollSave.current = false;
      }, 80);
    });
    return () => cancelAnimationFrame(raf);
  }, [
    viewKey,
    loading,
    transfersQ.isPending,
    articles.length,
    fixtures.length,
    standings.length,
  ]);

  // --- Whole-app search results --------------------------------------
  // Plain substring matching over the app's real content, grouped as
  // News / Fixtures / Transfers / Podcasts. A team name (e.g. "Villa")
  // matches its team-news entry, its fixtures, transfer stories and
  // deals naming it, and any podcast about it; a player matches
  // transfer news, rumours and completed deals; a league matches its
  // fixtures entry. Nothing is searched that the app doesn't hold.
  const sq = searchQuery.trim().toLowerCase();
  const sqActive = searchOpen && sq.length >= 2;
  const sqHit = (...texts: (string | null | undefined)[]) =>
    texts.some((t) => !!t && t.toLowerCase().includes(sq));
  const searchTeams = sqActive
    ? (teamsQ.data?.leagues ?? [])
        .flatMap((l) =>
          l.teams.map((team) => ({ team, leagueId: l.id as LeagueId, leagueLabel: l.label })),
        )
        .filter((r) => sqHit(r.team))
        .slice(0, 4)
    : [];
  const searchNewsArticles = sqActive
    ? (searchNewsQ.data?.articles ?? [])
        .filter((a) => sqHit(a.headline, a.snippet, a.source))
        .slice(0, 6)
    : [];
  const searchLeagueRows = sqActive
    ? LEAGUES.filter((l) => sqHit(l.label)).map((l) => ({
        leagueId: l.id,
        leagueLabel: l.label,
      }))
    : [];
  const searchFixtureRows = sqActive
    ? LEAGUES.flatMap((l, i) =>
        (searchFixturesQs[i]?.data?.fixtures ?? []).map((f) => ({
          fixture: f,
          leagueId: l.id,
          leagueLabel: l.label,
        })),
      )
        .filter((r) =>
          sqHit(r.fixture.home_team, r.fixture.away_team, r.fixture.venue),
        )
        .sort((a, b) =>
          a.fixture.kickoff_utc.localeCompare(b.fixture.kickoff_utc),
        )
        .slice(0, 6)
    : [];
  const searchTransferRows: {
    key: string;
    mode: TransfersMode;
    title: string;
    sub: string;
    rumour: boolean;
  }[] = [];
  if (sqActive && transfersQ.data) {
    for (const a of transfersQ.data.news) {
      if (sqHit(a.headline, a.snippet, a.source)) {
        searchTransferRows.push({
          key: `news:${a.id}`,
          mode: "news",
          title: a.headline,
          sub: `${a.source} · ${timeAgo(a.published_at)}`,
          rumour: false,
        });
      }
    }
    for (const r of transfersQ.data.rumours) {
      if (sqHit(r.headline, r.snippet, r.reported_by, r.source)) {
        searchTransferRows.push({
          key: `rumour:${r.id}`,
          mode: "rumours",
          title: r.headline,
          sub: `Reported by ${r.reported_by}`,
          rumour: true,
        });
      }
    }
    for (const d of transfersQ.data.completed) {
      if (sqHit(d.player, d.from_club, d.to_club)) {
        searchTransferRows.push({
          key: `deal:${d.id}`,
          mode: "completed",
          title: d.player,
          sub: `${d.from_club} → ${d.to_club} · ${d.deal_date}`,
          rumour: false,
        });
      }
    }
    searchTransferRows.splice(7);
  }
  const searchPodcastRows = sqActive
    ? PODCAST_GROUPS.flatMap((g) =>
        g.shows.map((show) => {
          const matchedEpisode = (
            PODCAST_EPISODE_LISTS[show.id] ?? []
          ).find((e) => sqHit(e.title));
          return { show, groupLabel: g.label, matchedEpisode };
        }),
      )
        .filter(
          (r) =>
            sqHit(
              r.show.name,
              r.show.hosts,
              r.show.publisher,
              r.groupLabel,
            ) || !!r.matchedEpisode,
        )
        .slice(0, 6)
    : [];
  const searchResultCount =
    searchTeams.length +
    searchNewsArticles.length +
    searchLeagueRows.length +
    searchFixtureRows.length +
    searchTransferRows.length +
    searchPodcastRows.length;
  const closeSearch = () => {
    setSearchOpen(false);
    setSearchQuery("");
  };

  const playerEpisode: PlayerEpisode | null = playerEpisodeObj;

  const tabs: { id: Tab; label: string; Icon: typeof Newspaper }[] = [
    { id: "news", label: "News", Icon: Newspaper },
    { id: "fixtures", label: "Fixtures", Icon: CalendarDays },
    { id: "transfers", label: "Transfers", Icon: ArrowLeftRight },
    { id: "podcasts", label: "Podcasts", Icon: Headphones },
  ];

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <header className="sticky top-0 z-10 border-b border-[var(--border)] bg-[var(--bg)] pt-safe">
        <div className="mx-auto max-w-3xl px-4 py-3">
          <div className="relative flex items-center justify-center">
            <button
              type="button"
              aria-label={menuOpen ? "Close menu" : "Open menu"}
              aria-expanded={menuOpen}
              onClick={() => {
                setMenuOpen((v) => !v);
                setSearchOpen(false);
              }}
              className="absolute left-0 flex shrink-0 items-center justify-center rounded-full border border-[var(--border)] p-2 text-[var(--accent)]"
            >
              {menuOpen ? (
                <X size={20} aria-hidden />
              ) : (
                <Menu size={20} aria-hidden />
              )}
            </button>
            <h1 className="wordmark whitespace-nowrap text-center text-[19px] leading-snug sm:text-[26px]">
              ChipKick
            </h1>
            {/* Search — a magnifying glass, same size and position as
                the hamburger on the left so the header stays even.
                (Podcasts live in the footer tab now, so the old
                headphones button here was a double-up.) Tapping it
                opens the whole-app search below. */}
            <button
              type="button"
              aria-label={searchOpen ? "Close search" : "Search the app"}
              aria-expanded={searchOpen}
              onClick={() => {
                if (searchOpen) {
                  closeSearch();
                } else {
                  setSearchOpen(true);
                  setMenuOpen(false);
                }
              }}
              className="absolute right-0 flex shrink-0 items-center justify-center rounded-full border border-[var(--border)] p-2 text-[var(--accent)]"
            >
              {searchOpen ? (
                <X size={20} aria-hidden />
              ) : (
                <Search size={20} aria-hidden />
              )}
            </button>
          </div>

          {searchOpen ? (
            <div className="mt-3 border-t border-[var(--border-soft)] pt-3">
              <div className="flex items-center gap-2 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--surface)] px-3 py-2">
                <Search
                  size={17}
                  aria-hidden
                  className="shrink-0 text-[var(--accent)]"
                />
                <input
                  type="search"
                  value={searchQuery}
                  autoFocus
                  aria-label="Search news, teams, fixtures, transfers and podcasts"
                  placeholder="Search a team, player, league or topic…"
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") closeSearch();
                  }}
                  className="min-w-0 flex-1 bg-transparent text-sm text-[var(--text)] outline-none placeholder:text-[var(--dim)]"
                />
                {searchQuery ? (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setSearchQuery("")}
                    className="shrink-0 text-[var(--dim)]"
                  >
                    <X size={16} aria-hidden />
                  </button>
                ) : null}
              </div>

              {!sqActive ? (
                <p className="px-1 pb-1 pt-3 text-sm leading-relaxed text-[var(--dim)]">
                  Search the whole app — news headlines, teams, fixtures,
                  transfers and podcasts. Try “Villa”.
                </p>
              ) : searchResultCount === 0 ? (
                <p className="px-1 pb-1 pt-3 text-sm text-[var(--dim)]">
                  {searchNewsQ.isFetching || searchFixturesQs.some((q) => q.isFetching)
                    ? "Searching…"
                    : `No matches for “${searchQuery.trim()}” in news, fixtures, transfers or podcasts.`}
                </p>
              ) : (
                <div className="max-h-[60vh] overflow-y-auto pb-1">
                  {searchTeams.length > 0 || searchNewsArticles.length > 0 ? (
                    <section aria-label="News results">
                      <p className="px-1 pb-1 pt-3 text-[11px] font-extrabold tracking-widest text-[var(--accent)]">
                        NEWS
                      </p>
                      {searchTeams.map((r) => (
                        <button
                          key={`team:${r.team}`}
                          type="button"
                          onClick={() => {
                            setNewsTeam(r.team);
                            setTab("news");
                            closeSearch();
                          }}
                          className="flex w-full items-center gap-2.5 px-1 py-2 text-left"
                        >
                          <TeamAvatar name={r.team} size={28} />
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-bold text-[var(--text)]">
                              {r.team}
                            </span>
                            <span className="block text-xs text-[var(--dim)]">
                              {r.leagueLabel} — team news
                            </span>
                          </span>
                        </button>
                      ))}
                      {searchNewsArticles.map((a) => (
                        <a
                          key={`article:${a.id}`}
                          href={a.url}
                          target="_blank"
                          rel="noreferrer"
                          onClick={closeSearch}
                          className="block px-1 py-2 no-underline"
                        >
                          <span className="block text-sm leading-snug text-[var(--text)]">
                            {a.headline}
                          </span>
                          <span className="mt-0.5 block text-xs text-[var(--dim)]">
                            {a.source} · {timeAgo(a.published_at)}
                          </span>
                        </a>
                      ))}
                    </section>
                  ) : null}

                  {searchLeagueRows.length > 0 || searchFixtureRows.length > 0 ? (
                    <section aria-label="Fixtures results">
                      <p className="px-1 pb-1 pt-3 text-[11px] font-extrabold tracking-widest text-[var(--accent)]">
                        FIXTURES
                      </p>
                      {searchLeagueRows.map((r) => (
                        <button
                          key={`league:${r.leagueId}`}
                          type="button"
                          onClick={() => {
                            setLeague(r.leagueId);
                            setFixturesMode("fixtures");
                            setTab("fixtures");
                            closeSearch();
                          }}
                          className="block w-full px-1 py-2 text-left"
                        >
                          <span className="block text-sm font-bold text-[var(--text)]">
                            {r.leagueLabel}
                          </span>
                          <span className="block text-xs text-[var(--dim)]">
                            Fixtures, results &amp; table
                          </span>
                        </button>
                      ))}
                      {searchFixtureRows.map((r) => {
                        const played =
                          r.fixture.home_score != null &&
                          r.fixture.away_score != null;
                        return (
                          <button
                            key={`fixture:${r.leagueId}:${r.fixture.id}`}
                            type="button"
                            onClick={() => {
                              setLeague(r.leagueId);
                              setFixturesMode(played ? "results" : "fixtures");
                              setTab("fixtures");
                              closeSearch();
                            }}
                            className="block w-full px-1 py-2 text-left"
                          >
                            <span className="flex items-center gap-2 text-sm text-[var(--text)]">
                              <TeamAvatar name={r.fixture.home_team} size={24} />
                              <span className="min-w-0 truncate">
                                {r.fixture.home_team} v {r.fixture.away_team}
                              </span>
                              <TeamAvatar name={r.fixture.away_team} size={24} />
                            </span>
                            <span className="mt-0.5 block text-xs text-[var(--dim)]">
                              {r.leagueLabel} · {kickoffLabel(r.fixture.kickoff_utc)}
                              {played
                                ? ` · ${r.fixture.home_score} – ${r.fixture.away_score}`
                                : ""}
                            </span>
                          </button>
                        );
                      })}
                    </section>
                  ) : null}

                  {searchTransferRows.length > 0 ? (
                    <section aria-label="Transfers results">
                      <p className="px-1 pb-1 pt-3 text-[11px] font-extrabold tracking-widest text-[var(--accent)]">
                        TRANSFERS
                      </p>
                      {searchTransferRows.map((r) => (
                        <button
                          key={`transfer:${r.key}`}
                          type="button"
                          onClick={() => {
                            setTransfersMode(r.mode);
                            setTab("transfers");
                            closeSearch();
                          }}
                          className="block w-full px-1 py-2 text-left"
                        >
                          <span className="block text-sm leading-snug text-[var(--text)]">
                            {r.rumour ? (
                              <span className="mr-1.5 inline-block rounded-full border border-dashed border-[var(--accent)] px-1.5 py-px align-middle text-[10px] font-extrabold tracking-widest text-[var(--accent)]">
                                RUMOUR
                              </span>
                            ) : null}
                            {r.title}
                          </span>
                          <span className="mt-0.5 block text-xs text-[var(--dim)]">
                            {r.sub}
                          </span>
                        </button>
                      ))}
                    </section>
                  ) : null}

                  {searchPodcastRows.length > 0 ? (
                    <section aria-label="Podcasts results">
                      <p className="px-1 pb-1 pt-3 text-[11px] font-extrabold tracking-widest text-[var(--accent)]">
                        PODCASTS
                      </p>
                      {searchPodcastRows.map((r) => (
                        <button
                          key={`podcast:${r.show.id}`}
                          type="button"
                          onClick={() => {
                            setTab("podcasts");
                            closeSearch();
                          }}
                          className="block w-full px-1 py-2 text-left"
                        >
                          <span className="block text-sm font-bold leading-snug text-[var(--text)]">
                            {r.show.name}
                          </span>
                          <span className="mt-0.5 block text-xs leading-snug text-[var(--dim)]">
                            {r.matchedEpisode
                              ? `Episode: ${r.matchedEpisode.title}`
                              : `${r.show.hosts} · ${r.groupLabel}`}
                          </span>
                        </button>
                      ))}
                    </section>
                  ) : null}
                </div>
              )}
            </div>
          ) : null}

          {menuOpen ? (
            <nav
              aria-label="Menu"
              // The menu lives inside the sticky header, so without a
              // height cap an expanded section (How to use / About)
              // taller than the screen is pinned off the bottom with
              // no way to reach it — the sticky header never lets the
              // page scroll it into view. Cap the panel to the visible
              // screen (title row above, footer tabs below, plus safe
              // areas) and scroll the panel itself, so the full text
              // is always reachable on phone.
              className="mt-3 max-h-[calc(100dvh-12rem)] overflow-y-auto overscroll-contain border-t border-[var(--border-soft)] pb-4 pt-2 [-webkit-overflow-scrolling:touch]"
            >
              {/* Install — permanent, so the app can be installed from
                  here any time, long after the first-load pop-up. */}
              {appInstalled ? (
                <p className="flex items-center gap-2.5 rounded-md px-2 py-2.5 text-base font-semibold text-[var(--dim)]">
                  <Download
                    size={19}
                    aria-hidden
                    className="shrink-0 text-[var(--accent)]"
                  />
                  Installed — it's on your home screen
                </p>
              ) : (
                <button
                  type="button"
                  onClick={onMenuInstall}
                  className="flex w-full items-center gap-2.5 rounded-md px-2 py-2.5 text-left text-base font-semibold text-[var(--text)]"
                >
                  <Download
                    size={19}
                    aria-hidden
                    className="shrink-0 text-[var(--accent)]"
                  />
                  Install app
                </button>
              )}
              {menuInstallNote && !appInstalled ? (
                <p className="px-2 pb-3 text-sm leading-relaxed text-[var(--dim)]">
                  {isIosDevice()
                    ? "On iPhone or iPad: tap the Share icon in Safari, then “Add to Home Screen”. The ChipKick Football badge will sit on your home screen like any other app."
                    : "In your browser menu (the three dots, top right) tap “Install app” or “Add to Home Screen”. The ChipKick Football badge will sit on your home screen like any other app."}
                </p>
              ) : null}
              <button
                type="button"
                aria-expanded={menuSection === "how"}
                onClick={() =>
                  setMenuSection(menuSection === "how" ? null : "how")
                }
                className="flex w-full items-center justify-between rounded-md px-2 py-2.5 text-left text-base font-semibold text-[var(--text)]"
              >
                How to use
                <span aria-hidden className="text-[var(--dim)]">
                  {menuSection === "how" ? "−" : "+"}
                </span>
              </button>
              {menuSection === "how" ? (
                <div className="px-2 pb-3 text-sm leading-relaxed text-[var(--dim)]">
                  <p>
                    News is the front page — spoiler-free headlines from
                    every league, newest first. Search a team to see only
                    its stories.
                  </p>
                  <p className="mt-2">
                    The magnifying glass at the top right searches the
                    whole app — a team, player, league or topic — across
                    news, fixtures, transfers and podcasts. Tap a result
                    to go straight to it.
                  </p>
                  <p className="mt-2">
                    Fixtures: pick a league at the top, then switch between
                    Fixtures, Results and the table. The table shows P, W,
                    D, L and Pts — slide sideways for GD and GF.
                  </p>
                  <p className="mt-2">
                    Transfers: one tracker for every league together —
                    confirmed news, rumours (always labelled RUMOUR, with
                    who reported them) and completed deals, no league
                    filter.
                  </p>
                  <p className="mt-2">
                    Podcasts: the best football shows for every league.
                    Play here streams the latest episode from the
                    creator's own feed in the thin player above the
                    footer, and Subscribe goes to its official subscribe
                    page. Audio is never hosted here — full credit to
                    the creators.
                  </p>
                  <p className="mt-2">
                    The app refreshes itself — new headlines, fixtures and
                    tables land here automatically.
                  </p>
                </div>
              ) : null}
              <button
                type="button"
                aria-expanded={menuSection === "about"}
                onClick={() =>
                  setMenuSection(menuSection === "about" ? null : "about")
                }
                className="flex w-full items-center justify-between rounded-md px-2 py-2.5 text-left text-base font-semibold text-[var(--text)]"
              >
                About
                <span aria-hidden className="text-[var(--dim)]">
                  {menuSection === "about" ? "−" : "+"}
                </span>
              </button>
              {menuSection === "about" ? (
                <div className="px-2 pb-3 text-sm leading-relaxed text-[var(--dim)]">
                  <p>
                    ChipKick is published by Heat Street Productions.
                    Contact:{" "}
                    <a
                      href="mailto:info@heatstreet.com.au"
                      className="font-semibold text-[var(--accent)]"
                    >
                      info@heatstreet.com.au
                    </a>
                    .
                  </p>
                  <p className="mt-3 font-semibold text-[var(--text)]">
                    We don't own the content
                  </p>
                  <p className="mt-1">
                    ChipKick does not own the podcasts, news, fixtures,
                    standings, results, transfers or any team logos or
                    branding shown or linked here. Everything in this app
                    comes from its original creators, publishers and data
                    providers — we only collect, link to and play it from
                    their sources, with full credit to the creators and
                    rights holders named on each item. All rights stay
                    with them.
                  </p>
                  <p className="mt-3 font-semibold text-[var(--text)]">
                    News
                  </p>
                  <p className="mt-1">
                    News stories are shown as a headline, a short snippet,
                    the source's name and the time published, with a link
                    out to the full story on the publisher's own site. We
                    use official RSS feeds and free-to-read sources only —
                    no paywalled articles, no full article text copied
                    into the app, and no photos we don't have the rights
                    to use. Stories belong to their publishers.
                  </p>
                  <p className="mt-3 font-semibold text-[var(--text)]">
                    Podcasts
                  </p>
                  <p className="mt-1">
                    Podcast audio streams directly from each creator's
                    own RSS feed and host — we do not host, copy or store
                    any audio files ourselves, so every listen counts for
                    the creator at their own host. Every show is credited
                    to its creators and publisher on its card, and
                    Subscribe links go to the show's official page, so
                    subscriptions credit the creators too.
                  </p>
                  <p className="mt-3 font-semibold text-[var(--text)]">
                    Fixtures, results, standings &amp; transfers
                  </p>
                  <p className="mt-1">
                    Match data comes from football-data.org,
                    API-Football and TheSportsDB, credited as their terms
                    require. Transfer news, rumours and completed deals
                    come from the news sources named on each item —
                    rumours are always labelled RUMOUR with who reported
                    them, and are not presented as fact.
                  </p>
                  <p className="mt-3 font-semibold text-[var(--text)]">
                    Team names, colours &amp; avatars
                  </p>
                  <p className="mt-1">
                    Team names are used only to identify the clubs. The
                    small shirt avatars are drawn from club colours and
                    initials for identification only — no club crests,
                    logos or other trademarks are reproduced. Clubs keep
                    all rights in their own names, colours and marks, and
                    nothing here implies a club endorses this app.
                  </p>
                  <p className="mt-3 font-semibold text-[var(--text)]">
                    No affiliation
                  </p>
                  <p className="mt-1">
                    ChipKick is an independent app. It is not affiliated
                    with, endorsed by or connected to the Premier League,
                    UEFA, La Liga, Serie A, the Bundesliga, Ligue 1, the
                    Primeira Liga, or any club, league, broadcaster,
                    publisher or podcast creator featured here. League
                    and competition names are used only to describe the
                    coverage.
                  </p>
                  <p className="mt-3 font-semibold text-[var(--text)]">
                    Privacy
                  </p>
                  <p className="mt-1">
                    This app collects no personal data beyond what it
                    needs to work: there are no accounts and no sign-up,
                    and your team and league choices are stored only so
                    the app can show them back to you. We don't sell
                    personal information. Links out to publishers,
                    podcast pages and data sources are covered by those
                    sites' own privacy policies.
                  </p>
                  <p className="mt-3 font-semibold text-[var(--text)]">
                    Provided as-is
                  </p>
                  <p className="mt-1">
                    Scores, fixtures, tables, news and transfer
                    information are provided as-is, as supplied by the
                    sources above. We check data before publishing it,
                    but mistakes, delays and changes by the sources can
                    still happen — always check the official source for
                    anything that matters. If you are a rights holder and
                    believe something here shouldn't be, contact us at
                    the address above and we will fix or remove it
                    promptly.
                  </p>
                  {news.data?.updated_at ? (
                    <p className="mt-3">
                      News updated {timeAgo(news.data.updated_at)}.
                    </p>
                  ) : null}
                </div>
              ) : null}
            </nav>
          ) : null}
        </div>
      </header>

      <main
        className={`mx-auto max-w-3xl px-4 pt-4 ${
          playerShow ? "pb-36" : "pb-28"
        }`}
      >
        {refresh.isError ? (
          <p role="alert" className="mb-4 rounded-[var(--radius)] border border-[var(--loss)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)]">
            The latest didn't load — everything below is the last good copy,
            and the app will try again on its own.
          </p>
        ) : null}

        {refresh.isSuccess && refresh.data.blocked ? (
          <p role="alert" className="mb-4 rounded-[var(--radius)] border border-[var(--loss)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)]">
            The newest data didn't pass verification, so it wasn't published —
            you're still seeing the last good copy.
          </p>
        ) : null}

        {loading ? (
          <p className="py-16 text-center text-sm text-[var(--dim)]">
            Loading the latest…
          </p>
        ) : (
          <>
            {tab === "news" ? (
              <>
                <TeamFilter
                  leagues={teamsQ.data?.leagues ?? []}
                  selected={newsTeam}
                  onSelect={(team) => setNewsTeam(team)}
                  onClear={() => setNewsTeam(null)}
                />
                <NewsView
                  articles={articles}
                  team={newsTeam}
                  onClearTeam={() => setNewsTeam(null)}
                />
                {news.data?.updated_at ? (
                  <p className="mt-4 text-xs text-[var(--dim)]">
                    News updated {timeAgo(news.data.updated_at)} · BBC Sport, The Guardian, Sky Sports, ESPN and league sources
                  </p>
                ) : null}
              </>
            ) : null}
            {tab === "fixtures" ? (
              <FixturesTabView
                fixtures={fixtures}
                standings={standings}
                followed={followed}
                standingsUpdatedAt={standingsQ.data?.updated_at ?? null}
                league={league}
                onLeagueChange={setLeague}
                mode={fixturesMode}
                onModeChange={setFixturesMode}
                loading={fixturesLoading}
                onRetry={() => {
                  void fixturesQ.refetch();
                  void standingsQ.refetch();
                }}
              />
            ) : null}
            {tab === "transfers" ? (
              transfersQ.isPending ? (
                <p className="py-16 text-center text-sm text-[var(--dim)]">
                  Loading transfers…
                </p>
              ) : (
                <TransfersView
                  news={transfersQ.data?.news ?? []}
                  rumours={transfersQ.data?.rumours ?? []}
                  completed={transfersQ.data?.completed ?? []}
                  mode={transfersMode}
                  onModeChange={setTransfersMode}
                />
              )
            ) : null}
            {tab === "podcasts" ? (
              <PodcastsView
                activeShowId={playerShow?.id ?? null}
                activeAudioUrl={playerEpisodeObj?.audioUrl ?? null}
                onPlayHere={playShowHere}
                onPlayEpisode={playEpisodeHere}
              />
            ) : null}
          </>
        )}
      </main>

      {/* Install pop-up — FIRST load only. `installSeen` (backed by
          localStorage) is set the moment it is dismissed or the
          install is accepted / completes, so it never shows again on
          this device; the hamburger menu keeps a permanent Install
          button for later. The backdrop tap counts as a dismissal. */}
      {showInstallPopup ? (
        <div
          className="fixed inset-0 z-40 flex items-end justify-center bg-black/60 px-4 pb-safe-offset-6 sm:items-center"
          onClick={dismissInstallPopup}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Install ChipKick"
            className="w-full max-w-sm rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3.5">
              <img
                src={appIconUrl}
                alt="ChipKick Football badge"
                className="h-16 w-16 shrink-0 rounded-2xl"
              />
              <div className="min-w-0 flex-1">
                <p className="text-lg font-bold leading-snug text-[var(--text)]">
                  Install ChipKick
                </p>
                <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
                  Put ChipKick on your home screen — one tap to
                  spoiler-free news, fixtures, transfers and podcasts.
                </p>
              </div>
              <button
                type="button"
                aria-label="Dismiss install prompt"
                onClick={dismissInstallPopup}
                className="shrink-0 p-1 text-[var(--dim)]"
              >
                <X size={18} aria-hidden />
              </button>
            </div>
            {popupShowSteps ? (
              <>
                <p className="mt-4 text-sm leading-relaxed text-[var(--dim)]">
                  {isIosDevice()
                    ? "Tap the Share icon in Safari, then “Add to Home Screen” — the ChipKick Football badge will sit on your home screen like any other app."
                    : "Open your browser menu (the three dots, top right) and tap “Install app” or “Add to Home Screen” — the ChipKick Football badge will sit on your home screen like any other app."}
                </p>
                <button
                  type="button"
                  onClick={dismissInstallPopup}
                  className="mt-4 w-full rounded-full bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-[var(--on-accent)]"
                >
                  Got it
                </button>
              </>
            ) : (
              <div className="mt-4 flex gap-2.5">
                <button
                  type="button"
                  onClick={onPopupInstall}
                  className="flex flex-1 items-center justify-center gap-2 rounded-full bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-[var(--on-accent)]"
                >
                  <Download size={17} aria-hidden />
                  Install app
                </button>
                <button
                  type="button"
                  onClick={dismissInstallPopup}
                  className="flex-1 rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-semibold text-[var(--text)]"
                >
                  Not now
                </button>
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* Podcast player — JUST the thin pill, fixed just above the
          footer tabs, plus a hidden <audio> element that streams the
          episode from the creator's own host. There is no embed and
          no visible card of any kind. Rendered only while a show is
          loaded; Close stops the audio and hides the pill. */}
      {playerShow && playerEpisode ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-safe-offset-16 z-20 px-3">
          <div className="mx-auto max-w-3xl">
            <audio
              ref={audioRef}
              key={playerEpisode.audioUrl}
              src={playerEpisode.audioUrl}
              preload="auto"
              hidden
              aria-hidden
              onPlay={() => setPlayerPlaying(true)}
              onPause={() => setPlayerPlaying(false)}
              onTimeUpdate={(e) =>
                setPlayerTime(e.currentTarget.currentTime)
              }
              onLoadedMetadata={(e) => {
                const d = e.currentTarget.duration;
                if (Number.isFinite(d) && d > 0) setPlayerDuration(d);
              }}
              onDurationChange={(e) => {
                const d = e.currentTarget.duration;
                if (Number.isFinite(d) && d > 0) setPlayerDuration(d);
              }}
              onEnded={() => setPlayerPlaying(false)}
              onError={() => {
                setPlayerPlaying(false);
                setPlayerFailed(true);
              }}
            />
            <PillPlayer
              show={playerShow}
              episode={playerEpisode}
              playing={playerPlaying}
              currentTime={playerTime}
              duration={playerDuration}
              failed={playerFailed}
              onToggle={togglePlayer}
              onSkip={skipPlayer}
              onSeek={seekPlayer}
              onClose={closePlayer}
            />
          </div>
        </div>
      ) : null}

      <footer className="fixed inset-x-0 bottom-0 z-10 border-t border-[var(--border)] bg-[var(--bg)] pb-safe">
        <nav
          aria-label="Sections"
          className="mx-auto grid max-w-3xl grid-cols-4 px-2"
        >
          {tabs.map(({ id, label, Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => setTab(id)}
                className={`flex flex-col items-center gap-0.5 border-t-2 px-2 py-2 text-xs font-semibold ${
                  active
                    ? "border-[var(--accent)] text-[var(--accent)]"
                    : "border-transparent text-[var(--dim)]"
                }`}
              >
                <Icon size={21} aria-hidden strokeWidth={active ? 2.4 : 2} />
                {label}
              </button>
            );
          })}
        </nav>
      </footer>
    </div>
  );
}
