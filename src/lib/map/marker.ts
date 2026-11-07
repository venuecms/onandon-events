// What a pin looks like on /map. Classes only — no element: the markers are
// DOM nodes maplibre owns, not React elements. (The event page's locator
// map, which shared these until VEN-1044 removed it, was the reason they
// are split from any one element in the first place.)
//
// On /map these live on an inner button, never on the marker element itself:
// maplibre owns that element's `transform` to position it, so a Tailwind
// transform utility there would be overwritten on the next frame.
export const MARKER_BASE =
  'flex size-6 items-center justify-center rounded-full border border-background/70 text-[11px] font-semibold leading-none shadow-md shadow-black/40 transition-colors'

export const MARKER_IDLE = 'bg-primary text-primary-foreground'

export const MARKER_SELECTED =
  'bg-foreground text-background ring-2 ring-foreground/50'

// What a marker you can click adds, and why it is not part of MARKER_BASE or
// MARKER_IDLE: the hover fill *is* MARKER_SELECTED's fill, so a marker that
// cannot be selected would preview a state it can never enter, every time a
// pointer crossed it. /map's markers are all real buttons today, but the
// split keeps a future decorative pin from inheriting the lie.
//
// /map is visually unchanged by the split: its idle marker's class *set* is
// identical to the one string this replaced, and its selected marker gains
// only `hover:bg-foreground`, which paints the `bg-foreground` that
// MARKER_SELECTED has already set.
export const MARKER_INTERACTIVE = 'cursor-pointer hover:bg-foreground'
