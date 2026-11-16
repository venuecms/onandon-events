// Layout a page and the skeleton standing in for it have to agree on, or the
// page jumps when the streamed body replaces the placeholder. Shared constants,
// because two copies of a class string drift silently.

// The one responsive event grid. Three across at the widest, not four
// (VEN-1018): inside the root's 1400px container four tracks put a portrait
// card at 323px and three put it at 437px. src/lib/layout.test.ts holds the
// number.
export const EVENT_GRID = 'grid gap-5 sm:grid-cols-2 lg:grid-cols-3'

// A ratio rather than a height, so every card in a row is the same size
// whatever it holds and a skeleton has a shape to stand in for at all.
// Unprefixed, which is a deliberate trade: below `sm` the grid is one column,
// but a card sized by its content is two different sizes depending on its photo
// on the viewport most of the traffic uses, which is what VEN-1010 is about.
export const EVENT_CARD_BOX = 'aspect-[3/4]'

// The card's surface, as opposed to its box: shared with the skeleton so a
// resolving feed cannot snap from one shape to another. The hairline is the one
// place this departs from the frames, which draw no edge: every card there has
// a photo bleeding into its corner, ours may not, and `bg-muted` on the paper
// is 1.19:1.
export const EVENT_CARD_SURFACE =
  'overflow-hidden rounded-none border border-border bg-muted'

// A layer printed over a card's cover, and how it leaves on reveal. The three
// states are hover (Tailwind gates it behind `hover: hover`), touch press, and
// keyboard — `has-focus-visible`, never `focus-within`, which also matches a
// tapped control and latches the reveal on exactly the devices the media query
// rules out. Shared by the photo card's printed layers and the generative
// cover's art, so the two cannot drift onto different inputs or speeds.
export const COVER_PRINT =
  'absolute inset-0 -z-10 transition-opacity duration-75 group-hover:opacity-0 group-active:opacity-0 group-has-focus-visible:opacity-0'

// Sized against the viewport rather than a fixed height: the heading and filter
// bar above it leave a plain 70vh map hanging off the bottom of the fold.
export const MAP_FRAME =
  'relative h-[clamp(22rem,calc(100vh-24rem),44rem)] overflow-hidden rounded-lg ring-1 ring-border'

// The venue page's two tracks: the event feed, then the News rail. Also the
// first stage of LANDING_COLUMNS below, so the rail track and the gap rhythm
// are one decision. Below lg the rail stacks *under* the feed instead of
// collapsing — unlike Activity it has no tab of its own.
export const VENUE_COLUMNS =
  'flex flex-col gap-10 lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-6'

// The ladder is 1 → 2 → 3, and the two breakpoints are not the same decision:
// the Activity column collapses below lg because the bottom nav reaches it, and
// the rail waits for xl because at lg it would be about 276px holding a grid.
// The rail is the frames' 360px where the page has room and 320px at xl, the
// least that fits a 48px avatar, a name and a Follow button inside the insets.
export const LANDING_COLUMNS = `${VENUE_COLUMNS} xl:grid-cols-[minmax(0,1fr)_300px_320px] 2xl:grid-cols-[minmax(0,1fr)_300px_360px]`

// One value so the three columns' headings sit on one line — which also takes
// each column having nothing above its title. `text-lg` is the design's 24px.
export const COLUMN_TITLE = 'font-display text-lg font-bold'

// One value for the same reason the title is: the columns stand side by side,
// so a gap that is 16px in one and 12px in the next puts their panels' top
// edges on two different lines. src/lib/layout.test.ts holds every COLUMN_TITLE
// to it.
export const COLUMN_TITLE_GAP = 'gap-4'

// What the feed track wears in place of the title row the columns beside it
// have. The feed's own headings are the day sections inside it, so a feed with
// no cards has nothing above its panel at all. 40px is that title row exactly:
// COLUMN_TITLE's 24px line box plus COLUMN_TITLE_GAP's 16px, with the
// arithmetic in src/lib/layout.test.ts. `lg:`, the width both grids start at —
// below it the columns stack.
export const TITLELESS_COLUMN_OFFSET = 'lg:mt-10'

// The dashed box alone, without the offset: for an empty state that is not at
// the track's top edge, where the title row's 40px would be dead space.
export const EMPTY_PANEL =
  'rounded-lg border border-dashed p-12 text-center text-muted-foreground'

// The dashed box a feed track paints instead of its events, under the offset
// above. Here rather than written out at each branch, because what the offset
// is for is only legible once — and a sixth empty case copied from the fifth is
// exactly how one of them would come to sit 40px off the others again.
export const FEED_EMPTY_PANEL = `${TITLELESS_COLUMN_OFFSET} ${EMPTY_PANEL}`

