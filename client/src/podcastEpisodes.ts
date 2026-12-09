// Latest-episode playback data for the Podcast Library — verified live
// on 9 Dec 2026 against each show's OWN official RSS feed (the feed
// Apple Podcasts lists for the show, via the iTunes lookup / search
// APIs). `audioUrl` is the episode enclosure on the creator's own host
// (Acast, Megaphone, Audioboom, the show's own site, …): the app only
// streams it in place — no audio file is hosted or copied by this app,
// and the listen counts at the creator's host, with full credit to the
// creators. `durationSecs` is the feed's own itunes:duration for that
// episode (never invented); the player also reads the real duration
// from the audio itself when it loads and prefers that. Every
// audioUrl was range-tested on 9 Dec 2026 and returned audio bytes
// (HTTP 206, audio/mpeg).
//
// A show with NO entry here has no verified playable feed episode, so
// it gets NO "Play here" button and no player at all — Subscribe
// only. (All 27 shows now have a verified entry; Added Time's Stan
// Sport Omny feed was verified live on 9 Dec 2026, latest episode
// 30 Nov 2026, its audio range-tested HTTP 206 audio/mpeg.)
//
// `subscribeUrl` is the show's official subscribe / follow page —
// its Apple Podcasts show page (every one checked live, HTTP 200 on
// 9 Dec 2026).

export interface PodcastEpisode {
  episodeTitle: string;
  audioUrl: string;
  durationSecs: number;
  feedUrl: string;
}

