// Watch library — the 28 verified YouTube football channels from the
// Best Football YouTube Channels research (9–10 Dec 2026), grouped by
// league. Every field comes from that research: owner / type, language,
// subscriber count (public YouTube counts as of late Nov – early Dec
// 2026, rounded by YouTube) and what the channel covers. Links are the
// report's verbatim channel URLs.
//
// Watching happens on YouTube itself: the Watch on YouTube button links
// OUT to the channel — no video is embedded, hosted or copied by this
// app, and full credit stays with the creators. None of these channels
// is a live-match source; live matches sit with the rights holders.
//
// Each channel also carries its YouTube channel id (ytChannelId, read
// off the channel's own page on 10 Dec 2026): the daily media scan in
// refreshData reads the channel's public YouTube RSS feed and keeps
// the rolling 5 latest videos per channel, each linking straight to
// that video on YouTube. Those lists come from the getMediaLibrary
// action — this file only holds the channel directory.
//
// Excluded per the research / user's call: Football Daily (flagged
// dormant in 2026), That's Football and B/R Football (handles not
// verified, so not linked blindly). Optus Sport no longer exists as a
// football channel — its YouTube presence is now Stan Sport Football.

export interface WatchChannel {
  id: string;
  ytChannelId: string; // the channel's YouTube channel id (UC…), for its RSS feed
  name: string;
  owner: string; // owner / type, e.g. "Official league", "Broadcaster — Sky Sports (UK)"
  language: string;
  subs: string; // approximate subscribers, as reported Dec 2026
  covers: string; // what the channel covers
  url: string; // the channel's YouTube URL, verbatim from the research
  note?: string; // a caveat the research attaches to this channel
}

export interface WatchGroup {
  id: string;
  label: string;
  channels: WatchChannel[];
}

