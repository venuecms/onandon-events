// The display's own edges, and what the page owes them (VEN-1079).
//
// On an iPhone the bottom tab bar sat about a finger's width above the bottom
// of the screen with a band of paper under it, while the same build on
// Android sat on the edge. The bar's classes were right: it is `fixed
// bottom-0`. The viewport was wrong. Absent `viewport-fit=cover`, Safari lays
// a page out in a viewport that stops above the home-indicator strip and
// paints that strip with the page's propagated background — so `bottom: 0` is
// the top of the band, and because the band is the same `--background` as the
// page, it reads as the bar floating. A phone with no inset to leave out has
// nothing to do differently, which is why one stylesheet produced two
// results.
//
// Covering the display moves the problem rather than ending it: the page now
// owns the strip, so anything on an edge is under the indicator (or, in
// landscape, under the notch) until it insets itself. That is the rest of
// this module, plus the `padding-inline` on `body` in styles.css for the
// content that is not pinned to anything. src/lib/safe-area.test.ts holds the
// three together — a bar padded out of an inset the document never asked for
// is padding against 0, and a document that covers the display with nothing
// padded puts the tab labels under the home indicator.
//
// All of it in `env()` rather than in measured pixels. The indicator is 34px
// on the phones that have one now and that is not a number worth hard-coding:
// env() is correct on the next device and, more to the point, 0 on every
// device without an inset, where a fixed padding would be the gap this issue
// is about.

/**
 * The `viewport` meta's content, including the `viewport-fit=cover` the
 * paragraphs above are about. The scaling half is not optional alongside it:
 * `viewport-fit` only says where the viewport's edges are, and a meta without
 * `width=device-width` hands a phone the 980px desktop viewport.
 */
export const VIEWPORT_CONTENT =
  'width=device-width, initial-scale=1, viewport-fit=cover'

/**
 * Padding that lifts an element pinned to the bottom of the display clear of
 * the home indicator.
 */
export const SAFE_AREA_BOTTOM = 'pb-[env(safe-area-inset-bottom)]'

/**
 * The same for the sides, which is the landscape case: a notch is on an edge
 * rather than at the top there, and `inset-x-0` on a covered viewport reaches
 * under it. Separate from the bottom because a full-width fixed element needs
 * both and `body` needs only these.
 */
export const SAFE_AREA_INLINE =
  'pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]'

/**
 * What the last block on the page reserves so the bottom tab bar does not
 * cover it. Shared rather than written into the footer, because it is not one
 * component's padding: it is the bar's height stated from the outside, and
 * the bar is `fixed`, so nothing about it occupies space the footer could
 * have flowed below.
 *
 * 6rem is the reserve it has always been — one row of the bar measures about
 * 48px (pt-2, a size-5 icon, gap-1, the 10px label, pb-1) and the rest is
 * air. The inset is what is new: the bar is now taller by it, so the
 * clearance has to be too, or the footer's last line reads through the bar's
 * backdrop blur on exactly the phones this issue was reported from.
 *
 * `lg:pb-8` because the bar is `lg:hidden`: above lg there is nothing to
 * clear and the footer keeps its ordinary padding.
 */
export const BOTTOM_NAV_CLEARANCE =
  'pb-[calc(6rem_+_env(safe-area-inset-bottom))] lg:pb-8'
