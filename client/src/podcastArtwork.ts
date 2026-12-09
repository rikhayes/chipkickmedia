// Show artwork for the pill player's small avatar — each show's own
// 100x100 artwork as listed by Apple Podcasts (iTunes search API,
// retrieved 9 Dec 2026) and stored in this app's assets, so the pill
// shows the real show image at 36px, never a big card. Shows with no
// entry fall back to the initials monogram in the pill. Added Time's
// artwork is its Apple Podcasts 100x100 image (iTunes lookup for
// id1840772522, retrieved 9 Dec 2026).

import art_football_weekly from "./assets/podcasts/football-weekly.jpg";
import art_the_rest_is_football from "./assets/podcasts/the-rest-is-football.jpg";
import art_football_ramble from "./assets/podcasts/football-ramble.jpg";
import art_the_2_robbies from "./assets/podcasts/the-2-robbies.jpg";
import art_sky_sports_premier_league_podcast from "./assets/podcasts/sky-sports-premier-league-podcast.jpg";
import art_added_time from "./assets/podcasts/added-time.jpg";
import art_official_uefa_champions_league_podcast from "./assets/podcasts/official-uefa-champions-league-podcast.jpg";
import art_on_the_continent from "./assets/podcasts/on-the-continent.jpg";
import art_espn_fc from "./assets/podcasts/espn-fc.jpg";
import art_total_soccer_show from "./assets/podcasts/total-soccer-show.jpg";
import art_the_spanish_football_podcast from "./assets/podcasts/the-spanish-football-podcast.jpg";
import art_el_tel_and_jons_la_liga_weekly from "./assets/podcasts/el-tel-and-jons-la-liga-weekly.jpg";
import art_revista_de_la_liga from "./assets/podcasts/revista-de-la-liga.jpg";
import art_churros_y_tacticas from "./assets/podcasts/churros-y-tacticas.jpg";
import art_the_italian_football_podcast from "./assets/podcasts/the-italian-football-podcast.jpg";
import art_serie_a_audio_experience from "./assets/podcasts/serie-a-audio-experience.jpg";
import art_rigore from "./assets/podcasts/rigore.jpg";
import art_the_calcio_guys from "./assets/podcasts/the-calcio-guys.jpg";
import art_gegenpressing from "./assets/podcasts/gegenpressing.jpg";
import art_the_bundesliga_show from "./assets/podcasts/the-bundesliga-show.jpg";
import art_bundesliga_diaries from "./assets/podcasts/bundesliga-diaries.jpg";
import art_kicker_meets_dazn from "./assets/podcasts/kicker-meets-dazn.jpg";
import art_french_football_weekly from "./assets/podcasts/french-football-weekly.jpg";
import art_the_french_football_show from "./assets/podcasts/the-french-football-show.jpg";
import art_portuguesesoccer_com_podcast from "./assets/podcasts/portuguesesoccer-com-podcast.jpg";
import art_men_in_blazers from "./assets/podcasts/men-in-blazers.jpg";
import art_ranks_fc from "./assets/podcasts/ranks-fc.jpg";

export const PODCAST_ARTWORK: Record<string, string> = {
  "football-weekly": art_football_weekly,
  "the-rest-is-football": art_the_rest_is_football,
  "football-ramble": art_football_ramble,
  "the-2-robbies": art_the_2_robbies,
  "sky-sports-premier-league-podcast": art_sky_sports_premier_league_podcast,
  "added-time": art_added_time,
  "official-uefa-champions-league-podcast": art_official_uefa_champions_league_podcast,
  "on-the-continent": art_on_the_continent,
  "espn-fc": art_espn_fc,
  "total-soccer-show": art_total_soccer_show,
  "the-spanish-football-podcast": art_the_spanish_football_podcast,
  "el-tel-and-jons-la-liga-weekly": art_el_tel_and_jons_la_liga_weekly,
  "revista-de-la-liga": art_revista_de_la_liga,
  "churros-y-tacticas": art_churros_y_tacticas,
  "the-italian-football-podcast": art_the_italian_football_podcast,
  "serie-a-audio-experience": art_serie_a_audio_experience,
  "rigore": art_rigore,
  "the-calcio-guys": art_the_calcio_guys,
  "gegenpressing": art_gegenpressing,
  "the-bundesliga-show": art_the_bundesliga_show,
  "bundesliga-diaries": art_bundesliga_diaries,
  "kicker-meets-dazn": art_kicker_meets_dazn,
  "french-football-weekly": art_french_football_weekly,
  "the-french-football-show": art_the_french_football_show,
  "portuguesesoccer-com-podcast": art_portuguesesoccer_com_podcast,
  "men-in-blazers": art_men_in_blazers,
  "ranks-fc": art_ranks_fc,
  "football-ramble-general": art_football_ramble,
  "espn-fc-general": art_espn_fc,
  "on-the-continent-general": art_on_the_continent,
};