export const WATCH_GROUPS: WatchGroup[] = [
  {
    id: "premier-league",
    label: "Premier League",
    channels: [
      {
        id: "premier-league-yt",
        ytChannelId: "UCG5qGWdu8nIRZqJ_GgDwQ-w",
        name: "Premier League",
        owner: "Official league",
        language: "English",
        subs: "10.3M subscribers",
        covers:
          "Every-goal and matchweek round-ups, classic highlights, FPL Deadline Countdown.",
        url: "https://www.youtube.com/@PremierLeague",
      },
      {
        id: "sky-sports-premier-league",
        ytChannelId: "UCNAf1k0yIjyGu3k9BwAg3lg",
        name: "Sky Sports Premier League",
        owner: "Broadcaster — Sky Sports (UK)",
        language: "English",
        subs: "6.08M subscribers",
        covers: "PL highlights, title-race analysis and interviews.",
        url: "https://www.youtube.com/@skysportspremierleague",
        note: "Some clips are UK-only or delayed in Australia.",
      },
      {
        id: "tnt-sports-football",
        ytChannelId: "UC4i_9WvfPRTuRWEaWyfKuFw",
        name: "TNT Sports Football",
        owner: "Broadcaster — TNT Sports (UK)",
        language: "English",
        subs: "6.51M subscribers",
        covers: "Premier League and Champions League highlights, classics and live cup coverage.",
        url: "https://www.youtube.com/@tntsportsfootball",
      },
      {
        id: "espn-fc-yt",
        ytChannelId: "UC6c1z7bA__85CIWZ_jpCK-Q",
        name: "ESPN FC",
        owner: "Broadcaster — ESPN",
        language: "English",
        subs: "5.43M subscribers",
        covers:
          "The daily ESPN FC show: Premier League, La Liga and Champions League debate, Power Rankings and Extra Time.",
        url: "https://www.youtube.com/@ESPNFC",
      },
      {
        id: "the-overlap",
        ytChannelId: "UCjXIw1GlwaY1IzpW_jN9iCQ",
        name: "The Overlap",
        owner: "Independent — Gary Neville / The Overlap",
        language: "English",
        subs: "1.83M subscribers",
        covers:
          "Stick to Football with Neville, Keane, Carragher, Wright and Jill Scott, long-form interviews and fan debate.",
        url: "https://www.youtube.com/@theoverlap",
      },
      {
        id: "the-united-stand",
        ytChannelId: "UCMmVPVb0BwSIOWVeDwlPocQ",
        name: "The United Stand",
        owner: "Independent fan channel — Mark Goldbridge (The Overlap group)",
        language: "English",
        subs: "2.34M subscribers",
        covers: "Manchester United news, transfers and live match watchalongs and reactions.",
        url: "https://www.youtube.com/@unitedstand",
      },
      {
        id: "aftv",
        ytChannelId: "UCBTy8j2cPy6zw68godcE7MQ",
        name: "AFTV",
        owner: "Independent fan channel — Arsenal Fan TV (AFTV Media)",
        language: "English",
        subs: "1.84M subscribers",
        covers: "Arsenal fan reactions, interviews and Premier League discussion.",
        url: "https://www.youtube.com/@aftvmedia",
      },
      {
        id: "talksport",
        ytChannelId: "UCWw6scNyopJ0yjMu1SyOEyw",
        name: "talkSPORT",
        owner: "Broadcaster — talkSPORT radio (News UK)",
        language: "English",
        subs: "1.99M subscribers",
        covers: "Phone-ins, debates and reactions with ex-pro pundits.",
        url: "https://www.youtube.com/@talksport",
      },
      {
        id: "sky-sports-football",
        ytChannelId: "UCZ7wY7MRDSygp63HIEfdQZA",
        name: "Sky Sports Football",
        owner: "Broadcaster — Sky Sports",
        language: "English",
        subs: "911K subscribers",
        covers: "EFL, SPFL, WSL, League Cup and Bundesliga clips.",
        url: "https://www.youtube.com/@skysportsfootball",
      },
      {
        id: "bbc-sport-yt",
        ytChannelId: "UCW6-BQWFA70Dyyc7ZpZ9Xlg",
        name: "BBC Sport",
        owner: "Broadcaster — BBC",
        language: "English",
        subs: "980K subscribers",
        covers: "General sport including football clips and features.",
        url: "https://www.youtube.com/@bbcsport",
      },
    ],
  },
  {
    id: "champions-league",
    label: "Champions League / Europe",
    channels: [
      {
        id: "uefa-yt",
        ytChannelId: "UCyGa1YEx9ST66rYrJTGIKOw",
        name: "UEFA",
        owner: "Official — UEFA",
        language: "English",
        subs: "7.4M subscribers",
        covers:
          "Champions League, Europa League, Conference League and EURO highlights, classics and best moments.",
        url: "https://www.youtube.com/@uefa",
      },
      {
        id: "cbs-sports-golazo",
        ytChannelId: "UCET00YnetHT7tOpu12v8jxg",
        name: "CBS Sports Golazo",
        owner: "Broadcaster — CBS Sports (US)",
        language: "English",
        subs: "3.16M subscribers",
        covers:
          "Extended Champions League highlights, Serie A, Morning Footy and Scoreline.",
        url: "https://www.youtube.com/@cbssportsgolazo",
      },
      {
        id: "dazn-football",
        ytChannelId: "UCSZ21xyG8w_33KriMM69IxQ",
        name: "DAZN Football",
        owner: "Broadcaster — DAZN",
        language: "English",
        subs: "3.17M subscribers",
        covers: "Global football highlights and shows across DAZN competitions.",
        url: "https://www.youtube.com/@daznfootball",
      },
      {
        id: "dazn-uefa-champions-league",
        ytChannelId: "UCB-GdMjyokO9lZkKU_oIK6g",
        name: "DAZN UEFA Champions League",
        owner: "Broadcaster — DAZN",
        language: "English",
        subs: "1.09M subscribers",
        covers: "Champions League-specific highlights.",
        url: "https://www.youtube.com/@daznuefachampionsleague",
      },
    ],
  },
  {
    id: "la-liga",
    label: "La Liga",
    channels: [
      {
        id: "laliga-yt",
        ytChannelId: "UCTv-XvfzLX3i4IGWAm4sbmA",
        name: "LALIGA EA SPORTS",
        owner: "Official league — LaLiga",
        language: "Spanish / English (mixed)",
        subs: "15.4M subscribers",
        covers:
          "Full match replays including classic El Clásicos, highlights, goal compilations and player features.",
        url: "https://www.youtube.com/@laliga",
        note: "Official highlights can be delayed, shortened or blocked depending on territory.",
      },
    ],
  },
  {
    id: "serie-a",
    label: "Serie A",
    channels: [
      {
        id: "serie-a-yt",
        ytChannelId: "UCBJeMCIeLQos7wacox4hmLQ",
        name: "Serie A",
        owner: "Official league — Lega Serie A",
        language: "English / Italian (mixed)",
        subs: "10.4M subscribers",
        covers: "Highlights, goals and compilations from every round.",
        url: "https://www.youtube.com/@seriea",
      },
    ],
  },
  {
    id: "bundesliga",
    label: "Bundesliga",
    channels: [
      {
        id: "bundesliga-yt",
        ytChannelId: "UC6UL29enLNe4mqwTfAyeNuw",
        name: "Bundesliga",
        owner: "Official league — DFL (international channel)",
        language: "English",
        subs: "5.91M subscribers",
        covers:
          "Highlights from every game, player and team features, and tactical analysis.",
        url: "https://www.youtube.com/@bundesliga",
      },
    ],
  },
  {
    id: "ligue-1",
    label: "Ligue 1",
    channels: [
      {
        id: "ligue-1-yt",
        ytChannelId: "UCQsH5XtIc9hONE1BQjucM0g",
        name: "Ligue 1 McDonald's",
        owner: "Official league — LFP",
        language: "French / English (mixed)",
        subs: "3.42M subscribers",
        covers: "Highlights, goals and compilations from every round.",
        url: "https://www.youtube.com/@ligue1",
      },
    ],
  },
  {
    id: "primeira-liga",
    label: "Primeira Liga",
    channels: [
      {
        id: "vsports-liga-portugal",
        ytChannelId: "UCuIlu5oGIj1RzHOYmeSV5Eg",
        name: "VSPORTS – Liga Portugal",
        owner: "League highlights channel — Liga Portugal / VSPORTS",
        language: "Portuguese",
        subs: "562K subscribers",
        covers: "Goals, match summaries, tops and flash interviews from Liga Portugal.",
        url: "https://www.youtube.com/@vsportsportugal",
      },
      {
        id: "sl-benfica-yt",
        ytChannelId: "UC8zrah5cNf2c3jKKeD_Z3fw",
        name: "SL Benfica",
        owner: "Official club — SL Benfica",
        language: "Portuguese",
        subs: "427K subscribers",
        covers: "Benfica highlights, press conferences and behind the scenes.",
        url: "https://www.youtube.com/@slbenfica",
      },
    ],
  },
  {
    id: "general-australian",
    label: "General / Australian",
    channels: [
      {
        id: "fifa-yt",
        ytChannelId: "UCpcTrCXblq78GZrTUTLWeBw",
        name: "FIFA",
        owner: "Official — FIFA",
        language: "English",
        subs: "36.1M subscribers",
        covers: "World Cup highlights and goals, and tournament content.",
        url: "https://www.youtube.com/@fifa",
      },
      {
        id: "stan-sport-football",
        ytChannelId: "UC0jPwNs4B7yJySNewHan5hQ",
        name: "Stan Sport Football",
        owner: "Broadcaster — Stan Sport (AU, Nine)",
        language: "English",
        subs: "~1.11M subscribers",
        covers:
          "Premier League, Champions League, FA Cup and Europa / Conference League highlights packaged for Australian viewers.",
        url: "https://www.youtube.com/@stansportfc",
        note: "This is the former Optus Sport football channel, rebadged — Optus Sport no longer covers football in Australia.",
      },
      {
        id: "stan-sport",
        ytChannelId: "UCNAMd7uZy8Y1ArZ58ZwXAjw",
        name: "Stan Sport",
        owner: "Broadcaster — Stan Sport (AU)",
        language: "English",
        subs: "245K subscribers",
        covers: "Stan's all-sport channel — rugby, tennis, football and Olympics, including Football Belongs documentaries.",
        url: "https://www.youtube.com/@stansportau",
      },
      {
        id: "a-leagues-yt",
        ytChannelId: "UCzRogd_oK3bzKvAW-4aLuPQ",
        name: "A-Leagues",
        owner: "Official league — Australian Professional Leagues",
        language: "English",
        subs: "~170–190K subscribers",
        covers:
          "A-League Men and Ninja A-League highlights, interviews and shows including A-Leagues Download and Total A-Leagues.",
        url: "https://www.youtube.com/@aleagues",
      },
      {
        id: "football-australia-yt",
        ytChannelId: "UC5qRwzD58S_sTEoLpl6AzTQ",
        name: "Football Australia",
        owner: "Official — Football Australia",
        language: "English",
        subs: "~286–289K subscribers",
        covers: "Socceroos, Matildas, youth teams, Hahn Australia Cup and the Australian Championship.",
        url: "https://www.youtube.com/@footballaustralia",
      },
      {
        id: "tifo-football",
        ytChannelId: "UCGYYNGmyhZ_kwBF_lqqXdAQ",
        name: "Tifo Football by The Athletic",
        owner: "Independent / media — The Athletic",
        language: "English",
        subs: "1.83M subscribers",
        covers: "Tactical, historical and geopolitical video essays and illustrated explainers.",
        url: "https://www.youtube.com/@tifo",
      },
      {
        id: "copa90",
        ytChannelId: "UCEPKlFeUjRY_1mpZP8GnkVg",
        name: "COPA90",
        owner: "Independent media — COPA90 (UK)",
        language: "English",
        subs: "1.34M subscribers",
        covers: "Global fan culture, derbies, travel documentaries and long-form stories.",
        url: "https://www.youtube.com/@copa90",
        note: "Posting less often in 2026 — best for its archive and culture films rather than daily uploads.",
      },
      {
        id: "men-in-blazers-yt",
        ytChannelId: "UCwWgXewMHxlPkP5FkxoZvKQ",
        name: "Men in Blazers",
        owner: "Independent / media — Men in Blazers (US)",
        language: "English",
        subs: "451K subscribers",
        covers: "US-facing Premier League and European discussion, interviews and culture.",
        url: "https://www.youtube.com/@meninblazers",
      },
    ],
  },
];
