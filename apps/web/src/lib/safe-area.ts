// Insets for `viewport-fit=cover`: once the page covers the display, anything
// on an edge sits under the notch or home indicator until it insets itself.

/**
 * `width=device-width` is required alongside `viewport-fit`, or a phone gets
 * the 980px desktop viewport.
 */
export const VIEWPORT_CONTENT =
  'width=device-width, initial-scale=1, viewport-fit=cover'

export const SAFE_AREA_BOTTOM = 'pb-[env(safe-area-inset-bottom)]'

/**
 * Landscape: the notch is on a side, and `inset-x-0` on a covered viewport
 * reaches under it.
 */
export const SAFE_AREA_INLINE =
  'pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]'

/**
 * Reserve for the fixed bottom tab bar (`lg:hidden`), including the
 * home-indicator inset it grows by.
 */
export const BOTTOM_NAV_CLEARANCE =
  'pb-[calc(6rem_+_env(safe-area-inset-bottom))] lg:pb-8'
