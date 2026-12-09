// Podcast library — the 27 verified shows from the Best Football
// Podcasts research (9 Dec 2026), grouped by league. Every field comes
// from that research: hosts, publisher, frequency, latest episode,
// free / Patreon status and language. Links are the source URLs exactly
// as verified — listening happens at the source (Spotify / Apple /
// creator host); no audio is hosted by this app and full credit stays
// with the creators.
//
// In-app playback data (latest episode audio + duration, and the
// official subscribe URL per show) lives in `podcastEpisodes.ts`,
// verified against each show's own RSS feed. There is NO embed card:
// the Apple Podcasts embed player was removed — it rendered as a huge
// card. Audio streams from the creator's own host behind the thin
// pill player; nothing is hosted by this app.
//
// Excluded after checking (never list): Optus Sport Football Podcast
// (Optus Sport closed Aug 2025), Serie A Chronicles (ended Aug 2024),
// Golazzo (ended Oct 2021), House of Champions (dormant), Talking
// Fussball (no Dec 2026 episode found).

export interface PodcastShow {
  id: string;
  name: string;
  hosts: string;
  publisher: string;
  language: "English" | "German";
  frequency: string;
  latest: string;
  access: string;
  url: string;
}

export interface PodcastGroup {
  id: string;
  label: string;
  note?: string;
  shows: PodcastShow[];
}