export const PODCAST_EPISODES: Record<string, PodcastEpisode> = {
  "football-weekly": {
    episodeTitle: "Manchester mayhem, stalemate in north London and Black Cats get lucky again – Football Weekly",
    audioUrl: "https://flex.acast.com/audio.guim.co.uk/2026/12/07-48527-gnl.fw.jg.07122026.manchester_united_held_hostage.mp3",
    durationSecs: 3652,
    feedUrl: "https://www.theguardian.com/football/series/footballweekly/podcast.xml",
  },
  "the-rest-is-football": {
    episodeTitle: "Why Manchester City Will Lose Their Appeal",
    audioUrl: "https://pdst.fm/e/traffic.megaphone.fm/GLT2381735172.mp3",
    durationSecs: 2277,
    feedUrl: "https://feeds.megaphone.fm/GLT8847082992",
  },
  "football-ramble": {
    episodeTitle: "Toilet throne",
    audioUrl: "https://sphinx.acast.com/p/acast/s/footballramble/e/6b193d6d8bcd6a21e7d3c82c/media.mp3",
    durationSecs: 2445,
    feedUrl: "https://feeds.acast.com/public/shows/8af0c347-5e6e-48e2-8fae-3f4e765c84ab",
  },
  "the-2-robbies": {
    episodeTitle: "Protest Pandemonium & Derby Deadlock",
    audioUrl: "https://traffic.omny.fm/d/clips/006cbbeb-1b7a-4729-b380-b3df0127e8db/c10b9dfe-5733-449c-8d2b-b3df0133129b/b656deea-b247-4c19-9283-b518016973c3/audio.mp3?utm_source=Podcast&in_playlist=d7567ff3-c90f-4e8a-be14-b3df013312a5",
    durationSecs: 3007,
    feedUrl: "https://www.omnycontent.com/d/playlist/006cbbeb-1b7a-4729-b380-b3df0127e8db/c10b9dfe-5733-449c-8d2b-b3df0133129b/d7567ff3-c90f-4e8a-be14-b3df013312a5/podcast.rss",
  },
  "sky-sports-premier-league-podcast": {
    episodeTitle: "Gabriel's header cancels out Mohammed Kudus stunner in north London derby draw",
    audioUrl: "https://episodes.captivate.fm/episode/9afd1fb7-4d42-4c49-a37b-220afa58e698.mp3?aw_0_1st.showid=2fb9921b-40d6-4413-8939-2e1533ca3b87&aw_0_1st.episodeid=9afd1fb7-4d42-4c49-a37b-220afa58e698",
    durationSecs: 3480,
    feedUrl: "https://feeds.captivate.fm/sky-sports-premierleague/",
  },
  "added-time": {
    episodeTitle: "AR Madness, Man United Nightmare & Is Alonso’s Time Running Out? • Nov 30",
    audioUrl: "https://pdst.fm/e/traffic.omny.fm/d/clips/88b564ea-a9a6-4751-910a-a5d800019396/bcbdd169-0d84-41e6-953b-b35c003009e4/2afbb31e-9170-4a0e-8981-b51200727c57/audio.mp3?utm_source=Podcast&in_playlist=327bfcc2-4431-4747-b6c9-b35c00300df7",
    durationSecs: 2072,
    feedUrl: "https://www.omnycontent.com/d/playlist/88b564ea-a9a6-4751-910a-a5d800019396/bcbdd169-0d84-41e6-953b-b35c003009e4/327bfcc2-4431-4747-b6c9-b35c00300df7/podcast.rss",
  },
  "official-uefa-champions-league-podcast": {
    episodeTitle: "Slavia Praha hit five against Bayern, as Barça move top of the league phase standings",
    audioUrl: "https://audioboom.com/posts/8990358.mp3?modified=1796771733&sid=4817854&source=rss",
    durationSecs: 2256,
    feedUrl: "https://audioboom.com/channels/4817854.rss",
  },
  "on-the-continent": {
    episodeTitle: "Ask OTC: A misfiring Ferran Torres, Real Sociedad’s American coach and Manuel Neuer’s confusing retirement",
    audioUrl: "https://sphinx.acast.com/p/open/s/64be9eec0ea5360011fa0255/e/6b1198808b88c5765763e6ea/media.mp3",
    durationSecs: 1838,
    feedUrl: "https://feeds.acast.com/public/shows/64be9eec0ea5360011fa0255",
  },
  "espn-fc": {
    episodeTitle: "Futbol W: CONCACAF W Championship Recap + World Cup Draw Preview + Drippin or Trippin",
    audioUrl: "https://www.podtrac.com/pts/redirect.mp3/traffic.megaphone.fm/ESP6712013507.mp3",
    durationSecs: 4597,
    feedUrl: "https://feeds.megaphone.fm/ESP9520742908",
  },
  "total-soccer-show": {
    episodeTitle: "Red cards, VAR reviews, beautiful goals, and more! Conference semifinals review | MLS Update",
    audioUrl: "https://sphinx.acast.com/p/open/s/6818cfc81d28d62313b34379/e/6b183f48399c9f4997aa9056/media.mp3",
    durationSecs: 4271,
    feedUrl: "https://feeds.acast.com/public/shows/6818cfc81d28d62313b34379",
  },
  "the-spanish-football-podcast": {
    episodeTitle: "A  tiny window of opportunity",
    audioUrl: "https://pscrb.fm/rss/p/traffic.megaphone.fm/COMG7434197114.mp3",
    durationSecs: 1771,
    feedUrl: "https://feeds.megaphone.fm/GLT4632612630",
  },
  "el-tel-and-jons-la-liga-weekly": {
    episodeTitle: "S6 Ep97: La Liga Weekly: The Best Game Ever!",
    audioUrl: "https://dts.podtrac.com/redirect.mp3/audioboom.com/posts/8990035.mp3?modified=1796732943&sid=4986059&source=rss",
    durationSecs: 4419,
    feedUrl: "https://audioboom.com/channels/4986059.rss",
  },
  "revista-de-la-liga": {
    episodeTitle: "Live with GH",
    audioUrl: "https://api.substack.com/feed/podcast/228477039/a65952077caca995a686973b25d64b86.mp3",
    durationSecs: 386,
    feedUrl: "https://api.substack.com/feed/podcast/2777468.rss",
  },
  "churros-y-tacticas": {
    episodeTitle: "Xabi Alonso Is Gone: REACTION",
    audioUrl: "https://pscrb.fm/rss/p/traffic.megaphone.fm/COMG7320883350.mp3?updated=1768249021",
    durationSecs: 6482,
    feedUrl: "https://feeds.megaphone.fm/COMG7838478196",
  },
  "the-italian-football-podcast": {
    episodeTitle: "Napoli 2-1 Club Brugge & Roma 0-0 Sporting CP Reaction",
    audioUrl: "https://pscrb.fm/rss/p/traffic.megaphone.fm/COMG5640040392.mp3",
    durationSecs: 1490,
    feedUrl: "https://feeds.megaphone.fm/COMG9991424110",
  },
  "serie-a-audio-experience": {
    episodeTitle: "Amorim Has Milan WAY Ahead of Schedule… Can They Win Serie A? 😳",
    audioUrl: "https://anchor.fm/s/2728ce00/podcast/play/130950737/https%3A%2F%2Fd3ctxlq1ktw2nl.cloudfront.net%2Fstaging%2F2026-11-8%2F438785471-44100-2-49c0b1e4d887b8.mp3",
    durationSecs: 5191,
    feedUrl: "https://anchor.fm/s/2728ce00/podcast/rss",
  },
  "rigore": {
    episodeTitle: "S6 E12 - An Early Christmas Miracle",
    audioUrl: "https://sphinx.acast.com/p/open/s/61fe7baaabccad0015d6b21c/e/6b1734406b3a970b7350c6da/media.mp3",
    durationSecs: 1774,
    feedUrl: "https://feeds.acast.com/public/shows/61fe7baaabccad0015d6b21c",
  },
  "the-calcio-guys": {
    episodeTitle: "Roma push for Scudetto & get result in UCL - Ep. 325 Ft. Steve from Chiesa di Totti",
    audioUrl: "https://anchor.fm/s/11a3b6d3c/podcast/play/130132947/https%3A%2F%2Fd3ctxlq1ktw2nl.cloudfront.net%2Fstaging%2F2026-10-26%2F437660817-44100-2-ff0cf955ea15e8.mp3",
    durationSecs: 2556,
    feedUrl: "https://anchor.fm/s/11a3b6d3c/podcast/rss",
  },
  "gegenpressing": {
    episodeTitle: "Bayern’s Shock Defeat: Fluke or Warning Sign?",
    audioUrl: "https://traffic.megaphone.fm/RPPSG2931299910.mp3",
    durationSecs: 1248,
    feedUrl: "https://feeds.megaphone.fm/RPPSG5036015047",
  },
  "the-bundesliga-show": {
    episodeTitle: "Mainz STUN RBL & Elversberg HAMMER VfB! MW12 REVIEW",
    audioUrl: "https://anchor.fm/s/37f77678/podcast/play/130890389/https%3A%2F%2Fd3ctxlq1ktw2nl.cloudfront.net%2Fstaging%2F2026-11-7%2Fd1900630-a38e-52ae-494b-9e263eb8e4b7.mp3",
    durationSecs: 3447,
    feedUrl: "https://anchor.fm/s/37f77678/podcast/rss",
  },
  "bundesliga-diaries": {
    episodeTitle: "Bundesliga Diaries December '26 Vol. 1",
    audioUrl: "https://bundesliga-diaries.com/podlove/file/21/s/feed/c/mp3/BLD212.mp3",
    durationSecs: 2830,
    feedUrl: "https://bundesliga-diaries.com/feed/mp3/",
  },
  "kicker-meets-dazn": {
    episodeTitle: "KMD #115 - Die Lehren aus dem Derby - und die Fragen beim VfB",
    audioUrl: "https://audio.podigee-cdn.net/2671160-m-e676cd18d21204c07bc147f48b7b68a9.mp3?source=feed",
    durationSecs: 3742,
    feedUrl: "https://kickermeetsdazn.podigee.io/feed/mp3",
  },
  "french-football-weekly": {
    episodeTitle: "FFW 8 - At the Death",
    audioUrl: "https://feeds.soundcloud.com/stream/2452264302-frenchfootballweekly-ffw-8-at-the-death.mp3",
    durationSecs: 2663,
    feedUrl: "https://feeds.soundcloud.com/users/soundcloud:users:56095046/sounds.rss",
  },
  "the-french-football-show": {
    episodeTitle: "Late Højbjerg Heroics Send Marseille Second | Ligue 1 Review",
    audioUrl: "https://api.riverside.com/hosting-analytics/media/7f7b62506354a746dd98b687ba1304dd15263c73b08352b29e65fc4e263ba70e/eyJlcGlzb2RlSWQiOiIwZTAxMzcxZC0xMGQyLTQyOTYtOGIwNy00YWNkZTdkYzYxY2MiLCJwb2RjYXN0SWQiOiI2MDk2YmJlOS04ZTUwLTRlZTgtYmJlYS1jMWU2M2I0M2QzMjkiLCJhY2NvdW50SWQiOiI2ODlhMGE0NTFiNjYxYjA2MGIzN2Y1MTciLCJwYXRoIjoibWVkaWEvY2xpcHMvNmIxNmUwMzZiM2IyZGVmMzAxNDZiYjI4L21hdHQtc3Bpcm9zLXN0dWRpby0yMDI2LTEyLTdfXzE2LTM1LTMubXAzIn0=.mp3",
    durationSecs: 2152,
    feedUrl: "https://api.riverside.fm/hosting/Op0RTOTY.rss",
  },
  "portuguesesoccer-com-podcast": {
    episodeTitle: "Liga Portugal Match Day 13, FC Porto in Control, Sporting CP Falls, Benfica Stays Close",
    audioUrl: "https://anchor.fm/s/cad19b4/podcast/play/130422695/https%3A%2F%2Fd3ctxlq1ktw2nl.cloudfront.net%2Fstaging%2F2026-11-1%2Ff75c1fbd-256d-d6f2-8aaa-45d250b97297.mp3",
    durationSecs: 1694,
    feedUrl: "https://anchor.fm/s/cad19b4/podcast/rss",
  },
  "men-in-blazers": {
    episodeTitle: "Men in Blazers Live! From Chicago Featuring Jeffery Simmons, Jeff Tweedy, Gregg Berhalter, and Cairo Santos",
    audioUrl: "https://rss.art19.com/episodes/6e5bbcd7-989b-4316-91be-52e68cca31e7.mp3?rss_browser=BAhJIgxNb3ppbGxhBjoGRVQ%3D--4f04cd103bfdd3e94cbbb356ead53321a4d63e94",
    durationSecs: 6381,
    feedUrl: "https://rss.art19.com/men-in-blazers",
  },
  "ranks-fc": {
    episodeTitle: "Champions League Takeaway: Snowy Slavia Stun Bayern, Raphinha Downs City, Villa Hold the Holders, A Huge Scrap in Athens & Everything Else",
    audioUrl: "https://injector.simplecastaudio.com/69ad834e-6d6b-46bf-8b29-1208f6ad6267/episodes/2d96fafa-e055-460f-9884-f8d95abba609/audio/128/default.mp3?aid=rss_feed&awCollectionId=69ad834e-6d6b-46bf-8b29-1208f6ad6267&awEpisodeId=2d96fafa-e055-460f-9884-f8d95abba609&feed=cx78LTfW",
    durationSecs: 2873,
    feedUrl: "https://feeds.simplecast.com/cx78LTfW",
  },
  "football-ramble-general": {
    episodeTitle: "Toilet throne",
    audioUrl: "https://sphinx.acast.com/p/acast/s/footballramble/e/6b193d6d8bcd6a21e7d3c82c/media.mp3",
    durationSecs: 2445,
    feedUrl: "https://feeds.acast.com/public/shows/8af0c347-5e6e-48e2-8fae-3f4e765c84ab",
  },
  "espn-fc-general": {
    episodeTitle: "Futbol W: CONCACAF W Championship Recap + World Cup Draw Preview + Drippin or Trippin",
    audioUrl: "https://www.podtrac.com/pts/redirect.mp3/traffic.megaphone.fm/ESP6712013507.mp3",
    durationSecs: 4597,
    feedUrl: "https://feeds.megaphone.fm/ESP9520742908",
  },
  "on-the-continent-general": {
    episodeTitle: "Ask OTC: A misfiring Ferran Torres, Real Sociedad’s American coach and Manuel Neuer’s confusing retirement",
    audioUrl: "https://sphinx.acast.com/p/open/s/64be9eec0ea5360011fa0255/e/6b1198808b88c5765763e6ea/media.mp3",
    durationSecs: 1838,
    feedUrl: "https://feeds.acast.com/public/shows/64be9eec0ea5360011fa0255",
  },
};

