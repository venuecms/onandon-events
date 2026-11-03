// What a pin looks like, for both maps in the app: /map's markers and the
// event page's locator (VEN-1012). One definition, because they are the same
// mark on the same basemap at the same dimming, and two spellings of it would
// drift the moment either one is touched.
//
// Classes only — no element. /map's markers are DOM nodes maplibre owns and
// the locator's is a React element, and the one thing they share is the way
// they look.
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
// cannot be selected — the locator's single decorative pin — would preview a
// state it can never enter, every time a pointer crossed it. /map's markers
// are real buttons and want both halves; the locator's is an aria-hidden span
// inside a link that supplies its own cursor.
//
// /map is visually unchanged by the split: its idle marker's class *set* is
// identical to the one string this replaced, and its selected marker gains
// only `hover:bg-foreground`, which paints the `bg-foreground` that
// MARKER_SELECTED has already set.
export const MARKER_INTERACTIVE = 'cursor-pointer hover:bg-foreground'
