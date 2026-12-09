import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeftRight,
  ArrowRight,
  CalendarDays,
  Menu,
  Newspaper,
  Search,
  X,
} from "lucide-react";
import { api, type ApiResponse } from "./api";
import { VERIFIED_JERSEYS } from "./jerseyLibrary";

type Article = ApiResponse<typeof api, "getNews">["articles"][number];
type Fixture = ApiResponse<typeof api, "getFixtures">["fixtures"][number];
type Standing = ApiResponse<typeof api, "getStandings">["standings"][number];
type Rumour = ApiResponse<typeof api, "getTransfers">["rumours"][number];
type CompletedDeal = ApiResponse<typeof api, "getTransfers">["completed"][number];

type Tab = "news" | "fixtures" | "transfers";
type LeagueTeams = ApiResponse<typeof api, "getTeams">["leagues"][number];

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

// Searchable team filter for News — Premier League clubs only (20).
// Type to search, tap a club and News becomes a tailored feed of stories
// about that club only; Clear returns to all news. Filtering happens
// server-side (getNews with `team`).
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
  const allTeams = leagues.flatMap((l) => l.teams);
  // Premier League only — dedupe and keep the 20 PL clubs.
  const plTeams = [...new Set(allTeams)].filter(
    (team) => q === "" || team.toLowerCase().includes(q),
  );
  const groups = plTeams.length > 0 ? [{ id: "premier-league", label: "Premier League", teams: plTeams }] : [];

  if (selected) {
    return (
      <div className="mb-4 flex items-center gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5">
        <TeamAvatar name={selected} size={30} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-bold text-[var(--text)]">
            {selected}
          </span>
          <span className="block text-xs text-[var(--dim)]">
            Premier League news only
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
}: {
  fixtures: Fixture[];
  followed: string;
  mode: "upcoming" | "results";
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
        <p className="py-12 text-center text-sm text-[var(--dim)]">
          {mode === "upcoming"
            ? "No upcoming fixtures loaded yet — the app refreshes itself, check back shortly."
            : "No results loaded yet — the app refreshes itself, check back shortly."}
        </p>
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
                Round {round}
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
}: {
  standings: Standing[];
  followed: string;
  updatedAt: string | null;
}) {
  if (standings.length === 0) {
    return (
      <p className="py-12 text-center text-sm text-[var(--dim)]">
        The table hasn't loaded yet — the app refreshes itself, check back
        shortly.
      </p>
    );
  }
  return (
    <div>
      <div className="overflow-hidden rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--surface)]">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-[var(--border-soft)] text-left text-xs text-[var(--dim)]">
              <th scope="col" className="py-2 pl-3 pr-1 font-medium">#</th>
              <th scope="col" className="py-2 pr-2 font-medium">Team</th>
              <th scope="col" className="w-8 py-2 text-center font-medium">P</th>
              <th scope="col" className="hidden w-8 py-2 text-center font-medium sm:table-cell">W</th>
              <th scope="col" className="hidden w-8 py-2 text-center font-medium sm:table-cell">D</th>
              <th scope="col" className="hidden w-8 py-2 text-center font-medium sm:table-cell">L</th>
              <th scope="col" className="w-10 py-2 text-center font-medium">GD</th>
              <th scope="col" className="w-9 py-2 text-center font-medium">Pts</th>
              <th scope="col" className="hidden py-2 pr-3 font-medium md:table-cell">Form</th>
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
                  <td className="py-2 pr-2">
                    <span className="flex items-center gap-2">
                      <TeamAvatar name={s.team} size={30} />
                      <span className={mine ? "font-bold text-[var(--accent)]" : "text-[var(--text)]"}>
                        {s.team}
                      </span>
                    </span>
                  </td>
                  <td className="py-2 text-center text-[var(--dim)]">{s.played}</td>
                  <td className="hidden py-2 text-center text-[var(--dim)] sm:table-cell">{s.won}</td>
                  <td className="hidden py-2 text-center text-[var(--dim)] sm:table-cell">{s.drawn}</td>
                  <td className="hidden py-2 text-center text-[var(--dim)] sm:table-cell">{s.lost}</td>
                  <td className="py-2 text-center text-[var(--dim)]">
                    {s.goal_difference > 0 ? `+${s.goal_difference}` : s.goal_difference}
                  </td>
                  <td className="py-2 text-center font-bold text-[var(--text)]">{s.points}</td>
                  <td className="hidden py-2 pr-3 md:table-cell">
                    <FormDots form={s.form} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--dim)]">
        <span><span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: "var(--accent)" }} />Champions League</span>
        <span><span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: "var(--border)" }} />Europa League</span>
        <span><span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ background: "var(--loss)" }} />Relegation</span>
      </div>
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
}: {
  fixtures: Fixture[];
  standings: Standing[];
  followed: string;
  standingsUpdatedAt: string | null;
}) {
  const [mode, setMode] = useState<"fixtures" | "results" | "standings">("fixtures");
  const modes = [
    { id: "fixtures", label: "Fixtures" },
    { id: "results", label: "Results" },
    { id: "standings", label: "Standings" },
  ] as const;
  return (
    <div>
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
            onClick={() => setMode(m.id)}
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
        />
      ) : (
        <FixturesView
          fixtures={fixtures}
          followed={followed}
          mode={mode === "fixtures" ? "upcoming" : "results"}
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
}: {
  news: Article[];
  rumours: Rumour[];
  completed: CompletedDeal[];
}) {
  const [mode, setMode] = useState<"news" | "rumours" | "completed">("news");
  const modes = [
    { id: "news", label: "Transfer News" },
    { id: "rumours", label: "Rumours" },
    { id: "completed", label: "Completed" },
  ] as const;
  return (
    <div>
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
            onClick={() => setMode(m.id)}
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
              sources for the Premier League right now. Confirmed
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
              No transfer rumours from the gossip columns right now. When
              they appear, every one is labelled RUMOUR with who reported
              it — never presented as fact.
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
              BBC Sport's done-deals list has no Premier League deals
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
                — fees shown exactly as reported there.
              </p>
            ) : null}
          </div>
        )
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// App shell — wordmark header (Unbounded, exact "ChipKick" casing),
// tab bar in the footer.
// The layered accuracy system still runs behind every refresh on the
// server (fail-closed: bad data never overwrites the last good cache);
// it just isn't displayed in the app any more.
// ---------------------------------------------------------------------------

