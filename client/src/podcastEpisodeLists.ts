// The 5 latest episodes per podcast show — pulled live on 9 Dec 2026
// from each show's OWN official RSS feed (the same feeds listed in
// podcastEpisodes.ts). Every entry is an episode enclosure on the
// creator's own host: title, publish date and duration exactly as the
// feed reports them, never invented. A show with no entry here has no
// verified feed episodes, so its card shows no episode drop-down.
// Added Time's 5 episodes were pulled live on 9 Dec 2026 from its Stan
// Sport Omny feed (verified in podcastEpisodes.ts).

export interface PodcastEpisodeEntry {
  title: string;
  dateIso: string; // YYYY-MM-DD from the feed's pubDate
  durationSecs: number; // feed's itunes:duration; 0 = not reported
  audioUrl: string;
}

export const PODCAST_EPISODE_LISTS: Record<string, PodcastEpisodeEntry[]> = {
  "football-weekly": [
    {
      "title": "PSG the late villains, Barça best City and Man Utd hold off Leipzig – Football Weekly",
      "dateIso": "2026-12-09",
      "durationSecs": 3025,
      "audioUrl": "https://flex.acast.com/audio.guim.co.uk/2026/12/09-45896-gnl.fw.jg.09122026.city_bested_by_barca.mp3"
    },
    {
      "title": "Manchester mayhem, stalemate in north London and Black Cats get lucky again – Football Weekly",
      "dateIso": "2026-12-07",
      "durationSecs": 3652,
      "audioUrl": "https://flex.acast.com/audio.guim.co.uk/2026/12/07-48527-gnl.fw.jg.07122026.manchester_united_held_hostage.mp3"
    },
    {
      "title": "Xabi Alonso saved and Manchester United’s relegation battle: Football Weekly",
      "dateIso": "2026-12-03",
      "durationSecs": 3095,
      "audioUrl": "https://flex.acast.com/audio.guim.co.uk/2026/12/03-45863-gnl.fw.jg.03122026.manchester_united_lose_again.mp3"
    },
    {
      "title": "Southampton win Spygate showdown and Cambridge savage Posh: Football Weekly",
      "dateIso": "2026-12-01",
      "durationSecs": 3340,
      "audioUrl": "https://flex.acast.com/audio.guim.co.uk/2026/11/30-60821-gnl.fw.jg.01122026.efl_special_spygate_showdown.mp3"
    },
    {
      "title": "Arsenal and Manchester City deliver a breathless and controversial cracker: Football Weekly",
      "dateIso": "2026-11-30",
      "durationSecs": 3300,
      "audioUrl": "https://flex.acast.com/audio.guim.co.uk/2026/11/30-46649-gnl.fw.jg.30112026.a_classic_between_arsenal_and_city.mp3"
    }
  ],
  "the-rest-is-football": [
    {
      "title": "Why Manchester City Will Lose Their Appeal",
      "dateIso": "2026-12-09",
      "durationSecs": 2277,
      "audioUrl": "https://pdst.fm/e/traffic.megaphone.fm/GLT2381735172.mp3"
    },
    {
      "title": "United's Day of Chaos, Kudus Stuns Arsenal & Sunderland Rule the North East",
      "dateIso": "2026-12-07",
      "durationSecs": 2970,
      "audioUrl": "https://pdst.fm/e/traffic.megaphone.fm/GLT8793559016.mp3"
    },
    {
      "title": "\"Rotten\" Man Utd Sink Lower, Arsenal Stall Again & Wirtz Hits His Stride",
      "dateIso": "2026-12-04",
      "durationSecs": 2404,
      "audioUrl": "https://pdst.fm/e/traffic.megaphone.fm/GLT8426693229.mp3"
    },
    {
      "title": "Man Utd sleepwalking, Ngumoha vs Dowman, and orgasmic goals",
      "dateIso": "2026-12-02",
      "durationSecs": 2490,
      "audioUrl": "https://pdst.fm/e/traffic.megaphone.fm/GLT1922775149.mp3"
    },
    {
      "title": "City Robbed by VAR? United Humiliated Again & Is Alonso in Trouble?",
      "dateIso": "2026-11-30",
      "durationSecs": 2639,
      "audioUrl": "https://pdst.fm/e/traffic.megaphone.fm/GLT1138661036.mp3"
    }
  ],
  "football-ramble": [
    {
      "title": "Toilet throne",
      "dateIso": "2026-12-09",
      "durationSecs": 2445,
      "audioUrl": "https://sphinx.acast.com/p/acast/s/footballramble/e/6b193d6d8bcd6a21e7d3c82c/media.mp3"
    },
    {
      "title": "Mailbag: Are match-going football fans being taken for granted?",
      "dateIso": "2026-12-08",
      "durationSecs": 2433,
      "audioUrl": "https://sphinx.acast.com/p/acast/s/footballramble/e/6b16bd50e16028b55102d91b/media.mp3"
    },
    {
      "title": "Brain Dedić",
      "dateIso": "2026-12-07",
      "durationSecs": 3516,
      "audioUrl": "https://sphinx.acast.com/p/acast/s/footballramble/e/6b1694762bb451348692b83e/media.mp3"
    },
    {
      "title": "My Biddy Aunt: Handballers",
      "dateIso": "2026-12-04",
      "durationSecs": 1503,
      "audioUrl": "https://sphinx.acast.com/p/acast/s/footballramble/e/6b12ccaeb55c1e25382c0362/media.mp3"
    },
    {
      "title": "The Preview Show: Burst the bubble",
      "dateIso": "2026-12-04",
      "durationSecs": 3366,
      "audioUrl": "https://sphinx.acast.com/p/acast/s/footballramble/e/6b12ac808b88c5765763e6eb/media.mp3"
    }
  ],
  "football-ramble-general": [
    {
      "title": "Toilet throne",
      "dateIso": "2026-12-09",
      "durationSecs": 2445,
      "audioUrl": "https://sphinx.acast.com/p/acast/s/footballramble/e/6b193d6d8bcd6a21e7d3c82c/media.mp3"
    },
    {
      "title": "Mailbag: Are match-going football fans being taken for granted?",
      "dateIso": "2026-12-08",
      "durationSecs": 2433,
      "audioUrl": "https://sphinx.acast.com/p/acast/s/footballramble/e/6b16bd50e16028b55102d91b/media.mp3"
    },
    {
      "title": "Brain Dedić",
      "dateIso": "2026-12-07",
      "durationSecs": 3516,
      "audioUrl": "https://sphinx.acast.com/p/acast/s/footballramble/e/6b1694762bb451348692b83e/media.mp3"
    },
    {
      "title": "My Biddy Aunt: Handballers",
      "dateIso": "2026-12-04",
      "durationSecs": 1503,
      "audioUrl": "https://sphinx.acast.com/p/acast/s/footballramble/e/6b12ccaeb55c1e25382c0362/media.mp3"
    },
    {
      "title": "The Preview Show: Burst the bubble",
      "dateIso": "2026-12-04",
      "durationSecs": 3366,
      "audioUrl": "https://sphinx.acast.com/p/acast/s/footballramble/e/6b12ac808b88c5765763e6eb/media.mp3"
    }
  ],
  "the-2-robbies": [
    {
      "title": "Protest Pandemonium & Derby Deadlock",
      "dateIso": "2026-12-06",
      "durationSecs": 3007,
      "audioUrl": "https://traffic.omny.fm/d/clips/006cbbeb-1b7a-4729-b380-b3df0127e8db/c10b9dfe-5733-449c-8d2b-b3df0133129b/b656deea-b247-4c19-9283-b518016973c3/audio.mp3?utm_source=Podcast&in_playlist=d7567ff3-c90f-4e8a-be14-b3df013312a5"
    },
    {
      "title": "Liverpool and Chelsea's Late Stunners; Wilcox Out as Man United Lose Once More",
      "dateIso": "2026-12-04",
      "durationSecs": 2935,
      "audioUrl": "https://traffic.omny.fm/d/clips/006cbbeb-1b7a-4729-b380-b3df0127e8db/c10b9dfe-5733-449c-8d2b-b3df0133129b/0d6b8a5b-b2bf-4796-86df-b51501882d4e/audio.mp3?utm_source=Podcast&in_playlist=d7567ff3-c90f-4e8a-be14-b3df013312a5"
    },
    {
      "title": "Controversy Galore in Arsenal vs Man City; Man United's A-Poch-caplyse; Alonso Stuttering at Chelsea",
      "dateIso": "2026-11-29",
      "durationSecs": 3007,
      "audioUrl": "https://traffic.omny.fm/d/clips/006cbbeb-1b7a-4729-b380-b3df0127e8db/c10b9dfe-5733-449c-8d2b-b3df0133129b/66c4f237-210b-425f-aca6-b511016d4440/audio.mp3?utm_source=Podcast&in_playlist=d7567ff3-c90f-4e8a-be14-b3df013312a5"
    },
    {
      "title": "Pochettino’s Painful Start, Yoro Sees Red",
      "dateIso": "2026-11-22",
      "durationSecs": 3035,
      "audioUrl": "https://traffic.omny.fm/d/clips/006cbbeb-1b7a-4729-b380-b3df0127e8db/c10b9dfe-5733-449c-8d2b-b3df0133129b/311d8a97-8070-4832-a81c-b50a016fe592/audio.mp3?utm_source=Podcast&in_playlist=d7567ff3-c90f-4e8a-be14-b3df013312a5"
    },
    {
      "title": "Manic Man United, City's Slip Continues, One Nil to the Arsenal Again",
      "dateIso": "2026-11-09",
      "durationSecs": 3057,
      "audioUrl": "https://traffic.omny.fm/d/clips/006cbbeb-1b7a-4729-b380-b3df0127e8db/c10b9dfe-5733-449c-8d2b-b3df0133129b/b95dba4c-b9aa-4849-b995-b4fd012051ca/audio.mp3?utm_source=Podcast&in_playlist=d7567ff3-c90f-4e8a-be14-b3df013312a5"
    }
  ],
  "sky-sports-premier-league-podcast": [
    {
      "title": "Gabriel's header cancels out Mohammed Kudus stunner in north London derby draw",
      "dateIso": "2026-12-06",
      "durationSecs": 3480,
      "audioUrl": "https://episodes.captivate.fm/episode/9afd1fb7-4d42-4c49-a37b-220afa58e698.mp3?aw_0_1st.showid=2fb9921b-40d6-4413-8939-2e1533ca3b87&aw_0_1st.episodeid=9afd1fb7-4d42-4c49-a37b-220afa58e698"
    },
    {
      "title": "Brentford strike late again as Man City miss chance to cut Arsenal’s lead",
      "dateIso": "2026-12-05",
      "durationSecs": 2531,
      "audioUrl": "https://episodes.captivate.fm/episode/0a961c30-639a-460a-b879-b315b2466c2a.mp3?aw_0_1st.showid=2fb9921b-40d6-4413-8939-2e1533ca3b87&aw_0_1st.episodeid=0a961c30-639a-460a-b879-b315b2466c2a"
    },
    {
      "title": "Bergvall levels after Muniz finish as Spurs miss rested Maddison",
      "dateIso": "2026-12-03",
      "durationSecs": 2452,
      "audioUrl": "https://episodes.captivate.fm/episode/0b9cef50-473c-4094-b25b-8cc80ab0df47.mp3?aw_0_1st.showid=2fb9921b-40d6-4413-8939-2e1533ca3b87&aw_0_1st.episodeid=0b9cef50-473c-4094-b25b-8cc80ab0df47"
    },
    {
      "title": "Poch’s winless run continues as The Magpies keep Man Utd down the pecking order of the table",
      "dateIso": "2026-12-02",
      "durationSecs": 3352,
      "audioUrl": "https://episodes.captivate.fm/episode/b7f603a6-a2fb-455b-a012-5eb81938bd51.mp3?aw_0_1st.showid=2fb9921b-40d6-4413-8939-2e1533ca3b87&aw_0_1st.episodeid=b7f603a6-a2fb-455b-a012-5eb81938bd51"
    },
    {
      "title": "Thomas-Asante brace leads Coventry to huge win over Ipswich",
      "dateIso": "2026-12-01",
      "durationSecs": 1995,
      "audioUrl": "https://episodes.captivate.fm/episode/5f301e38-03a6-4d01-a2f0-e0a699e639cd.mp3?aw_0_1st.showid=2fb9921b-40d6-4413-8939-2e1533ca3b87&aw_0_1st.episodeid=5f301e38-03a6-4d01-a2f0-e0a699e639cd"
    }
  ],
  "added-time": [
    {
      "title": "AR Madness, Man United Nightmare & Is Alonso’s Time Running Out? • Nov 30",
      "dateIso": "2026-11-30",
      "durationSecs": 2072,
      "audioUrl": "https://pdst.fm/e/traffic.omny.fm/d/clips/88b564ea-a9a6-4751-910a-a5d800019396/bcbdd169-0d84-41e6-953b-b35c003009e4/2afbb31e-9170-4a0e-8981-b51200727c57/audio.mp3?utm_source=Podcast&in_playlist=327bfcc2-4431-4747-b6c9-b35c00300df7"
    },
    {
      "title": "Baptism of Fire, Defensive Deja Vu & City Stumble • Nov 23",
      "dateIso": "2026-11-23",
      "durationSecs": 1981,
      "audioUrl": "https://pdst.fm/e/traffic.omny.fm/d/clips/88b564ea-a9a6-4751-910a-a5d800019396/bcbdd169-0d84-41e6-953b-b35c003009e4/700b1eba-b317-465f-96ad-b50b00533ca1/audio.mp3?utm_source=Podcast&in_playlist=327bfcc2-4431-4747-b6c9-b35c00300df7"
    },
    {
      "title": "Fog, Faults & VAR Controversy",
      "dateIso": "2026-11-09",
      "durationSecs": 1974,
      "audioUrl": "https://pdst.fm/e/traffic.omny.fm/d/clips/88b564ea-a9a6-4751-910a-a5d800019396/bcbdd169-0d84-41e6-953b-b35c003009e4/9d06fad7-d263-49cf-92da-b4fd01723d67/audio.mp3?utm_source=Podcast&in_playlist=327bfcc2-4431-4747-b6c9-b35c00300df7"
    },
    {
      "title": "THE LAST HURRAH!",
      "dateIso": "2026-05-26",
      "durationSecs": 2906,
      "audioUrl": "https://pdst.fm/e/traffic.omny.fm/d/clips/88b564ea-a9a6-4751-910a-a5d800019396/bcbdd169-0d84-41e6-953b-b35c003009e4/8527f04e-103c-45ec-8f63-b456007c73da/audio.mp3?utm_source=Podcast&in_playlist=327bfcc2-4431-4747-b6c9-b35c00300df7"
    },
    {
      "title": "THE MANAGER MERRY-GO-ROUND",
      "dateIso": "2026-05-19",
      "durationSecs": 3145,
      "audioUrl": "https://pdst.fm/e/traffic.omny.fm/d/clips/88b564ea-a9a6-4751-910a-a5d800019396/bcbdd169-0d84-41e6-953b-b35c003009e4/b55463c2-04ec-472d-b915-b44f0077d40b/audio.mp3?utm_source=Podcast&in_playlist=327bfcc2-4431-4747-b6c9-b35c00300df7"
    }
  ],
  "official-uefa-champions-league-podcast": [
    {
      "title": "Slavia Praha hit five against Bayern, as Barça move top of the league phase standings",
      "dateIso": "2026-12-08",
      "durationSecs": 2256,
      "audioUrl": "https://audioboom.com/posts/8990358.mp3?modified=1796771733&sid=4817854&source=rss"
    },
    {
      "title": "Barça and Liverpool strengthen position as Lille stun Bayern",
      "dateIso": "2026-11-25",
      "durationSecs": 1893,
      "audioUrl": "https://audioboom.com/posts/8981716.mp3?modified=1795647259&sid=4817854&source=rss"
    },
    {
      "title": "Real Madrid top table, Gala and Como win, Arsenal and City held",
      "dateIso": "2026-11-24",
      "durationSecs": 2283,
      "audioUrl": "https://audioboom.com/posts/8981348.mp3?modified=1795562095&sid=4817854&source=rss"
    },
    {
      "title": "Record-breaking Como hit nine as Real Madrid maintain perfect start",
      "dateIso": "2026-11-04",
      "durationSecs": 1923,
      "audioUrl": "https://audioboom.com/posts/8973407.mp3?modified=1793833672&sid=4817854&source=rss"
    },
    {
      "title": "Paris, LASK, Barcelona and Inter secure statement wins as Manchester United complete remarkable comeback",
      "dateIso": "2026-11-03",
      "durationSecs": 1977,
      "audioUrl": "https://audioboom.com/posts/8972894.mp3?modified=1793746990&sid=4817854&source=rss"
    }
  ],
  "on-the-continent": [
    {
      "title": "Ask OTC: A misfiring Ferran Torres, Real Sociedad’s American coach and Manuel Neuer’s confusing retirement",
      "dateIso": "2026-12-04",
      "durationSecs": 1838,
      "audioUrl": "https://sphinx.acast.com/p/open/s/64be9eec0ea5360011fa0255/e/6b1198808b88c5765763e6ea/media.mp3"
    },
    {
      "title": "Catch us if you can",
      "dateIso": "2026-12-03",
      "durationSecs": 2652,
      "audioUrl": "https://sphinx.acast.com/p/open/s/64be9eec0ea5360011fa0255/e/6b116a4809a5f3f20bf001a2/media.mp3"
    },
    {
      "title": "Ask OTC: Change at Fenerbahçe, no Lens return for Pierre Sage and Joshua Zirkzee’s future",
      "dateIso": "2026-11-27",
      "durationSecs": 1967,
      "audioUrl": "https://sphinx.acast.com/p/open/s/64be9eec0ea5360011fa0255/e/6b08628483f197730e175fdd/media.mp3"
    },
    {
      "title": "Just smile more, Kevin",
      "dateIso": "2026-11-26",
      "durationSecs": 2879,
      "audioUrl": "https://sphinx.acast.com/p/open/s/64be9eec0ea5360011fa0255/e/6b08240b83f197730e175fdc/media.mp3"
    },
    {
      "title": "Ask OTC: Kevin De Bruyne’s future, Arda Güler’s Real Madrid, and what happened to Fortuna Düsseldorf?",
      "dateIso": "2026-11-20",
      "durationSecs": 2354,
      "audioUrl": "https://sphinx.acast.com/p/open/s/64be9eec0ea5360011fa0255/e/6aff26f932451c67f189f4b7/media.mp3"
    }
  ],
  "on-the-continent-general": [
    {
      "title": "Ask OTC: A misfiring Ferran Torres, Real Sociedad’s American coach and Manuel Neuer’s confusing retirement",
      "dateIso": "2026-12-04",
      "durationSecs": 1838,
      "audioUrl": "https://sphinx.acast.com/p/open/s/64be9eec0ea5360011fa0255/e/6b1198808b88c5765763e6ea/media.mp3"
    },
    {
      "title": "Catch us if you can",
      "dateIso": "2026-12-03",
      "durationSecs": 2652,
      "audioUrl": "https://sphinx.acast.com/p/open/s/64be9eec0ea5360011fa0255/e/6b116a4809a5f3f20bf001a2/media.mp3"
    },
    {
      "title": "Ask OTC: Change at Fenerbahçe, no Lens return for Pierre Sage and Joshua Zirkzee’s future",
      "dateIso": "2026-11-27",
      "durationSecs": 1967,
      "audioUrl": "https://sphinx.acast.com/p/open/s/64be9eec0ea5360011fa0255/e/6b08628483f197730e175fdd/media.mp3"
    },
    {
      "title": "Just smile more, Kevin",
      "dateIso": "2026-11-26",
      "durationSecs": 2879,
      "audioUrl": "https://sphinx.acast.com/p/open/s/64be9eec0ea5360011fa0255/e/6b08240b83f197730e175fdc/media.mp3"
    },
    {
      "title": "Ask OTC: Kevin De Bruyne’s future, Arda Güler’s Real Madrid, and what happened to Fortuna Düsseldorf?",
      "dateIso": "2026-11-20",
      "durationSecs": 2354,
      "audioUrl": "https://sphinx.acast.com/p/open/s/64be9eec0ea5360011fa0255/e/6aff26f932451c67f189f4b7/media.mp3"
    }
  ],
  "espn-fc": [
    {
      "title": "Futbol W: CONCACAF W Championship Recap + World Cup Draw Preview + Drippin or Trippin",
      "dateIso": "2026-12-09",
      "durationSecs": 4597,
      "audioUrl": "https://www.podtrac.com/pts/redirect.mp3/traffic.megaphone.fm/ESP6712013507.mp3"
    },
    {
      "title": "City's Slump Continues",
      "dateIso": "2026-12-08",
      "durationSecs": 3003,
      "audioUrl": "https://www.podtrac.com/pts/redirect.mp3/traffic.megaphone.fm/ESP7110018957.mp3"
    },
    {
      "title": "Futbol Americas: Exclusive Sit Down With Lionel Messi+MLS Semifinals Set+Liga MX Finals Set+USMNT Roster Released",
      "dateIso": "2026-12-08",
      "durationSecs": 5333,
      "audioUrl": "https://www.podtrac.com/pts/redirect.mp3/traffic.megaphone.fm/ESP7873050553.mp3"
    },
    {
      "title": "The Premier League's Capital of Chaos",
      "dateIso": "2026-12-08",
      "durationSecs": 4453,
      "audioUrl": "https://www.podtrac.com/pts/redirect.mp3/traffic.megaphone.fm/ESP4589017645.mp3"
    },
    {
      "title": "Another Real Madrid Red Card",
      "dateIso": "2026-12-06",
      "durationSecs": 3698,
      "audioUrl": "https://www.podtrac.com/pts/redirect.mp3/traffic.megaphone.fm/ESP9403037334.mp3"
    }
  ],
  "espn-fc-general": [
    {
      "title": "Futbol W: CONCACAF W Championship Recap + World Cup Draw Preview + Drippin or Trippin",
      "dateIso": "2026-12-09",
      "durationSecs": 4597,
      "audioUrl": "https://www.podtrac.com/pts/redirect.mp3/traffic.megaphone.fm/ESP6712013507.mp3"
    },
    {
      "title": "City's Slump Continues",
      "dateIso": "2026-12-08",
      "durationSecs": 3003,
      "audioUrl": "https://www.podtrac.com/pts/redirect.mp3/traffic.megaphone.fm/ESP7110018957.mp3"
    },
    {
      "title": "Futbol Americas: Exclusive Sit Down With Lionel Messi+MLS Semifinals Set+Liga MX Finals Set+USMNT Roster Released",
      "dateIso": "2026-12-08",
      "durationSecs": 5333,
      "audioUrl": "https://www.podtrac.com/pts/redirect.mp3/traffic.megaphone.fm/ESP7873050553.mp3"
    },
    {
      "title": "The Premier League's Capital of Chaos",
      "dateIso": "2026-12-08",
      "durationSecs": 4453,
      "audioUrl": "https://www.podtrac.com/pts/redirect.mp3/traffic.megaphone.fm/ESP4589017645.mp3"
    },
    {
      "title": "Another Real Madrid Red Card",
      "dateIso": "2026-12-06",
      "durationSecs": 3698,
      "audioUrl": "https://www.podtrac.com/pts/redirect.mp3/traffic.megaphone.fm/ESP9403037334.mp3"
    }
  ],
  "total-soccer-show": [
    {
      "title": "Red cards, VAR reviews, beautiful goals, and more! Conference semifinals review | MLS Update",
      "dateIso": "2026-12-08",
      "durationSecs": 4271,
      "audioUrl": "https://sphinx.acast.com/p/open/s/6818cfc81d28d62313b34379/e/6b183f48399c9f4997aa9056/media.mp3"
    },
    {
      "title": "Are Tottenham finally a serious team again? | Weekend Review",
      "dateIso": "2026-12-07",
      "durationSecs": 3621,
      "audioUrl": "https://sphinx.acast.com/p/open/s/6818cfc81d28d62313b34379/e/6b16e2ad26baed146f84ae1b/media.mp3"
    },
    {
      "title": "What's going on with Jamal Musiala at Bayern Munich? | Listener Questions",
      "dateIso": "2026-12-03",
      "durationSecs": 2996,
      "audioUrl": "https://sphinx.acast.com/p/open/s/6818cfc81d28d62313b34379/e/6b119333887354fcc310aed0/media.mp3"
    },
    {
      "title": "Building our USMNT roster for the December camp | USMNT Weekly",
      "dateIso": "2026-12-02",
      "durationSecs": 3876,
      "audioUrl": "https://sphinx.acast.com/p/open/s/6818cfc81d28d62313b34379/e/6b104e21887354fcc374a0dd/media.mp3"
    },
    {
      "title": "How Nashville SC, Inter Miami flopped & breaking down the rest of the playoffs! | MLS Update",
      "dateIso": "2026-12-01",
      "durationSecs": 4228,
      "audioUrl": "https://sphinx.acast.com/p/open/s/6818cfc81d28d62313b34379/e/6b0ee56ca251010def3d8024/media.mp3"
    }
  ],
  "the-spanish-football-podcast": [
    {
      "title": "A  tiny window of opportunity",
      "dateIso": "2026-12-06",
      "durationSecs": 1771,
      "audioUrl": "https://pscrb.fm/rss/p/traffic.megaphone.fm/COMG7434197114.mp3"
    },
    {
      "title": "Matchday 15 Preview",
      "dateIso": "2026-12-04",
      "durationSecs": 2045,
      "audioUrl": "https://pscrb.fm/rss/p/traffic.megaphone.fm/COMG1921324779.mp3"
    },
    {
      "title": "A little bit obvious",
      "dateIso": "2026-11-30",
      "durationSecs": 2557,
      "audioUrl": "https://pscrb.fm/rss/p/traffic.megaphone.fm/COMG7506333000.mp3"
    },
    {
      "title": "Matchday 14 Preview",
      "dateIso": "2026-11-27",
      "durationSecs": 2024,
      "audioUrl": "https://pscrb.fm/rss/p/traffic.megaphone.fm/COMG4605986710.mp3"
    },
    {
      "title": "Comebacks",
      "dateIso": "2026-11-23",
      "durationSecs": 2637,
      "audioUrl": "https://pscrb.fm/rss/p/traffic.megaphone.fm/COMG5145050872.mp3"
    }
  ],
  "el-tel-and-jons-la-liga-weekly": [
    {
      "title": "S6 Ep97: La Liga Weekly: The Best Game Ever!",
      "dateIso": "2026-12-08",
      "durationSecs": 4419,
      "audioUrl": "https://dts.podtrac.com/redirect.mp3/audioboom.com/posts/8990035.mp3?modified=1796732943&sid=4986059&source=rss"
    },
    {
      "title": "S6 Ep96: La Liga Weekly: Terry Holding A Grudge!",
      "dateIso": "2026-12-01",
      "durationSecs": 3352,
      "audioUrl": "https://dts.podtrac.com/redirect.mp3/audioboom.com/posts/8983213.mp3?modified=1796124966&sid=4986059&source=rss"
    },
    {
      "title": "S6 Ep95: La Liga Weekly: Recycled Plot!",
      "dateIso": "2026-11-23",
      "durationSecs": 3704,
      "audioUrl": "https://dts.podtrac.com/redirect.mp3/audioboom.com/posts/8980535.mp3?modified=1795452846&sid=4986059&source=rss"
    },
    {
      "title": "S6 Ep94: La Liga Weekly: La Liga Latest",
      "dateIso": "2026-11-10",
      "durationSecs": 3262,
      "audioUrl": "https://dts.podtrac.com/redirect.mp3/audioboom.com/posts/8975287.mp3?modified=1794303946&sid=4986059&source=rss"
    },
    {
      "title": "S6 Ep93: La Liga Weekly: Mbappe vs Mao!",
      "dateIso": "2026-11-02",
      "durationSecs": 3302,
      "audioUrl": "https://dts.podtrac.com/redirect.mp3/audioboom.com/posts/8972087.mp3?modified=1793620141&sid=4986059&source=rss"
    }
  ],
  "revista-de-la-liga": [
    {
      "title": "Live with GH",
      "dateIso": "2026-12-08",
      "durationSecs": 386,
      "audioUrl": "https://api.substack.com/feed/podcast/228477039/a65952077caca995a686973b25d64b86.mp3"
    },
    {
      "title": "Jamie Spent Time With Unai Emery and Luis Enrique On Monday: Here’s What They Told Him",
      "dateIso": "2026-12-08",
      "durationSecs": 915,
      "audioUrl": "https://api.substack.com/feed/podcast/228382440/75ad8f0944b3d1068d587029e5e66858.mp3"
    },
    {
      "title": "HELL’S BELLS CHOLO’S BOYS SHIP 6 AT HOME IN 11-GOAL THRILLER, MADRID FALL AT THE CATHEDRAL, AND LORDY IS GORDY GOOD FOR BARÇA?",
      "dateIso": "2026-12-07",
      "durationSecs": 1906,
      "audioUrl": "https://api.substack.com/feed/podcast/228275293/b197553c59f921b68100f209079d0b3c.mp3"
    },
    {
      "title": "Live At Camp Nou with Jamie Easton pre Barça v Celta",
      "dateIso": "2026-12-05",
      "durationSecs": 488,
      "audioUrl": "https://api.substack.com/feed/podcast/228001427/4fc8f0d9068f5e5354c0f327117d90d5.mp3"
    },
    {
      "title": "BARÇA LOSE LAMINE, ATLETI LOSE AT CAMP NOU, MADRID CUT LOOSE AND ARDA IS AWESOME",
      "dateIso": "2026-12-03",
      "durationSecs": 297,
      "audioUrl": "https://api.substack.com/feed/podcast/227731083/cc5518bb74f683c6c0921286630fd154.mp3"
    }
  ],
  "churros-y-tacticas": [
    {
      "title": "Xabi Alonso Is Gone: REACTION",
      "dateIso": "2026-01-12",
      "durationSecs": 6482,
      "audioUrl": "https://pscrb.fm/rss/p/traffic.megaphone.fm/COMG7320883350.mp3?updated=1768249021"
    },
    {
      "title": "Will We Get A Clasico Final? CHURROS!",
      "dateIso": "2026-01-08",
      "durationSecs": 2115,
      "audioUrl": "https://pscrb.fm/rss/p/traffic.megaphone.fm/COMG5414078833.mp3?updated=1767896791"
    },
    {
      "title": "Laporta's appearance in court, more poor refereeing, and Xabi's Real Madrid needs to improve",
      "dateIso": "2025-12-15",
      "durationSecs": 4428,
      "audioUrl": "https://pscrb.fm/rss/p/traffic.megaphone.fm/COMG7714694005.mp3?updated=1765823961"
    },
    {
      "title": "Real Madrid Drop To Second In La Liga.",
      "dateIso": "2025-12-02",
      "durationSecs": 2669,
      "audioUrl": "https://pscrb.fm/rss/p/traffic.megaphone.fm/COMG5625115496.mp3?updated=1764690211"
    },
    {
      "title": "Real Madrid Are Letting Barcelona Back In The Title Race",
      "dateIso": "2025-11-24",
      "durationSecs": 3089,
      "audioUrl": "https://pscrb.fm/rss/p/traffic.megaphone.fm/COMG2865603273.mp3?updated=1764011123"
    }
  ],
  "the-italian-football-podcast": [
    {
      "title": "Napoli 2-1 Club Brugge & Roma 0-0 Sporting CP Reaction",
      "dateIso": "2026-12-08",
      "durationSecs": 1490,
      "audioUrl": "https://pscrb.fm/rss/p/traffic.megaphone.fm/COMG5640040392.mp3"
    },
    {
      "title": "Borussia Dortmund vs Inter Preview: Team News and Prediction",
      "dateIso": "2026-12-08",
      "durationSecs": 655,
      "audioUrl": "https://pscrb.fm/rss/p/traffic.megaphone.fm/COMG9655302945.mp3"
    },
    {
      "title": "Inter Comeback | Allegri Out? | Juventus Thrash Udinese",
      "dateIso": "2026-12-07",
      "durationSecs": 5859,
      "audioUrl": "https://pscrb.fm/rss/p/traffic.megaphone.fm/COMG4254723451.mp3"
    },
    {
      "title": "Are Inter’s Italian Players to Blame for Italy’s Problems?",
      "dateIso": "2026-12-02",
      "durationSecs": 912,
      "audioUrl": "https://pscrb.fm/rss/p/traffic.megaphone.fm/COMG2878753683.mp3"
    },
    {
      "title": "UEFA Euro 2028 Qualifying Draw: Italy Opponents and Format",
      "dateIso": "2026-12-01",
      "durationSecs": 719,
      "audioUrl": "https://pscrb.fm/rss/p/traffic.megaphone.fm/COMG7882776040.mp3"
    }
  ],
  "serie-a-audio-experience": [
    {
      "title": "Amorim Has Milan WAY Ahead of Schedule… Can They Win Serie A? 😳",
      "dateIso": "2026-12-08",
      "durationSecs": 5191,
      "audioUrl": "https://anchor.fm/s/2728ce00/podcast/play/130950737/https%3A%2F%2Fd3ctxlq1ktw2nl.cloudfront.net%2Fstaging%2F2026-11-8%2F438785471-44100-2-49c0b1e4d887b8.mp3"
    },
    {
      "title": "Serie A Has ANOTHER Scudetto Contender… Como Are FOR REAL",
      "dateIso": "2026-12-01",
      "durationSecs": 3159,
      "audioUrl": "https://anchor.fm/s/2728ce00/podcast/play/130446889/https%3A%2F%2Fd3ctxlq1ktw2nl.cloudfront.net%2Fstaging%2F2026-11-1%2F438088610-44100-2-4afa7d3645b86.mp3"
    },
    {
      "title": "PSG Couldn’t Handle Gasperini’s Roma 😳",
      "dateIso": "2026-11-26",
      "durationSecs": 762,
      "audioUrl": "https://anchor.fm/s/2728ce00/podcast/play/130166021/https%3A%2F%2Fd3ctxlq1ktw2nl.cloudfront.net%2Fstaging%2F2026-10-26%2F437706328-44100-2-2fd8c12ae2fcc8.mp3"
    },
    {
      "title": "4 Teams Can REALLY Win Serie A This Season",
      "dateIso": "2026-11-24",
      "durationSecs": 4028,
      "audioUrl": "https://anchor.fm/s/2728ce00/podcast/play/130028609/https%3A%2F%2Fd3ctxlq1ktw2nl.cloudfront.net%2Fstaging%2F2026-10-24%2F437520540-44100-2-67cdabb80cc7b8.mp3"
    },
    {
      "title": "From Beating France to THIS… Italy Got HUMBLED 😳",
      "dateIso": "2026-11-16",
      "durationSecs": 2613,
      "audioUrl": "https://anchor.fm/s/2728ce00/podcast/play/129543427/https%3A%2F%2Fd3ctxlq1ktw2nl.cloudfront.net%2Fstaging%2F2026-10-16%2F436865675-44100-2-f71d4b563249d8.mp3"
    }
  ],
  "rigore": [
    {
      "title": "S6 E12 - An Early Christmas Miracle",
      "dateIso": "2026-12-08",
      "durationSecs": 1774,
      "audioUrl": "https://sphinx.acast.com/p/open/s/61fe7baaabccad0015d6b21c/e/6b1734406b3a970b7350c6da/media.mp3"
    },
    {
      "title": "S6 E11 - Rampant Romans, Cool Como and Frivolous Fiorentina",
      "dateIso": "2026-12-01",
      "durationSecs": 1584,
      "audioUrl": "https://sphinx.acast.com/p/open/s/61fe7baaabccad0015d6b21c/e/6b0ddcb4ac85fa8cb3e14e26/media.mp3"
    },
    {
      "title": "S6 E10 - Goals, Goals, Goals (And Venezia sink again)",
      "dateIso": "2026-11-24",
      "durationSecs": 1476,
      "audioUrl": "https://sphinx.acast.com/p/open/s/61fe7baaabccad0015d6b21c/e/6b0493312cbb064312b07a5b/media.mp3"
    },
    {
      "title": "S6 E9 - The Fightback is On?",
      "dateIso": "2026-11-10",
      "durationSecs": 1682,
      "audioUrl": "https://sphinx.acast.com/p/open/s/61fe7baaabccad0015d6b21c/e/6af317a343e2f445c254e2fc/media.mp3"
    },
    {
      "title": "S6 E8 - Refeering Robbery",
      "dateIso": "2026-11-03",
      "durationSecs": 1612,
      "audioUrl": "https://sphinx.acast.com/p/open/s/61fe7baaabccad0015d6b21c/e/6ae9b78fe6f94e04193e1320/media.mp3"
    }
  ],
  "the-calcio-guys": [
    {
      "title": "Roma push for Scudetto & get result in UCL - Ep. 325 Ft. Steve from Chiesa di Totti",
      "dateIso": "2026-11-26",
      "durationSecs": 2556,
      "audioUrl": "https://anchor.fm/s/11a3b6d3c/podcast/play/130132947/https%3A%2F%2Fd3ctxlq1ktw2nl.cloudfront.net%2Fstaging%2F2026-10-26%2F437660817-44100-2-ff0cf955ea15e8.mp3"
    },
    {
      "title": "Italy miss out on Nations League quarters after loss to Belgium - Ep. 324 Reaction",
      "dateIso": "2026-11-17",
      "durationSecs": 2937,
      "audioUrl": "https://anchor.fm/s/11a3b6d3c/podcast/play/129588520/https%3A%2F%2Fd3ctxlq1ktw2nl.cloudfront.net%2Fstaging%2F2026-10-17%2F436925306-44100-2-d4524e8ed3a6e8.mp3"
    },
    {
      "title": "Serie A Calcio Carousel, Azzurri in Nations League, & Montreal Impact for Sale - Ep. 323",
      "dateIso": "2026-11-10",
      "durationSecs": 3751,
      "audioUrl": "https://anchor.fm/s/11a3b6d3c/podcast/play/129576092/https%3A%2F%2Fd3ctxlq1ktw2nl.cloudfront.net%2Fstaging%2F2026-10-16%2F436908614-48000-2-ce07bce9a533f239.mp3"
    },
    {
      "title": "Lazio jump to 1st in Serie A after Inter lose derby vs Milan - Calcio Carousel Ep. 322",
      "dateIso": "2026-11-05",
      "durationSecs": 3215,
      "audioUrl": "https://anchor.fm/s/11a3b6d3c/podcast/play/129575845/https%3A%2F%2Fd3ctxlq1ktw2nl.cloudfront.net%2Fstaging%2F2026-10-16%2F436908362-48000-2-835d3789d97c1ca7.mp3"
    },
    {
      "title": "Interview with FC Supra GK Joakim Milli! Ep. 321",
      "dateIso": "2026-11-05",
      "durationSecs": 2317,
      "audioUrl": "https://anchor.fm/s/11a3b6d3c/podcast/play/129576157/https%3A%2F%2Fd3ctxlq1ktw2nl.cloudfront.net%2Fstaging%2F2026-10-16%2F436908275-48000-2-c261ba51ffffaefb.mp3"
    }
  ],
  "gegenpressing": [
    {
      "title": "Bayern’s Shock Defeat: Fluke or Warning Sign?",
      "dateIso": "2026-12-09",
      "durationSecs": 1248,
      "audioUrl": "https://traffic.megaphone.fm/RPPSG2931299910.mp3"
    },
    {
      "title": "Dortmund Win the Revierderby as Bayern Hang On",
      "dateIso": "2026-12-06",
      "durationSecs": 3077,
      "audioUrl": "https://traffic.megaphone.fm/RPPSG5809015523.mp3"
    },
    {
      "title": "Wolfsburg vs Magdeburg, Chemie vs Dynamo and Schalke against Dortmund - Three Games to Watch",
      "dateIso": "2026-12-04",
      "durationSecs": 1150,
      "audioUrl": "https://traffic.megaphone.fm/RPPSG7865571465.mp3"
    },
    {
      "title": "Dynamo Dresden Fans: The Debate Over Policing and German Fan Culture",
      "dateIso": "2026-12-03",
      "durationSecs": 932,
      "audioUrl": "https://traffic.megaphone.fm/RPPSG6503527349.mp3"
    },
    {
      "title": "1860 Munich vs Bayern: Gernot Mang on Two Clubs, One City",
      "dateIso": "2026-12-01",
      "durationSecs": 511,
      "audioUrl": "https://traffic.megaphone.fm/RPPSG1610145049.mp3"
    }
  ],
  "the-bundesliga-show": [
    {
      "title": "Mainz STUN RBL & Elversberg HAMMER VfB! MW12 REVIEW",
      "dateIso": "2026-12-07",
      "durationSecs": 3447,
      "audioUrl": "https://anchor.fm/s/37f77678/podcast/play/130890389/https%3A%2F%2Fd3ctxlq1ktw2nl.cloudfront.net%2Fstaging%2F2026-11-7%2Fd1900630-a38e-52ae-494b-9e263eb8e4b7.mp3"
    },
    {
      "title": "RETURN Of The REVIER DERBY To Produce A THRILLER! MW12 PREDICTIONS",
      "dateIso": "2026-12-03",
      "durationSecs": 2963,
      "audioUrl": "https://anchor.fm/s/37f77678/podcast/play/130631035/https%3A%2F%2Fd3ctxlq1ktw2nl.cloudfront.net%2Fstaging%2F2026-11-3%2Fdacd8c03-405b-25bf-32fe-7828ac814661.mp3"
    },
    {
      "title": "FIVE Team Title Race, Stunning Paderborn & BATTLE For 16th! MW11 REVIEW",
      "dateIso": "2026-12-01",
      "durationSecs": 4000,
      "audioUrl": "https://anchor.fm/s/37f77678/podcast/play/130481190/https%3A%2F%2Fd3ctxlq1ktw2nl.cloudfront.net%2Fstaging%2F2026-11-1%2Fe3d7db5a-67b1-77b2-ea8d-e555cd0ced1c.mp3"
    },
    {
      "title": "BVB To HOLD Top Spot & Can Freiburg SEE OFF Leipzig? MW11 PREDICTIONS",
      "dateIso": "2026-11-26",
      "durationSecs": 3434,
      "audioUrl": "https://anchor.fm/s/37f77678/podcast/play/130179470/https%3A%2F%2Fd3ctxlq1ktw2nl.cloudfront.net%2Fstaging%2F2026-10-26%2Ffb6f43bb-8478-f248-86a6-53d40ec76ea1.mp3"
    },
    {
      "title": "Werder DOMINATE Nord Derby & BVB Go TOP! MW10 REVIEW",
      "dateIso": "2026-11-26",
      "durationSecs": 3529,
      "audioUrl": "https://anchor.fm/s/37f77678/podcast/play/130179134/https%3A%2F%2Fd3ctxlq1ktw2nl.cloudfront.net%2Fstaging%2F2026-10-26%2F9ea6302e-ed00-9863-0b47-5ea07d4b99b0.mp3"
    }
  ],
  "bundesliga-diaries": [
    {
      "title": "Bundesliga Diaries December '26 Vol. 1",
      "dateIso": "2026-12-08",
      "durationSecs": 2830,
      "audioUrl": "https://bundesliga-diaries.com/podlove/file/21/s/feed/c/mp3/BLD212.mp3"
    },
    {
      "title": "Bundesliga Diaries November ’26 Vol. 2",
      "dateIso": "2026-11-18",
      "durationSecs": 3550,
      "audioUrl": "https://bundesliga-diaries.com/podlove/file/20/s/feed/c/mp3/BLD211.mp3"
    },
    {
      "title": "Bundesliga Diaries November '26 Vol. 1",
      "dateIso": "2026-11-02",
      "durationSecs": 2688,
      "audioUrl": "https://bundesliga-diaries.com/podlove/file/19/s/feed/c/mp3/BLD210.mp3"
    },
    {
      "title": "Bundesliga Diaries October '26 Vol. 2",
      "dateIso": "2026-10-23",
      "durationSecs": 2442,
      "audioUrl": "https://bundesliga-diaries.com/podlove/file/18/s/feed/c/mp3/BLD209.mp3"
    },
    {
      "title": "Bundesliga Diaries October '26 Vol. 1",
      "dateIso": "2026-10-07",
      "durationSecs": 2531,
      "audioUrl": "https://bundesliga-diaries.com/podlove/file/17/s/feed/c/mp3/BLD208.mp3"
    }
  ],
  "kicker-meets-dazn": [
    {
      "title": "KMD #115 - Die Lehren aus dem Derby - und die Fragen beim VfB",
      "dateIso": "2026-12-07",
      "durationSecs": 3742,
      "audioUrl": "https://audio.podigee-cdn.net/2671160-m-e676cd18d21204c07bc147f48b7b68a9.mp3?source=feed"
    },
    {
      "title": "KMD #114 - Hermann Löns, der FC Schalke brennt",
      "dateIso": "2026-11-30",
      "durationSecs": 3949,
      "audioUrl": "https://audio.podigee-cdn.net/2664373-m-eeff850c4129ae0d183b79b6d60f7cc7.mp3?source=feed"
    },
    {
      "title": "KMD #113 - Die Musiala-Kontroverse - und ein Fünfkampf um den Titel",
      "dateIso": "2026-11-23",
      "durationSecs": 3905,
      "audioUrl": "https://audio.podigee-cdn.net/2658037-m-8fd4019463113ab8af0c0cff595e169f.mp3?source=feed"
    },
    {
      "title": "KMD #112 - So Wirtz was",
      "dateIso": "2026-11-17",
      "durationSecs": 3192,
      "audioUrl": "https://audio.podigee-cdn.net/2653285-m-c43739ef0e18f26d6b51ca57e3a92bae.mp3?source=feed"
    },
    {
      "title": "Wir hören uns morgen!",
      "dateIso": "2026-11-16",
      "durationSecs": 88,
      "audioUrl": "https://audio.podigee-cdn.net/2652139-m-a6b65d54b7d17a784d94249b5e375ee2.mp3?source=feed"
    }
  ],
  "french-football-weekly": [
    {
      "title": "FFW 8 - At the Death",
      "dateIso": "2026-12-08",
      "durationSecs": 2663,
      "audioUrl": "https://feeds.soundcloud.com/stream/2452264302-frenchfootballweekly-ffw-8-at-the-death.mp3"
    },
    {
      "title": "FFW 7 - The Brest Show In Town",
      "dateIso": "2026-12-01",
      "durationSecs": 3043,
      "audioUrl": "https://feeds.soundcloud.com/stream/2448038703-frenchfootballweekly-ffw-7-the-brest-show-in-town.mp3"
    },
    {
      "title": "FFW 6 - The Chequered Flag",
      "dateIso": "2026-11-26",
      "durationSecs": 3833,
      "audioUrl": "https://feeds.soundcloud.com/stream/2444984706-frenchfootballweekly-ffw-6-the-chequered-flag.mp3"
    },
    {
      "title": "FFW 5 - Are Marseille back",
      "dateIso": "2026-11-10",
      "durationSecs": 4143,
      "audioUrl": "https://feeds.soundcloud.com/stream/2435725653-frenchfootballweekly-ffw-5-are-marseille-back.mp3"
    },
    {
      "title": "FFW 4 From Lyon to Lisbon",
      "dateIso": "2026-11-05",
      "durationSecs": 3466,
      "audioUrl": "https://feeds.soundcloud.com/stream/2432847369-frenchfootballweekly-ffw-4-from-lyon-to-lisbon.mp3"
    }
  ],
  "the-french-football-show": [
    {
      "title": "Late Højbjerg Heroics Send Marseille Second | Ligue 1 Review",
      "dateIso": "2026-12-07",
      "durationSecs": 2152,
      "audioUrl": "https://api.riverside.com/hosting-analytics/media/7f7b62506354a746dd98b687ba1304dd15263c73b08352b29e65fc4e263ba70e/eyJlcGlzb2RlSWQiOiIwZTAxMzcxZC0xMGQyLTQyOTYtOGIwNy00YWNkZTdkYzYxY2MiLCJwb2RjYXN0SWQiOiI2MDk2YmJlOS04ZTUwLTRlZTgtYmJlYS1jMWU2M2I0M2QzMjkiLCJhY2NvdW50SWQiOiI2ODlhMGE0NTFiNjYxYjA2MGIzN2Y1MTciLCJwYXRoIjoibWVkaWEvY2xpcHMvNmIxNmUwMzZiM2IyZGVmMzAxNDZiYjI4L21hdHQtc3Bpcm9zLXN0dWRpby0yMDI2LTEyLTdfXzE2LTM1LTMubXAzIn0=.mp3"
    },
    {
      "title": "Why Can’t Rennes Become a Ligue 1 Powerhouse? | Le Dossier",
      "dateIso": "2026-12-03",
      "durationSecs": 1720,
      "audioUrl": "https://api.riverside.com/hosting-analytics/media/df7b51ab56267a9780c2368fe1cdf1b54cc379ceee52b23a2e65fae6db60c6cb/eyJlcGlzb2RlSWQiOiIxNWNjYjZjZC01Yjk4LTRjMGEtYjgyZS02YWU5ZDQ3OTJiNTciLCJwb2RjYXN0SWQiOiI2MDk2YmJlOS04ZTUwLTRlZTgtYmJlYS1jMWU2M2I0M2QzMjkiLCJhY2NvdW50SWQiOiI2ODlhMGE0NTFiNjYxYjA2MGIzN2Y1MTciLCJwYXRoIjoibWVkaWEvY2xpcHMvNmIxMThkNzUxMmZkOTE0YTg1ZjZkNjE4L21hdHQtc3Bpcm9zLXN0dWRpby0yMDI2LTEyLTNfXzE1LTQwLTM5Lm1wMyJ9.mp3"
    },
    {
      "title": "Sima’s Five-Goal Night & Why Rennes Sacked Haise | Ligue 1 Review",
      "dateIso": "2026-11-30",
      "durationSecs": 2088,
      "audioUrl": "https://api.riverside.com/hosting-analytics/media/3db4af068d516d9da842207e5de09fa56c6c086d5f6eabfc84979dcf1e7dfb9b/eyJlcGlzb2RlSWQiOiI3NTRlNmRlMi1kZmUzLTQ1ZTEtOTNmMi00YTEwZmNlOWUyNWIiLCJwb2RjYXN0SWQiOiI2MDk2YmJlOS04ZTUwLTRlZTgtYmJlYS1jMWU2M2I0M2QzMjkiLCJhY2NvdW50SWQiOiI2ODlhMGE0NTFiNjYxYjA2MGIzN2Y1MTciLCJwYXRoIjoibWVkaWEvY2xpcHMvNmIwZDQ0YWI3ZTc3YjhmZDBkYzNmNzU1L21hdHQtc3Bpcm9zLXN0dWRpby0yMDI2LTExLTMwX185LTQwLTU5Lm1wMyJ9.mp3"
    },
    {
      "title": "What’s Gone Wrong at Strasbourg Under BlueCo? | Le Dossier",
      "dateIso": "2026-11-26",
      "durationSecs": 1734,
      "audioUrl": "https://api.riverside.com/hosting-analytics/media/d75f3cff595adc928a2df7516c9ff7424cefa1761076f43c919b5b11acf72d24/eyJlcGlzb2RlSWQiOiIxMWFmODNkYS1iZTM5LTQ1MzMtODQ2Mi1kOGIyZWVjZWNkZmQiLCJwb2RjYXN0SWQiOiI2MDk2YmJlOS04ZTUwLTRlZTgtYmJlYS1jMWU2M2I0M2QzMjkiLCJhY2NvdW50SWQiOiI2ODlhMGE0NTFiNjYxYjA2MGIzN2Y1MTciLCJwYXRoIjoibWVkaWEvY2xpcHMvNmIwODEyOTgxZjFlZTc0YThjMzE0Y2Q4L21hdHQtc3Bpcm9zLXN0dWRpby0yMDI2LTExLTI2X18xMS02LTIubXAzIn0=.mp3"
    },
    {
      "title": "Can PSG Cope Without Désiré Doué? | Ligue 1 Review",
      "dateIso": "2026-11-23",
      "durationSecs": 1547,
      "audioUrl": "https://api.riverside.com/hosting-analytics/media/95d9b4f0cd9725b97bb6e1abf887e83b8cfd781977831330373a1e41841fb50c/eyJlcGlzb2RlSWQiOiJjNWI4MDdmMC01NzFmLTQwMDQtOGI5Yy01ZWEzNDMyMjg1M2QiLCJwb2RjYXN0SWQiOiI2MDk2YmJlOS04ZTUwLTRlZTgtYmJlYS1jMWU2M2I0M2QzMjkiLCJhY2NvdW50SWQiOiI2ODlhMGE0NTFiNjYxYjA2MGIzN2Y1MTciLCJwYXRoIjoibWVkaWEvY2xpcHMvNmIwNDY4ODQzODIzZmYwNzk1ZWRjZDQxL21hdHQtc3Bpcm9zLXN0dWRpby0yMDI2LTExLTIzX18xNi0yMy0zMy5tcDMifQ==.mp3"
    }
  ],
  "portuguesesoccer-com-podcast": [
    {
      "title": "Liga Portugal Match Day 13, FC Porto in Control, Sporting CP Falls, Benfica Stays Close",
      "dateIso": "2026-12-01",
      "durationSecs": 1694,
      "audioUrl": "https://anchor.fm/s/cad19b4/podcast/play/130422695/https%3A%2F%2Fd3ctxlq1ktw2nl.cloudfront.net%2Fstaging%2F2026-11-1%2Ff75c1fbd-256d-d6f2-8aaa-45d250b97297.mp3"
    },
    {
      "title": "International Break Review: First Place, But More Chaos; Taca de Portugal Returns With Benfica, FC Porto, Sporting CP Playing",
      "dateIso": "2026-11-20",
      "durationSecs": 1761,
      "audioUrl": "https://anchor.fm/s/cad19b4/podcast/play/129788860/https%3A%2F%2Fd3ctxlq1ktw2nl.cloudfront.net%2Fstaging%2F2026-10-20%2F6272df34-50f7-8190-ca29-351b28ff65b3.mp3"
    },
    {
      "title": "International Break Preview: Portugal vs Denmark & Wales; New Era Begins Without Cristiano Ronaldo",
      "dateIso": "2026-11-13",
      "durationSecs": 1551,
      "audioUrl": "https://anchor.fm/s/cad19b4/podcast/play/129365466/https%3A%2F%2Fd3ctxlq1ktw2nl.cloudfront.net%2Fstaging%2F2026-10-13%2F840246fe-297c-33b8-21c3-1fbe607a0cd2.mp3"
    },
    {
      "title": "Liga Portugal Match Day 11, Paulo Fonseca Takes Over Sporting, Interview with Atletico CP President",
      "dateIso": "2026-11-05",
      "durationSecs": 3932,
      "audioUrl": "https://anchor.fm/s/cad19b4/podcast/play/128727546/https%3A%2F%2Fd3ctxlq1ktw2nl.cloudfront.net%2Fstaging%2F2026-10-5%2F8f7207fa-6752-288e-7d5d-3f9184cf1eff.mp3"
    },
    {
      "title": "Liga Portugal Match Day 10, Sporting's Manager Rumors, FC Porto & Benfica Qualify for Another Taca da Liga Final 4",
      "dateIso": "2026-10-31",
      "durationSecs": 1700,
      "audioUrl": "https://anchor.fm/s/cad19b4/podcast/play/128466885/https%3A%2F%2Fd3ctxlq1ktw2nl.cloudfront.net%2Fstaging%2F2026-9-31%2F5b2941a5-915d-701a-9f49-cc1edc238c5b.mp3"
    }
  ],
  "men-in-blazers": [
    {
      "title": "Men in Blazers Live! From Chicago Featuring Jeffery Simmons, Jeff Tweedy, Gregg Berhalter, and Cairo Santos",
      "dateIso": "2026-12-08",
      "durationSecs": 6381,
      "audioUrl": "https://rss.art19.com/episodes/6e5bbcd7-989b-4316-91be-52e68cca31e7.mp3?rss_browser=BAhJIgxNb3ppbGxhBjoGRVQ%3D--4f04cd103bfdd3e94cbbb356ead53321a4d63e94"
    },
    {
      "title": "Manchester United Win Despite Bus Blockade, Manchester City’s Crisis Deepens & Arsenal Keep Drawing: Men in Blazers 12/07/26",
      "dateIso": "2026-12-08",
      "durationSecs": 5847,
      "audioUrl": "https://rss.art19.com/episodes/b1a3bffc-ea70-4f36-b08a-4059ac98e0b8.mp3?rss_browser=BAhJIgxNb3ppbGxhBjoGRVQ%3D--4f04cd103bfdd3e94cbbb356ead53321a4d63e94"
    },
    {
      "title": "Arsenal and Tottenham Clash in North London Derby, Pochettino Seeks First Manchester United Win Against Coventry, Chelsea and Liverpool’s Battle of the Basques | Big Weekend Preview 12/03/26",
      "dateIso": "2026-12-03",
      "durationSecs": 2440,
      "audioUrl": "https://rss.art19.com/episodes/3f20b6d8-f037-4994-87d3-fa1905774faf.mp3?rss_browser=BAhJIgxNb3ppbGxhBjoGRVQ%3D--4f04cd103bfdd3e94cbbb356ead53321a4d63e94"
    },
    {
      "title": "Handball Controversy at the Emirates, Pochettino’s Nightmare Old Trafford Debut & Pressure Mounts on Xabi Alonso: Men in Blazers 11/30/26",
      "dateIso": "2026-11-30",
      "durationSecs": 5231,
      "audioUrl": "https://rss.art19.com/episodes/766a4267-ceaf-4db9-96c5-37445d557c48.mp3?rss_browser=BAhJIgxNb3ppbGxhBjoGRVQ%3D--4f04cd103bfdd3e94cbbb356ead53321a4d63e94"
    },
    {
      "title": "Man United’s Woes Continue, Arsenal Frustrated by Dortmund & Man City Held by Napoli: European Nights 11/25/26",
      "dateIso": "2026-11-26",
      "durationSecs": 2096,
      "audioUrl": "https://rss.art19.com/episodes/a97f8df9-e05f-4fc9-8bb3-f7899f866ce4.mp3?rss_browser=BAhJIgxNb3ppbGxhBjoGRVQ%3D--4f04cd103bfdd3e94cbbb356ead53321a4d63e94"
    }
  ],
  "ranks-fc": [
    {
      "title": "Champions League Takeaway: Snowy Slavia Stun Bayern, Raphinha Downs City, Villa Hold the Holders, A Huge Scrap in Athens & Everything Else",
      "dateIso": "2026-12-09",
      "durationSecs": 2873,
      "audioUrl": "https://injector.simplecastaudio.com/69ad834e-6d6b-46bf-8b29-1208f6ad6267/episodes/2d96fafa-e055-460f-9884-f8d95abba609/audio/128/default.mp3?aid=rss_feed&awCollectionId=69ad834e-6d6b-46bf-8b29-1208f6ad6267&awEpisodeId=2d96fafa-e055-460f-9884-f8d95abba609&feed=cx78LTfW"
    },
    {
      "title": "Ranking Exciting Strikers Who Could Move in January",
      "dateIso": "2026-12-02",
      "durationSecs": 3565,
      "audioUrl": "https://injector.simplecastaudio.com/69ad834e-6d6b-46bf-8b29-1208f6ad6267/episodes/1b3c4cab-02bc-498d-88cd-d719b0fc3d78/audio/128/default.mp3?aid=rss_feed&awCollectionId=69ad834e-6d6b-46bf-8b29-1208f6ad6267&awEpisodeId=1b3c4cab-02bc-498d-88cd-d719b0fc3d78&feed=cx78LTfW"
    },
    {
      "title": "Champions League Takeaway: More United Chaos, PSG Look Mortal, Liverpool Soaring, Lille Beat Broken Bayern & Everything Else",
      "dateIso": "2026-11-26",
      "durationSecs": 3514,
      "audioUrl": "https://injector.simplecastaudio.com/69ad834e-6d6b-46bf-8b29-1208f6ad6267/episodes/2f49dd83-7619-415c-81f0-e49d5ba81048/audio/128/default.mp3?aid=rss_feed&awCollectionId=69ad834e-6d6b-46bf-8b29-1208f6ad6267&awEpisodeId=2f49dd83-7619-415c-81f0-e49d5ba81048&feed=cx78LTfW"
    },
    {
      "title": "Champions League Takeaway: Madrid Bring the Noise, City and Arsenal Stumble, Como Go Third & Everything Else",
      "dateIso": "2026-11-25",
      "durationSecs": 3626,
      "audioUrl": "https://injector.simplecastaudio.com/69ad834e-6d6b-46bf-8b29-1208f6ad6267/episodes/5987a9fc-29ba-4440-a90c-58934299dabd/audio/128/default.mp3?aid=rss_feed&awCollectionId=69ad834e-6d6b-46bf-8b29-1208f6ad6267&awEpisodeId=5987a9fc-29ba-4440-a90c-58934299dabd&feed=cx78LTfW"
    },
    {
      "title": "5x5: Predicting the Top Five in Europe's Top Five Leagues",
      "dateIso": "2026-11-18",
      "durationSecs": 4063,
      "audioUrl": "https://injector.simplecastaudio.com/69ad834e-6d6b-46bf-8b29-1208f6ad6267/episodes/912ab354-7f06-417d-b99c-185b2d8b8bf7/audio/128/default.mp3?aid=rss_feed&awCollectionId=69ad834e-6d6b-46bf-8b29-1208f6ad6267&awEpisodeId=912ab354-7f06-417d-b99c-185b2d8b8bf7&feed=cx78LTfW"
    }
  ]
};
