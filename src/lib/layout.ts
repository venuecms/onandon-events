// Layout that a page and the skeleton standing in for it have to agree on,
// or the page jumps when the streamed body replaces the placeholder. Shared
// constants rather than two copies of the same class string, because the
// copies drift silently: nothing about editing the real grid tells you a
// skeleton was shaped to the old one (src/components/skeletons.test.tsx
// asserts the skeletons carry these).

// The one responsive event grid, used by EventSections and by every skeleton
// that stands in for a page of cards.
//
// Three across at the widest, not four (VEN-1018). The row width is the only
// thing that decides how big a card is: the tracks are equal width inside the
// root's 1400px container, so four put a portrait card at 323px wide and
// three put it at 437px (measured at a 1512px viewport, gap-5 between). The
// trade that buys the bigger photo and the longer title is scroll: with
// EVENT_CARD_BOX at 3/4 a card goes 431px tall to 583px, so a screenful of
// the feed holds about six events where it held eight. src/lib/layout.test.ts
// holds the number, so a fourth column can't come back unremarked.
export const EVENT_GRID = 'grid gap-5 sm:grid-cols-2 lg:grid-cols-3'

// An event card's box, and the skeleton card's. A ratio rather than a height
// so every card in a row is the same size whatever it holds: the grid tracks
// are equal width, so an equal ratio is an equal height. It is also the only
// shape a skeleton can stand in for — a card sized by its content has no
// height to hold open, which is how the placeholder came to claim 3/4 of the
// column while an imageless card rendered 230px and the page jumped on the
// swap (VEN-1010).
//
// Unprefixed, which is a deliberate trade rather than an oversight. Below
// `sm` the grid is one column, so rows cannot be uneven there and an
// `sm:`-prefixed ratio would cost nothing in row alignment — but it would
// also mean a card is still two different sizes depending on its photo, on
// the viewport most of the traffic uses, which is the thing VEN-1010 is
// about. The portrait card is also what App View v0 draws. The cost, phone
// measured at 390px: an imageless card goes 230px → 477px, so a page of
// twelve roughly doubles in scroll height, and a sparse card is a tall
// gradient with three lines in it. If that reads badly, the answer is a
// shorter ratio on small screens (uniform at every width) rather than a
// floor on one of the two kinds of card.
export const EVENT_CARD_BOX = 'aspect-[3/4]'

// The card's surface, as opposed to its box: square, and filled with the
// shade a cover is washed against. Shared with the skeleton that stands in
// for a card, so a resolving feed cannot snap from one shape to another —
// the pair had already drifted once, when VEN-1030 squared the card and
// left the placeholder rounded and outlined.
//
// The hairline is the one place this departs from the frames, which draw no
// edge at all. Every card there has a photo bleeding into its corner, so the
// photo *is* the edge; ours does not always have one, and `bg-muted` on the
// paper is 1.19:1 — a card with no cover would otherwise have no perceptible
// boundary, and nor would any skeleton. Putting it on every card rather than
// only the coverless ones costs a 1px line just inside a photo and keeps the
// loading state honest about the shape it is standing in for.
export const EVENT_CARD_SURFACE =
  'overflow-hidden rounded-none border border-border bg-muted'

// The map's own box. Sized against the viewport rather than a fixed height:
// the heading and filter bar above it are tall enough that a plain 70vh map
// hangs off the bottom of the fold, taking the pin card with it.
export const MAP_FRAME =
  'relative h-[clamp(22rem,calc(100vh-24rem),44rem)] overflow-hidden rounded-lg ring-1 ring-border'

// For You per App View v0: the personal feed, the Activity Feed column, and
// — from xl — the discovery rail holding Follow Suggestions and the
// Genres, Artforms & Topics chips (VEN-1032; the Riso-Style frames are
// three columns and the token swap only reached two).
//
// The ladder is 1 → 2 → 3, and the two breakpoints are not the same
// decision. The Activity column collapses below lg because small screens
// reach it through the bottom nav's Activity tab instead; the rail waits
// for xl because of arithmetic. Inside the root's 1400px container, three
// tracks leave the feed 760px — two cards at 370px — and at the 1248px a
// 1280 viewport actually gives, 608px, or two at 294px. Bringing the rail
// in at lg would leave the feed 276px at 1024, which is one card's worth of
// width holding a grid.
//
// The side tracks narrow at xl rather than keeping their lg widths for the
// same reason: 340 + 300 of furniture either side of a 1248px page is more
// than half of it.
export const LANDING_COLUMNS =
  'flex flex-col gap-10 lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-10 xl:grid-cols-[minmax(0,1fr)_300px_260px]'

// The heading every landing column opens with: "Today", "Activity Feed", "Follow
// Suggestions". One value so the three sit on one line. That also takes each
// column having nothing above its title, so what is about the page as a whole
// goes above the grid. 24px is the design's `text-lg` step, Tailwind's text-2xl.
export const COLUMN_TITLE = 'font-display text-2xl font-bold'

// The viewport half of the rail's `hidden xl:flex`, as a media query, so the
// component that fetches for it can tell whether it is on screen — CSS hides
// the column but React still mounts it, and the rail's payload is the
// onboarding read. The same arrangement (and the same hazard) as
// ACTIVITY_COLUMN_MEDIA: src/lib/layout.test.ts holds this against
// LANDING_COLUMNS' own prefix and against Tailwind's `xl`, because a class
// edit that moved the rail to another breakpoint would otherwise leave the
// gate quietly disagreeing with what is painted.
export const DISCOVERY_RAIL_MEDIA = '(min-width: 80rem)'

// The event grid *inside* the landing feed, which is two across and not
// three. Not a second opinion about how wide a row should be — EVENT_GRID
// is still the answer for every full-width feed (VEN-1018) — but a
// different question: this grid lives in one track of the three-column
// landing page, so three cards in it would be 227px wide at the container's
// full 1400px, narrower than the four-across layout VEN-1018 rejected at
// 323px. The frames draw two here and three on All Events for exactly that
// reason.
//
// Here rather than written into the component, so that a change to either
// width is a change to this file and the skeleton standing in for the feed
// cannot drift from it (src/lib/layout.test.ts holds EVENT_GRID's own
// ladder; the landing one is checked against this constant).
export const LANDING_FEED_GRID = 'grid gap-5 sm:grid-cols-2'

// One day of the agenda list: a fixed gutter track so every day's date
// starts on the same left edge, which is the whole look. It collapses below
// sm, where a gutter this wide out of a 390px screen is most of the title's
// width.
//
// 9rem and not the ~7 the frames need, because our gutter says more than
// theirs: the Saved page keeps events from any year, so a label can read
// "Sat 14.6.25" rather than "Sat 14.6", and at 7rem that wraps onto two
// lines while every other row is one.
//
// Here rather than in the component for the usual reason this module exists:
// the Saved page's skeleton has to reserve the same track, and two copies of
// it drift without either edit mentioning the other.
export const AGENDA_COLUMNS =
  'flex flex-col gap-2 sm:grid sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-x-6'

// The discovery rail's panels: the flat grey card the frames give Follow
// Suggestions, shared with the chip cloud under it so the two read as one
// column of furniture. Square and borderless — unlike EVENT_CARD_SURFACE,
// which needs a hairline because a coverless card has nothing else to mark
// its edge; these are always filled with text.
export const RAIL_PANEL = 'rounded-none bg-card p-4'