// The two side columns' own visibility, a third place each breakpoint is
// written. Here rather than in the components because the For You skeleton
// reserves both tracks, and a stand-in painted at a hidden width lands under
// the feed.
export const ACTIVITY_COLUMN_ASIDE = 'hidden lg:block'
export const DISCOVERY_RAIL_ASIDE = 'hidden xl:flex xl:flex-col xl:gap-8'

// The viewport half of the rail's `hidden xl:flex`, as a media query, so the
// component that fetches for it can tell whether it is on screen — CSS hides
// the column but React still mounts it. layout.test.ts holds the two together.
export const DISCOVERY_RAIL_MEDIA = '(min-width: 80rem)'

// The event grid *inside* the landing feed: two across, because this grid lives
// in one track of the three-column page, where three cards would be 227px —
// narrower than the four-across layout VEN-1018 rejected at 323px.
export const LANDING_FEED_GRID = 'grid gap-5 sm:grid-cols-2'

// The event grid inside the venue feed track. EVENT_GRID's three-across assumes
// the full row; beside the rail the third column waits for xl, where the track
// runs ~870–990px and three cards sit at 276–316px.
export const VENUE_FEED_GRID = 'grid gap-5 sm:grid-cols-2 xl:grid-cols-3'

// All Events' two tracks: the event grid over two thirds of the row, the tag
// cloud in the third. `lg`, which is TITLELESS_COLUMN_OFFSET's breakpoint, so
// whatever the feed track draws starts level with the cloud's title — the
// grid's own day heading, or the offset where a shape has none.
export const SEARCH_COLUMNS =
  'lg:grid lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] lg:items-start lg:gap-6'

// Below lg the cloud is hidden rather than stacked under the feed, where an
// infinite scroll is between the viewer and it.
export const SEARCH_TAGS_ASIDE = 'hidden lg:block'

// The viewport half of that `hidden lg:block`, as a media query, so the column
// that fetches its own tags can tell whether it is on screen — CSS hides it but
// React still mounts it. layout.test.ts holds the two together.
export const SEARCH_TAGS_MEDIA = '(min-width: 64rem)'

// The event grid inside those two thirds. Three across waits for xl, where the
// track runs 805–885px and a card is 255–281px; at lg the same row would put a
// card under 200px.
export const SEARCH_FEED_GRID = 'grid gap-5 sm:grid-cols-2 xl:grid-cols-3'

// The event page's two-column body, shared with EventDetailSkeleton: a cover
// that jumps tracks when the content arrives is the regression the skeleton
// prevents. Two rows as well as two columns, because the cap on the description
// is the first row's height: the cover is the only thing in flow there.
// Implicit rows, so a body that fills only the first grows no empty second
// track. Each cell places itself with `lg:col-start-*` rather than `order`,
// which keeps the DOM in the stacked mobile reading order.
export const EVENT_DETAIL_COLUMNS =
  'grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,5fr)] lg:gap-x-10 lg:gap-y-6'

// `self-stretch` against the grid's own `items-start`, so the cell fills the
// first row however tall the cover made it, and `relative` so the prose can be
// laid out against exactly that box without contributing its own height.
export const EVENT_DETAIL_PROSE_CELL =
  'lg:relative lg:col-start-1 lg:row-start-1 lg:self-stretch'

/**
 * Where each block of the body sits on EVENT_DETAIL_COLUMNS, from lg up: a
 * wrapper per column and a cell per block inside it.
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
 * Capped, both columns open out — `contents`, so their blocks become grid items
 * of their own — and the four land on two rows, which *is* the cap: the cover is
 * the only block in flow on the first and the prose cell stretches to it. It has
 * to be the whole body, since with the cap off the prose grows that first row and
 * anything pinned to the second would be stranded below a blank column. The
 * wrapper is always rendered, so Read more does not unmount the hero.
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

// A fixed gutter track so every day's date starts on the same left edge. It
// collapses below sm, where a gutter this wide is most of the title's width.
// 9rem and not the frames' ~7, because the Saved page keeps events from any
// year: a label can read "Sat 14.6.25", which wraps onto two lines at 7rem.
export const AGENDA_COLUMNS =
  'flex flex-col gap-2 sm:grid sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-x-6'

// One value for the step between days *and* the step between the rows inside a
// day: the agenda is read on surfaces that hold one event per day and on
// surfaces that hold six, and two steps make those look like different lists.
export const AGENDA_GAP = 'gap-6'

// The Follow Suggestions panel: the shadcn Card flattened to the frames'
// square, borderless grey one. Its own py-6, gap-6 and px-6 are the frame's
// 24px insets, so only the chrome is set.
export const RAIL_PANEL = 'rounded-none border-0 shadow-none'

// Shared with the skeleton row standing in for it, so a resolving column
// doesn't snap from one box to another. The grain layer the real card lays over
// this is positioned against it, so the `relative isolate` stays on the card.
export const ACTIVITY_CARD_SURFACE =
  'flex flex-col gap-4 rounded-[2px] bg-foreground/5 p-4'
