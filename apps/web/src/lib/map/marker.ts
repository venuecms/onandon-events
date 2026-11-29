// Classes only: the markers are DOM nodes maplibre owns. Put them on an inner
// button, never the marker element, whose `transform` maplibre overwrites.
export const MARKER_BASE =
  'flex size-6 items-center justify-center rounded-full border border-background/70 text-[11px] font-semibold leading-none shadow-md shadow-black/40 transition-colors'

export const MARKER_IDLE = 'bg-primary text-primary-foreground'

export const MARKER_SELECTED =
  'bg-foreground text-background ring-2 ring-foreground/50'

// Separate because the hover fill is MARKER_SELECTED's: a pin that can't be
// selected must not preview that state.
export const MARKER_INTERACTIVE = 'cursor-pointer hover:bg-foreground'
