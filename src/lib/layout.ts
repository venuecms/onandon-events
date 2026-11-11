// Layout that a page and the skeleton standing in for it have to agree on, or the
// page jumps when the streamed body replaces the placeholder. Shared constants
// rather than two copies of the same class string, because the copies drift
// silently (src/components/skeletons.test.tsx asserts the skeletons carry these).

// The one responsive event grid, used by EventSections and by every skeleton that
// stands in for a page of cards.
//
// Three across at the widest, not four (VEN-1018): the tracks are equal width
// inside the root's 1400px container, so four put a portrait card at 323px and
// three put it at 437px. The trade that buys the bigger photo and the longer title
// is scroll — a screenful holds about six events where it held eight.
// src/lib/layout.test.ts holds the number.
export const EVENT_GRID = 'grid gap-5 sm:grid-cols-2 lg:grid-cols-3'

// An event card's box, and the skeleton card's. A ratio rather than a height so
// every card in a row is the same size whatever it holds, and so a skeleton has a
// shape to stand in for at all — a card sized by its content has no height to hold
// open, which is how the placeholder came to claim 3/4 of the column while an
// imageless card rendered 230px (VEN-1010).
//
// Unprefixed, which is a deliberate trade: below `sm` the grid is one column, so an
// `sm:`-prefixed ratio would cost nothing in row alignment — but a card would still
// be two different sizes depending on its photo, on the viewport most of the
// traffic uses, which is the thing VEN-1010 is about. The cost at 390px is an
// imageless card going 230px → 477px. If that reads badly, the answer is a shorter
// ratio on small screens rather than a floor on one of the two kinds of card.
export const EVENT_CARD_BOX = 'aspect-[3/4]'

// The card's surface, as opposed to its box: square, filled with the shade a cover
// is washed against, and shared with the skeleton so a resolving feed cannot snap
// from one shape to another — the pair had already drifted once, when VEN-1030
// squared the card and left the placeholder rounded and outlined.
//
// The hairline is the one place this departs from the frames, which draw no edge at
// all: every card there has a photo bleeding into its corner, where ours does not
// always have one, and `bg-muted` on the paper is 1.19:1.
export const EVENT_CARD_SURFACE =
  'overflow-hidden rounded-none border border-border bg-muted'

// Sized against the viewport rather than a fixed height: the heading and filter
// bar above it are tall enough that a plain 70vh map hangs off the bottom of the
// fold, taking the pin card with it.
export const MAP_FRAME =
  'relative h-[clamp(22rem,calc(100vh-24rem),44rem)] overflow-hidden rounded-lg ring-1 ring-border'

// The venue page's two tracks (VEN-1075): the event feed, then the News rail
// holding the venue account's own Bluesky posts. Also the first stage of
// LANDING_COLUMNS below, which extends it with the xl discovery-rail steps, so the
// rail track and the gap rhythm are one decision rather than two literals. Below
// lg the rail stacks *under* the feed instead of collapsing — unlike Activity it
// has no tab of its own, so a hidden rail would be unreachable on a phone.
export const VENUE_COLUMNS =
  'flex flex-col gap-10 lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-6'

// For You per App View v0: the personal feed, the Activity Feed column, and from
// xl the discovery rail (VEN-1032).
//
// The ladder is 1 → 2 → 3, and the two breakpoints are not the same decision. The
// Activity column collapses below lg because small screens reach it through the
// bottom nav's Activity tab. The rail waits for xl because of arithmetic: the
// root's container is 1352px inside its padding, so three tracks leave the feed
// 644px at 2xl and 564px at a 1280 viewport — bringing the rail in at lg would
// leave it about 276px, one card's worth of width holding a grid.
//
// The rail is the frames' 360px where the page has room and 320px at xl, the least
// that fits a 48px avatar, a name and a Follow button inside the panel's insets.
export const LANDING_COLUMNS = `${VENUE_COLUMNS} xl:grid-cols-[minmax(0,1fr)_300px_320px] 2xl:grid-cols-[minmax(0,1fr)_300px_360px]`

// The heading every landing column opens with. One value so the three sit on one
// line — which also takes each column having nothing above its title, so what is
// about the page as a whole goes above the grid. `text-lg` is the design's 24px
// step (see styles.css).
export const COLUMN_TITLE = 'font-display text-lg font-bold'

// The space under that heading, before the panel it names. One value for the same
// reason the title is one value: the columns stand side by side, so a gap that is
// 16px in one of them and 12px in the next puts their panels' top edges on two
// different lines — which is how the rail sat 4px above the Activity column until
// VEN-1099. src/lib/layout.test.ts holds every COLUMN_TITLE to it.
export const COLUMN_TITLE_GAP = 'gap-4'

// What the feed track wears in place of the title row the columns beside it always
// have. The feed's own headings are the day sections inside it ("Today",
// "Tomorrow"), so a feed with no cards has nothing above its panel at all, and the
// "Nothing here yet." box rode a title's worth higher than the two beside it
// (VEN-1099).
//
// 40px is that title row exactly: COLUMN_TITLE's 24px line box (`--text-lg` at
// `--text-lg--line-height: 1`) plus COLUMN_TITLE_GAP's 16px. The arithmetic is in
// src/lib/layout.test.ts, so moving either half moves this with it rather than
// leaving a number nobody can source. `lg:`, the width VENUE_COLUMNS and
// LANDING_COLUMNS both become grids at: below it the columns stack and there is
// nothing to line up with, so the offset would be dead space over the panel.
export const TITLELESS_COLUMN_OFFSET = 'lg:mt-10'

// The dashed box alone, without the offset: for an empty state that is not at
// the track's top edge — the Earlier section's degraded panel sits below the
// feed (VEN-1103), where the title row's 40px would be dead space inside the
// column instead of an alignment.
export const EMPTY_PANEL =
  'rounded-lg border border-dashed p-12 text-center text-muted-foreground'