export function App() {
  const [tab, setTab] = useState<Tab>("news");
  const [menuOpen, setMenuOpen] = useState(false);
  const [newsTeam, setNewsTeam] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const autoRefreshed = useRef(false);

  const news = useQuery({
    queryKey: ["news", newsTeam ?? "all"],
    queryFn: async () =>
      newsTeam ? await api.getNews({ team: newsTeam }) : await api.getNews({}),
  });
  const fixturesQ = useQuery({
    queryKey: ["fixtures"],
    queryFn: () => api.getFixtures({}),
  });
  const standingsQ = useQuery({
    queryKey: ["standings"],
    queryFn: () => api.getStandings({}),
  });
  const followedQ = useQuery({
    queryKey: ["followed-team"],
    queryFn: () => api.getFollowedTeam({}),
  });
  const transfersQ = useQuery({
    queryKey: ["transfers"],
    queryFn: () => api.getTransfers({}),
  });
  const teamsQ = useQuery({
    queryKey: ["teams"],
    queryFn: () => api.getTeams({}),
  });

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

  const followed = followedQ.data?.team ?? "Aston Villa";
  const fixtures = fixturesQ.data?.fixtures ?? [];
  const articles = news.data?.articles ?? [];
  const standings = standingsQ.data?.standings ?? [];
  const loading =
    (news.isPending || fixturesQ.isPending || standingsQ.isPending) &&
    articles.length === 0;

  const tabs: { id: Tab; label: string; Icon: typeof Newspaper }[] = [
    { id: "news", label: "News", Icon: Newspaper },
    { id: "fixtures", label: "Fixtures", Icon: CalendarDays },
    { id: "transfers", label: "Transfers", Icon: ArrowLeftRight },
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
              onClick={() => setMenuOpen((v) => !v)}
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
          </div>

          {menuOpen ? (
            <nav
              aria-label="Menu"
              className="mt-3 border-t border-[var(--border-soft)] pb-1 pt-2"
            >
              {tabs.map(({ id, label, Icon }) => {
                const active = tab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => {
                      setTab(id);
                      setMenuOpen(false);
                    }}
                    className={`flex w-full items-center gap-3 rounded-md px-2 py-2.5 text-left text-base font-semibold ${
                      active ? "text-[var(--accent)]" : "text-[var(--text)]"
                    }`}
                  >
                    <Icon size={20} aria-hidden />
                    {label}
                  </button>
                );
              })}
              <div className="mt-2 border-t border-[var(--border-soft)] px-2 pb-2 pt-3 text-xs leading-relaxed text-[var(--dim)]">
                <p>
                  The app refreshes itself — new headlines, fixtures and the
                  table land here automatically.
                </p>
                {news.data?.updated_at ? (
                  <p className="mt-1">
                    News updated {timeAgo(news.data.updated_at)} · BBC Sport,
                    The Guardian, Sky Sports
                  </p>
                ) : null}
                <p className="mt-1">
                  ChipKickMedia is an independent fan app — not affiliated
                  with the Premier League, the EFL or any club.
                </p>
              </div>
            </nav>
          ) : null}
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pb-28 pt-4">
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
                    News updated {timeAgo(news.data.updated_at)} · BBC Sport, The Guardian, Sky Sports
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
                />
              )
            ) : null}
          </>
        )}
      </main>

      <footer className="fixed inset-x-0 bottom-0 z-10 border-t border-[var(--border)] bg-[var(--bg)] pb-safe">
        <nav
          aria-label="Sections"
          className="mx-auto grid max-w-3xl grid-cols-3 px-2"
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
