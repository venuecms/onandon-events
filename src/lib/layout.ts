// Layout that a page and the skeleton standing in for it have to agree on,
// or the page jumps when the streamed body replaces the placeholder. Shared
// constants rather than two copies of the same class string, because the
// copies drift silently: nothing about editing the real grid tells you a
// skeleton was shaped to the old one (src/components/skeletons.test.tsx
// asserts the skeletons carry these).

// The one responsive event grid, used by EventSections and by every skeleton
// that stands in for a page of cards.
export const EVENT_GRID =
  'grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'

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
