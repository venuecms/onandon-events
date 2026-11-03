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

// For You per App View v0: the personal feed beside the Activity Feed
// column. The column collapses below lg — small screens reach the same feed
// through the bottom nav's Activity tab.
export const LANDING_COLUMNS =
  'flex flex-col gap-10 lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-10'
