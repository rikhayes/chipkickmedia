// Indie Voices — the independent football writers ChipKick links to
// (launch six, 2026-12-10, from the indie research report saved at
// ~/workspace/chipkick-indie-journalists-2026-12-10.md). Every writer
// owns their own publication; ChipKick shows only each writer's
// latest FREE post (headline + their own subtitle as a short snippet
// + time, scanned Mon/Wed/Fri server-side from the publication's own
// archive, free posts only — never a paywalled post) and links out to
// the post itself. Full credit stays with the writers.
//
// `url` is each publication's home page, copied verbatim from the
// research report — it is the link-out target on a source's card when
// no free post is stored for it yet. The Transfer Flow has no public
// feed or archive API (verified 2026-12-10), so it never has a stored
// post: its card always links out to the publication, with no
// headline — no text is ever invented for it.

export interface IndieSource {
  id: string;
  publication: string;
  author: string;
  beat: string;
  url: string;
}

export const INDIE_SOURCES: IndieSource[] = [
  {
    id: "grace-on-football",
    publication: "Grace on Football",
    author: "Grace Robertson",
    beat: "Premier League tactics and stats",
    url: "https://www.graceonfootball.com/",
  },
  {
    id: "expecting-goals",
    publication: "Expecting Goals",
    author: "Michael Caley",
    beat: "Soccer analytics — the numbers behind the game",
    url: "https://www.expectinggoals.com/",
  },
  {
    id: "original-football",
    publication: "Original Football",
    author: "David Skilling",
    beat: "Football business, ownership and culture",
    url: "https://originalfootball.substack.com/",
  },
  {
    id: "the-transfer-flow",
    publication: "The Transfer Flow",
    author: "Kim McCauley & Ted Knutson",
    beat: "Transfers run through a data filter",
    url: "https://www.thetransferflow.com/",
  },
  {
    id: "la-liga-and-beyond",
    publication: "La Liga and Beyond",
    author: "Jordan Thomas",
    beat: "Spanish football, the full pyramid",
    url: "https://jordthomas15.substack.com/",
  },
  {
    id: "bundesletter",
    publication: "Bundesletter",
    author: "Tom Ritchie",
    beat: "German football culture",
    url: "https://bundesletter.substack.com/",
  },
];