export const PODCAST_SUBSCRIBE_URLS: Record<string, string> = {
  "football-weekly": "https://podcasts.apple.com/podcast/id188674007",
  "the-rest-is-football": "https://podcasts.apple.com/podcast/id1701022490",
  "football-ramble": "https://podcasts.apple.com/podcast/id254078311",
  "the-2-robbies": "https://podcasts.apple.com/podcast/id983059644",
  "sky-sports-premier-league-podcast": "https://podcasts.apple.com/podcast/id1062532126",
  "official-uefa-champions-league-podcast": "https://podcasts.apple.com/us/podcast/official-uefa-champions-league-podcast/id1155100666",
  "on-the-continent": "https://podcasts.apple.com/podcast/id1699067317",
  "espn-fc": "https://podcasts.apple.com/podcast/id849326609",
  "total-soccer-show": "https://podcasts.apple.com/podcast/id327466681",
  "the-spanish-football-podcast": "https://podcasts.apple.com/gb/podcast/the-spanish-football-podcast/id687671367",
  "el-tel-and-jons-la-liga-weekly": "https://podcasts.apple.com/podcast/id1450322092",
  "revista-de-la-liga": "https://podcasts.apple.com/gb/podcast/revista-de-la-liga-with-graham-hunter/id988360681",
  "churros-y-tacticas": "https://podcasts.apple.com/podcast/id1131033280",
  "the-italian-football-podcast": "https://podcasts.apple.com/podcast/id1450987470",
  "serie-a-audio-experience": "https://podcasts.apple.com/us/podcast/serie-a-audio-experience-by-iftv/id1316098822",
  "rigore": "https://podcasts.apple.com/podcast/id1608869472",
  "the-calcio-guys": "https://podcasts.apple.com/podcast/id1485478957",
  "gegenpressing": "https://podcasts.apple.com/podcast/id1242831290",
  "the-bundesliga-show": "https://podcasts.apple.com/podcast/id1535472062",
  "bundesliga-diaries": "https://podcasts.apple.com/podcast/id1416558492",
  "kicker-meets-dazn": "https://podcasts.apple.com/podcast/id1473823676",
  "french-football-weekly": "https://podcasts.apple.com/podcast/id1145289635",
  "the-french-football-show": "http://podcasts.apple.com/gb/podcast/the-french-football-show/id1834019548",
  "portuguesesoccer-com-podcast": "http://podcasts.apple.com/ca/podcast/portuguesesoccer-com-podcast/id1474485009",
  "men-in-blazers": "https://podcasts.apple.com/podcast/id908407811",
  "ranks-fc": "https://podcasts.apple.com/us/podcast/ranks-fc-a-football-podcast/id1395236879",
  "football-ramble-general": "https://podcasts.apple.com/podcast/id254078311",
  "espn-fc-general": "https://podcasts.apple.com/podcast/id849326609",
  "on-the-continent-general": "https://podcasts.apple.com/podcast/id1699067317",
  "added-time": "https://podcasts.apple.com/us/podcast/added-time/id1840772522",
};
