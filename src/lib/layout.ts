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

// The venue page's two tracks (VEN-1075): the event feed, then the News
// rail holding the venue account's own Bluesky posts. Also the first stage
// of LANDING_COLUMNS below, which extends it with the xl discovery-rail
// steps — one string builds the other, so the 340px rail track and the
// gap-10/lg:gap-6 rhythm are one decision, not two literals that drift.
// Below lg the rail stacks *under* the feed instead of collapsing — unlike
// Activity it has no tab of its own, so a hidden rail would be unreachable
// on a phone.
export const VENUE_COLUMNS =
  'flex flex-col gap-10 lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-6'

// For You per App View v0: the personal feed, the Activity Feed column, and
// — from xl — the discovery rail holding Follow Suggestions and the
// Genres, Artforms & Topics chips (VEN-1032; the Riso-Style frames are
// three columns and the token swap only reached two).
//
// The ladder is 1 → 2 → 3, and the two breakpoints are not the same
// decision. The Activity column collapses below lg because small screens
// reach it through the bottom nav's Activity tab instead; the rail waits
// for xl because of arithmetic. The root's 1400px container is 1352px inside its
// padding, so three tracks leave the feed 644px at 2xl — two cards at 312px — and
// 564px at a 1280 viewport, or two at 272px. Bringing the rail in at lg would leave
// the feed about 276px at 1024, which is one card's worth of width holding a grid.
//
// The rail is the frames' 360px where the page has room for it, and 320px at xl,
// which is the least that fits a 48px avatar, a name and a Follow button inside
// the panel's 24px insets. The Activity track stays at 300px to pay for it.
export const LANDING_COLUMNS = `${VENUE_COLUMNS} xl:grid-cols-[minmax(0,1fr)_300px_320px] 2xl:grid-cols-[minmax(0,1fr)_300px_360px]`

// The heading every landing column opens with: "Today", "Activity Feed", "Follow
// Suggestions". One value so the three sit on one line. That also takes each
// column having nothing above its title, so what is about the page as a whole
// goes above the grid. `text-lg` is the design's 24px step (see styles.css).
export const COLUMN_TITLE = 'font-display text-lg font-bold'

// The two side columns' own visibility, which is a third place each
// breakpoint is written: LANDING_COLUMNS grows the track, a media query below
// gates the fetch for it, and these hide the aside. Here rather than in the
// components because the For You skeleton reserves both tracks (VEN-1076),
// and a stand-in painted at a width its column is hidden at lands under the
// feed as a full-width block — on a phone, where neither column exists at
// all. src/lib/layout.test.ts and src/lib/activity/column.test.ts hold each
// of these against the media query beside it.
export const ACTIVITY_COLUMN_ASIDE = 'hidden lg:block'
export const DISCOVERY_RAIL_ASIDE = 'hidden xl:flex xl:flex-col xl:gap-8'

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

// The event grid inside the venue feed track. EVENT_GRID's three-across
// assumes the full row; beside the 340px rail the third column waits for xl
// — at a 1024 viewport the track is ~612px inside the root container's
// padding, which would be three cards at ~190px, narrower than the
// four-across VEN-1018 rejected at 323px. From xl the track runs
// ~870–990px, so three cards sit at 276–316px — the App View v0 Location
// Page's proportions, three across beside the News rail.
export const VENUE_FEED_GRID = 'grid gap-5 sm:grid-cols-2 xl:grid-cols-3'

// The event page's two-column body (VEN-1037): description and lineup in
// the narrow track, the cover and the facts under it in the wide one — the
// frame's proportions. Shared with EventDetailSkeleton for the same reason
// LANDING_COLUMNS is shared with its skeletons: the copies drift silently,
// and a cover that jumps tracks when the content arrives is exactly the
// regression the skeleton exists to prevent.
//
// Two rows as well as two columns (VEN-1046), because the cap on the
// description is the first row's height: the cover is the only thing in
// flow there, so it alone sizes that row, and the prose cell stretches to
// it — see EVENT_DETAIL_PROSE_CELL. The rows are implicit rather than a
// `grid-rows` template, so a body that fills only the first one (the
// skeleton) grows no empty second track with a gap above it.
//
// Each cell places itself with `lg:col-start-*`/`lg:row-start-*` rather
// than `order`, which is what lets the DOM stay in the stacked mobile
// reading order — cover, facts, description, lineup — and still swap sides
// from lg up.
export const EVENT_DETAIL_COLUMNS =
  'grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,5fr)] lg:gap-x-10 lg:gap-y-6'