export const PODCAST_GROUPS: PodcastGroup[] = [
  {
    id: "premier-league",
    label: "Premier League",
    shows: [
      {
        id: "football-weekly",
        name: "Football Weekly",
        hosts: "Max Rushden, Barry Glendenning + guests",
        publisher: "The Guardian",
        language: "English",
        frequency: "2–3× per week",
        latest: "Latest episode 7 Dec 2026",
        access: "Free",
        url: "https://www.theguardian.com/football/series/footballweekly",
      },
      {
        id: "the-rest-is-football",
        name: "The Rest Is Football",
        hosts: "Gary Lineker, Alan Shearer, Micah Richards",
        publisher: "Goalhanger",
        language: "English",
        frequency: "3× per week",
        latest: "Latest episode 9 Dec 2026",
        access: "Free",
        url: "https://podsdaily.com/podcast/the-rest-is-football",
      },
      {
        id: "football-ramble",
        name: "Football Ramble",
        hosts: "Marcus Speller, Jim Campbell, Luke Moore, Pete Donaldson + guests",
        publisher: "Stak",
        language: "English",
        frequency: "Weekdays in season",
        latest: "Latest episode 8 Dec 2026",
        access: "Free",
        url: "https://shows.acast.com/footballramble",
      },
      {
        id: "the-2-robbies",
        name: "The 2 Robbies",
        hosts: "Robbie Mustoe, Robbie Earle",
        publisher: "NBC Sports",
        language: "English",
        frequency: "After every matchweek",
        latest: "Latest episode 6 Dec 2026",
        access: "Free",
        url: "https://www.iheart.com/podcast/393-the-2-robbies-28170801/episode/protest-pandemonium-derby-deadlock-351613389/",
      },
      {
        id: "sky-sports-premier-league-podcast",
        name: "Sky Sports Premier League Podcast",
        hosts: "Dave Jones, Kelly Cates + rotating Sky pundits",
        publisher: "Sky Sports",
        language: "English",
        frequency: "Near-daily in season",
        latest: "Latest episode 6 Dec 2026",
        access: "Free",
        url: "https://www.skysports.com/podcasts/36578/11933957/sky-sports-premier-league-podcast-post-match-analysis-from-super-sunday-mnf-and-more",
      },
      {
        id: "added-time",
        name: "Added Time",
        hosts: "Niav Owens, Craig Foster, Tommy Oar + guests",
        publisher: "Stan Sport (Australia)",
        language: "English",
        frequency: "Weekly",
        latest: "Latest episode 30 Nov 2026",
        access: "Free (podcast feed)",
        url: "https://podcasts.apple.com/us/podcast/added-time/id1840772522",
      },
    ],
  },
  {
    id: "champions-league",
    label: "Champions League",
    shows: [
      {
        id: "official-uefa-champions-league-podcast",
        name: "Official UEFA Champions League Podcast",
        hosts: "Rob Daly, Chris Parrott + journalists",
        publisher: "UEFA",
        language: "English",
        frequency: "Every matchnight + weekly",
        latest: "Latest episode 8 Dec 2026",
        access: "Free",
        url: "https://podcasts.apple.com/us/podcast/official-uefa-champions-league-podcast/id1155100666",
      },
      {
        id: "on-the-continent",
        name: "On The Continent – A European Football Podcast",
        hosts: "Dotun Adebayo, Andy Brassell (+ Jonathan Johnson)",
        publisher: "Stak / Football Ramble",
        language: "English",
        frequency: "Thu + Fri in season",
        latest: "Latest episode 4 Dec 2026",
        access: "Free",
        url: "https://shows.acast.com/on-the-continent",
      },
      {
        id: "espn-fc",
        name: "ESPN FC",
        hosts: "Dan Thomas, Craig Burley, Stevie Nicol, Ali Moreno + guests",
        publisher: "ESPN",
        language: "English",
        frequency: "Daily",
        latest: "Latest episode 8 Dec 2026",
        access: "Free",
        url: "https://www.audioscrape.com/podcast/espn-fc",
      },
      {
        id: "total-soccer-show",
        name: "Total Soccer Show",
        hosts: "Taylor Rockwell, Joe Lowry, Jeff Reuter (+ Ryan Bailey, Graham Ruthven)",
        publisher: "Total Soccer Show / Acast",
        language: "English",
        frequency: "Several× per week",
        latest: "Latest episode 7 Dec 2026",
        access: "Free",
        url: "https://shows.acast.com/total-soccer-show-usmnt-champions-league-epl-and-more",
      },
    ],
  },
  {
    id: "la-liga",
    label: "La Liga",
    shows: [
      {
        id: "the-spanish-football-podcast",
        name: "The Spanish Football Podcast",
        hosts: "Phil Kitromilides, Sid Lowe, Alex Kirkland",
        publisher: "TSFP",
        language: "English",
        frequency: "2× per week",
        latest: "Latest episode 4 Dec 2026",
        access: "Free · extra content on Patreon",
        url: "https://podcasts.apple.com/gb/podcast/the-spanish-football-podcast/id687671367",
      },
      {
        id: "el-tel-and-jons-la-liga-weekly",
        name: "El Tel & Jon's La Liga Weekly",
        hosts: "Jon Driscoll, Terry Gibson",
        publisher: "Audioboom / La Liga Weekly",
        language: "English",
        frequency: "Weekly (Mon)",
        latest: "Latest episode 1 Dec 2026",
        access: "Free",
        url: "https://liveradiouk.com/podcast/71237-el-tel-jons-la-liga-weekly.html",
      },
      {
        id: "revista-de-la-liga",
        name: "Revista de la Liga with Graham Hunter",
        hosts: "Graham Hunter (+ Jamie Easton and guests)",
        publisher: "Revista de la Liga",
        language: "English",
        frequency: "Several× per week",
        latest: "Latest episode 8 Dec 2026",
        access: "Partially paywalled — free previews/shorts only",
        url: "https://podcasts.apple.com/gb/podcast/revista-de-la-liga-with-graham-hunter/id988360681",
      },
      {
        id: "churros-y-tacticas",
        name: "Churros y Tácticas",
        hosts: "Kiyan Sobhani, Diego Lorijn",
        publisher: "Churros y Tácticas / Managing Madrid",
        language: "English",
        frequency: "Irregular / roughly fortnightly",
        latest: "Last episode found 12 Jan 2026",
        access: "Free · raw version on Patreon",
        url: "https://zeno.fm/podcast/churros-y-tacticas/episodes/xabi-alonso-is-gone-reaction/",
      },
    ],
  },
  {
    id: "serie-a",
    label: "Serie A",
    shows: [
      {
        id: "the-italian-football-podcast",
        name: "The Italian Football Podcast",
        hosts: "Carlo Garganese, Nima Tavallaey",
        publisher: "Football Italia / Rocket Sports Internet",
        language: "English",
        frequency: "Thrice weekly in season",
        latest: "Latest episode 7 Dec 2026",
        access: "Free Mon episode · Tue/Thu Patreon-only",
        url: "https://p0dcasters.com/podcast/the-italian-football-podcast",
      },
      {
        id: "serie-a-audio-experience",
        name: "Serie A Audio Experience by IFTV",
        hosts: "Marco, Michael, Gaetano & Antonio (IFTV)",
        publisher: "Italian Football TV (IFTV)",
        language: "English",
        frequency: "Every few days",
        latest: "Latest episode 1 Dec 2026",
        access: "Free",
        url: "https://podcasts.apple.com/us/podcast/serie-a-audio-experience-by-iftv/id1316098822",
      },
      {
        id: "rigore",
        name: "Rigore! – The Italian Football Podcast",
        hosts: "Rigore! Productions",
        publisher: "Rigore! Productions / Acast",
        language: "English",
        frequency: "Weekly (Tue)",
        latest: "Latest episode 1 Dec 2026",
        access: "Free",
        url: "https://shows.acast.com/rigore-the-italian-football-podcast",
      },
      {
        id: "the-calcio-guys",
        name: "The Calcio Guys",
        hosts: "Nicholas, Adreano, Gianni",
        publisher: "The Calcio Guys",
        language: "English",
        frequency: "Weekly",
        latest: "Latest episode 26 Nov 2026",
        access: "Free",
        url: "https://podcasts.so/t?tag=serie%20a",
      },
    ],
  },
  {
    id: "bundesliga",
    label: "Bundesliga",
    shows: [
      {
        id: "gegenpressing",
        name: "Gegenpressing: The Bundesliga Podcast",
        hosts: "Manuel Veth, Dan Wighton, Stefan Bienkowski, Matt Ford",
        publisher: "Gegenpressing",
        language: "English",
        frequency: "Weekly + short episodes several× per week",
        latest: "Latest episode 6 Dec 2026",
        access: "Free",
        url: "https://gegenpressingpodcast.com/p/dortmund-win-the-revierderby-as-bayern",
      },
      {
        id: "the-bundesliga-show",
        name: "The Bundesliga Show",
        hosts: "Rory Petre, Mark Broadhurst",
        publisher: "The Bundesliga Show / Get German Football News",
        language: "English",
        frequency: "2× per week",
        latest: "Latest episode 7 Dec 2026",
        access: "Free",
        url: "https://ie.radio.net/podcast/over-the-bars-bundesliga-show",
      },
      {
        id: "bundesliga-diaries",
        name: "Bundesliga Diaries",
        hosts: "Jon Hartley, Richard, Mirko Lorenz, Jorge Satorre Mulet",
        publisher: "Bundesliga Diaries",
        language: "English",
        frequency: "~2× per month",
        latest: "Latest episode Dec 2026 (posted 8 Dec 2026)",
        access: "Free",
        url: "https://bundesliga-diaries.com/",
      },
      {
        id: "kicker-meets-dazn",
        name: "kicker meets DAZN – Der Fußball Podcast",
        hosts: "Matthias Dersch, Mario Krischel, Niklas Baumgart",
        publisher: "kicker / DAZN",
        language: "German",
        frequency: "Weekly (Mon)",
        latest: "Latest episode 7 Dec 2026",
        access: "Free",
        url: "https://soundnode.de/en/podcast/kicker-meets-dazn-der-fussball-podcast/",
      },
    ],
  },
  {
    id: "ligue-1",
    label: "Ligue 1",
    note: "Only two English-language shows could be verified active in Dec 2026 — the gap is stated rather than filled with an unverified show.",
    shows: [
      {
        id: "french-football-weekly",
        name: "French Football Weekly",
        hosts: "Kris, Phil, Tom (+ Jez/Chris per episode notes)",
        publisher: "French Football Weekly",
        language: "English",
        frequency: "Weekly",
        latest: "Latest episode 1 Dec 2026",
        access: "Free",
        url: "https://tunein.com/podcasts/Sports--Recreation-Podcasts/French-Football-Weekly-p3874357/?topicId=575398372",
      },
      {
        id: "the-french-football-show",
        name: "The French Football Show",
        hosts: "Matt Spiro (+ Tom Williams, Andy Scott, Jonathan Johnson, Baptiste Reynaud, Robin Bairner)",
        publisher: "The French Football Show",
        language: "English",
        frequency: "2× per week",
        latest: "Active Dec 2026",
        access: "Free",
        url: "http://podcasts.apple.com/gb/podcast/the-french-football-show/id1834019548",
      },
    ],
  },
  {
    id: "primeira-liga",
    label: "Primeira Liga",
    note: "Only one English-language show could be verified active in 2026 — the gap is stated rather than filled with an unverified show.",
    shows: [
      {
        id: "portuguesesoccer-com-podcast",
        name: "PortugueseSoccer.com Podcast",
        hosts: "PortugueseSoccer.com (host referred to as João in Apple reviews)",
        publisher: "PortugueseSoccer.com",
        language: "English",
        frequency: "Roughly weekly / after matchdays",
        latest: "Latest episode 19 Nov 2026",
        access: "Free",
        url: "http://podcasts.apple.com/ca/podcast/portuguesesoccer-com-podcast/id1474485009",
      },
    ],
  },
  {
    id: "general",
    label: "General / Multi-League",
    shows: [
      {
        id: "football-ramble-general",
        name: "Football Ramble",
        hosts: "Marcus Speller, Jim Campbell, Luke Moore, Pete Donaldson",
        publisher: "Stak",
        language: "English",
        frequency: "Weekdays in season",
        latest: "Latest episode 8 Dec 2026",
        access: "Free",
        url: "https://shows.acast.com/footballramble",
      },
      {
        id: "men-in-blazers",
        name: "Men In Blazers",
        hosts: "Roger Bennett, Rory Smith (+ Humphrey Ker)",
        publisher: "Men In Blazers",
        language: "English",
        frequency: "Mon / Wed European Nights / Thu preview",
        latest: "Latest episode 7 Dec 2026",
        access: "Free",
        url: "https://www.podengine.ai/podcasts/men-in-blazers",
      },
      {
        id: "ranks-fc",
        name: "Ranks FC – A Football Podcast",
        hosts: "Jack Collins, Dean Jones",
        publisher: "Ranks FC",
        language: "English",
        frequency: "Weekly (Wed) + Champions League Takeaway",
        latest: "Latest episode 2 Dec 2026",
        access: "Free · extra Mon/Fri episodes on Patreon",
        url: "https://podcasts.apple.com/us/podcast/ranks-fc-a-football-podcast/id1395236879",
      },
      {
        id: "espn-fc-general",
        name: "ESPN FC",
        hosts: "Dan Thomas, Craig Burley, Stevie Nicol, Ali Moreno",
        publisher: "ESPN",
        language: "English",
        frequency: "Daily",
        latest: "Latest episode 8 Dec 2026",
        access: "Free",
        url: "https://www.audioscrape.com/podcast/espn-fc",
      },
      {
        id: "on-the-continent-general",
        name: "On The Continent – A European Football Podcast",
        hosts: "Dotun Adebayo, Andy Brassell",
        publisher: "Stak / Football Ramble",
        language: "English",
        frequency: "Thu + Fri in season",
        latest: "Latest episode 4 Dec 2026",
        access: "Free",
        url: "https://shows.acast.com/on-the-continent",
      },
    ],
  },
];