// The dashed box a feed track paints instead of its events, under the offset above:
// the landing page's five empty states and the venue page's "no events from this
// venue", which sits in the same first track beside the News rail's title and rode
// the same 40px high. Here rather than written out at each branch, because what the
// offset is for is only legible once — and a sixth empty case copied from the fifth
// is exactly how one of them would come to sit 40px off the others again.
export const FEED_EMPTY_PANEL = `${TITLELESS_COLUMN_OFFSET} ${EMPTY_PANEL}`

// The two side columns' own visibility, which is a third place each breakpoint is
// written: LANDING_COLUMNS grows the track, a media query below gates the fetch,
// and these hide the aside. Here rather than in the components because the For You
// skeleton reserves both tracks (VEN-1076), and a stand-in painted at a width its
// column is hidden at lands under the feed as a full-width block.
export const ACTIVITY_COLUMN_ASIDE = 'hidden lg:block'
export const DISCOVERY_RAIL_ASIDE = 'hidden xl:flex xl:flex-col xl:gap-8'

// The viewport half of the rail's `hidden xl:flex`, as a media query, so the
// component that fetches for it can tell whether it is on screen — CSS hides the
// column but React still mounts it. src/lib/layout.test.ts holds this against
// LANDING_COLUMNS' own prefix and against Tailwind's `xl`, because a class edit
// that moved the rail would leave the gate disagreeing with what is painted.
export const DISCOVERY_RAIL_MEDIA = '(min-width: 80rem)'

// The event grid *inside* the landing feed, which is two across and not three. Not
// a second opinion about how wide a row should be — EVENT_GRID is still the answer
// for every full-width feed (VEN-1018) — but a different question: this grid lives
// in one track of the three-column landing page, so three cards in it would be
// 227px wide, narrower than the four-across layout VEN-1018 rejected at 323px.
// Here rather than in the component so the skeleton standing in for the feed cannot
// drift from it.
export const LANDING_FEED_GRID = 'grid gap-5 sm:grid-cols-2'

// The event grid inside the venue feed track. EVENT_GRID's three-across assumes
// the full row; beside the rail the third column waits for xl — at a 1024 viewport
// the track is ~612px, which would be three cards at ~190px. From xl it runs
// ~870–990px, so three sit at 276–316px, the Location Page frame's proportions.
export const VENUE_FEED_GRID = 'grid gap-5 sm:grid-cols-2 xl:grid-cols-3'

// The event page's two-column body (VEN-1037): description and lineup in the
// narrow track, the cover and the facts under it in the wide one. Shared with
// EventDetailSkeleton, since a cover that jumps tracks when the content arrives is
// exactly the regression the skeleton exists to prevent.
//
// Two rows as well as two columns (VEN-1046), because the cap on the description is
// the first row's height: the cover is the only thing in flow there, so it alone
// sizes that row and the prose cell stretches to it. The rows are implicit rather
// than a `grid-rows` template, so a body that fills only the first one grows no
// empty second track with a gap above it.
//
// Each cell places itself with `lg:col-start-*`/`lg:row-start-*` rather than
// `order`, which keeps the DOM in the stacked mobile reading order and still swaps
// sides from lg up.
export const EVENT_DETAIL_COLUMNS =
  'grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,5fr)] lg:gap-x-10 lg:gap-y-6'

// The description's cell in the grid above — the other half of the cap (VEN-1046).
// `self-stretch` against the grid's own `items-start`, so the cell fills the first
// row however tall the cover made it, and `relative` so the prose inside can be
// laid out against exactly that box without contributing its own height to it.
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
 * Uncapped it is the plain two-column body: each column one cell, stacking its own
 * blocks. Capped, both columns open out — `contents`, so their blocks become grid
 * items in their own right — and the four land on two rows: the cover and the
 * description on the first, the facts and the lineup on the second. That split *is*
 * the cap, since the cover is the only block in flow on the first row and the prose
 * cell stretches to whatever it came to.
 *
 * It has to be the whole body that changes shape, not the prose alone: with the cap
 * off the description runs its full height and grows that first row, and anything
 * still pinned to the second would be pushed down the page, stranded below a column
 * that is blank from the image's bottom edge down.
 *
 * `contents` on a wrapper that is always rendered, rather than two structures chosen
 * between, so pressing Read more re-shapes the body without unmounting the hero and
 * re-fetching it.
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

// One day of the agenda list: a fixed gutter track so every day's date starts on
// the same left edge, which is the whole look. It collapses below sm, where a
// gutter this wide out of a 390px screen is most of the title's width.
//
// 9rem and not the ~7 the frames need, because our gutter says more than theirs:
// the Saved page keeps events from any year, so a label can read "Sat 14.6.25",
// which wraps onto two lines at 7rem while every other row is one.
export const AGENDA_COLUMNS =
  'flex flex-col gap-2 sm:grid sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-x-6'

// The Follow Suggestions panel: the shadcn Card flattened to the frames' square,
// borderless grey panel. The Card's own py-6, gap-6 and px-6 are the frame's 24px
// insets and gaps, so only its chrome is overridden here.
export const RAIL_PANEL = 'rounded-none border-0 shadow-none'

// One activity card's panel, shared with the skeleton row standing in for it
// (VEN-1076) so a resolving column doesn't snap from one box to another. The grain
// layer the real card lays over this is positioned against it, so the `relative
// isolate` that carries it stays on the card rather than being part of the shape
// being reserved.
export const ACTIVITY_CARD_SURFACE =
  'flex flex-col gap-4 rounded-[2px] bg-foreground/5 p-4'