// The description's cell in the grid above — the other half of the cap
// (VEN-1046). `self-stretch` against the grid's own `items-start`, so the
// cell fills the first row however tall the cover made it, and `relative`
// so the prose inside can be laid out against exactly that box without
// contributing its own height to it (EventDescription). Below lg the grid
// is a single column and both drop away with the clip.
export const EVENT_DETAIL_PROSE_CELL =
  'lg:relative lg:col-start-1 lg:row-start-1 lg:self-stretch'

/**
 * Where each block of the body sits on EVENT_DETAIL_COLUMNS, from lg up:
 * a wrapper per column and a cell per block inside it.
 */
export type EventDetailCells = {
  /** The wide column: the cover with the facts under it. */
  media: string
  cover: string
  facts: string
  /** The narrow column: the description with the lineup under it. */
  narrow: string
  prose: string
  aside: string
}

/**
 * The body grid has two shapes, and this is which one (VEN-1046).
 *
 * Uncapped it is the plain two-column body this page has always had: each
 * column one cell, stacking its own blocks, every block directly under the
 * one above it.
 *
 * Capped, both columns open out — `contents`, so their blocks become grid
 * items in their own right — and the four land on two rows: the cover and
 * the description on the first, the facts and the lineup on the second.
 * That split *is* the cap. The cover is the only block in flow on the first
 * row, so it alone sizes it, and the prose cell stretches to whatever it
 * came to (EVENT_DETAIL_PROSE_CELL).
 *
 * It has to be the whole body that changes shape, not the prose alone. With
 * the cap off the description runs its full height and grows that first
 * row; anything still pinned to the second — the facts, the lineup — would
 * be pushed down the page to clear it, stranded below a column that is
 * blank from the image's bottom edge down. Folding the columns back up
 * keeps every block under its own predecessor at any length of prose.
 *
 * `contents` on a wrapper that is always rendered, rather than two
 * structures chosen between, so that pressing Read more re-shapes the body
 * without unmounting the hero and re-fetching it.
 */
export function eventDetailCells(capped: boolean): EventDetailCells {
  if (!capped) {
    return {
      media: 'flex flex-col gap-6 lg:col-start-2 lg:row-start-1',
      cover: '',
      facts: '',
      narrow: 'flex flex-col gap-6 lg:col-start-1 lg:row-start-1',
      prose: '',
      aside: '',
    }
  }
  return {
    media: 'contents',
    cover: 'lg:col-start-2 lg:row-start-1',
    facts: 'lg:col-start-2 lg:row-start-2',
    narrow: 'contents',
    prose: EVENT_DETAIL_PROSE_CELL,
    aside: 'lg:col-start-1 lg:row-start-2',
  }
}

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

// The Follow Suggestions panel: the shadcn Card, flattened to the frames' square,
// borderless grey panel. The Card's own py-6, gap-6 and its content's px-6 are the
// frame's 24px insets and gaps, so only its chrome is overridden here.
export const RAIL_PANEL = 'rounded-none border-0 shadow-none'

// One activity card's panel, shared with the skeleton row standing in for it
// (VEN-1076) so a resolving column doesn't snap from one box to another —
// the drift VEN-1010 had to fix between the event card and *its* stand-in.
// The grain layer the real card lays over this is positioned against it, so
// the `relative isolate` that carries it stays on the card: it is what the
// layer needs, not part of the shape being reserved.
export const ACTIVITY_CARD_SURFACE =
  'flex flex-col gap-4 rounded-[2px] bg-foreground/5 p-4'
