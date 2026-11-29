// Shared with the skeletons, so a page doesn't jump when its streamed body
// replaces the placeholder.

// Three across at most: four tracks shrink a portrait card to 323px.
export const EVENT_GRID = 'grid gap-5 sm:grid-cols-2 lg:grid-cols-3'

// A ratio, so every card in a row is the same size whatever photo it holds.
export const EVENT_CARD_BOX = 'aspect-[3/4]'

// The hairline is deliberate: our cards may lack a corner-bleeding photo, and
// `bg-muted` on the paper is 1.19:1.
export const EVENT_CARD_SURFACE =
  'overflow-hidden rounded-none border border-border bg-muted'

// `has-focus-visible`, never `focus-within`, which also matches a tapped
// control and latches the reveal on touch devices.
export const COVER_PRINT =
  'absolute inset-0 -z-10 transition-opacity duration-75 group-hover:opacity-0 group-active:opacity-0 group-has-focus-visible:opacity-0'

export const MAP_FRAME =
  'relative h-[clamp(22rem,calc(100vh-24rem),44rem)] overflow-hidden rounded-lg ring-1 ring-border'

// Below lg the rail stacks under the feed: unlike Activity it has no tab.
export const VENUE_COLUMNS =
  'flex flex-col gap-10 lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-6'

// Activity collapses below lg (the bottom nav reaches it); the rail waits for
// xl, where 320px fits an avatar, a name and a Follow button.
export const LANDING_COLUMNS = `${VENUE_COLUMNS} xl:grid-cols-[minmax(0,1fr)_300px_320px] 2xl:grid-cols-[minmax(0,1fr)_300px_360px]`

// One value, so the side-by-side columns' headings sit on one line.
export const COLUMN_TITLE = 'font-display text-lg font-bold'

export const COLUMN_TITLE_GAP = 'gap-4'

// Stands in for a column title row: COLUMN_TITLE's 24px line plus
// COLUMN_TITLE_GAP's 16px.
export const TITLELESS_COLUMN_OFFSET = 'lg:mt-10'

export const EMPTY_PANEL =
  'rounded-lg border border-dashed p-12 text-center text-muted-foreground'

export const FEED_EMPTY_PANEL = `${TITLELESS_COLUMN_OFFSET} ${EMPTY_PANEL}`

// Here rather than in the components because the For You skeleton reserves
// both tracks.
export const ACTIVITY_COLUMN_ASIDE = 'hidden lg:block'
export const DISCOVERY_RAIL_ASIDE = 'hidden xl:flex xl:flex-col xl:gap-8'

// Matches `hidden xl:flex`: CSS hides the column but React still mounts it.
export const DISCOVERY_RAIL_MEDIA = '(min-width: 80rem)'

// Two across: in one track of the three-column page, three cards would be 227px.
export const LANDING_FEED_GRID = 'grid gap-5 sm:grid-cols-2'

export const VENUE_FEED_GRID = 'grid gap-5 sm:grid-cols-2 xl:grid-cols-3'

export const SEARCH_COLUMNS =
  'lg:grid lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] lg:items-start lg:gap-6'

export const SEARCH_TAGS_ASIDE = 'hidden lg:block'

// Matches `hidden lg:block`: CSS hides the column but React still mounts it.
export const SEARCH_TAGS_MEDIA = '(min-width: 64rem)'

export const SEARCH_FEED_GRID = 'grid gap-5 sm:grid-cols-2 xl:grid-cols-3'

// Two rows because the cap on the description is the first row's height;
// cells place with `lg:col-start-*`, not `order`, to keep mobile reading order.
export const EVENT_DETAIL_COLUMNS =
  'grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,5fr)] lg:gap-x-10 lg:gap-y-6'

export const EVENT_DETAIL_PROSE_CELL =
  'lg:relative lg:col-start-1 lg:row-start-1 lg:self-stretch'

export type EventDetailCells = {
  media: string
  cover: string
  facts: string
  narrow: string
  prose: string
  aside: string
}

/**
 * Capped, both columns become `contents` and the cover alone sets the first
 * row's height. The wrapper always renders, so Read more doesn't remount the hero.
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

// 9rem, not 7: Saved spans years, and "Sat 14.6.25" wraps at 7rem.
export const AGENDA_COLUMNS =
  'flex flex-col gap-2 sm:grid sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-x-6'

export const AGENDA_GAP = 'gap-6'

export const RAIL_PANEL = 'rounded-none border-0 shadow-none'

// The real card's grain layer is positioned against it, so `relative isolate`
// stays on the card.
export const ACTIVITY_CARD_SURFACE =
  'flex flex-col gap-4 rounded-[2px] bg-foreground/5 p-4'
