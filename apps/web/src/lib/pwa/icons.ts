/**
 * The icons an installed copy of the app is represented by: committed PNGs
 * under public/, opaque to their edges, since iOS ignores an SVG
 * `apple-touch-icon`.
 */

/** The app surface the icon is a tile of; `--background` in styles.css. */
export const ICON_BACKGROUND = '#fafafa'

export interface AppIcon {
  /** Path under `public/`, which is also the URL it is served at. */
  src: string
  /** Square edge in pixels. */
  size: number
  /**
   * `any` is drawn as given — iOS and desktop round the corners themselves
   * and crop nothing. `maskable` is drawn to be cropped.
   */
  purpose: 'any' | 'maskable'
}

/**
 * 192 and 512 are not a choice: Chrome requires both before it will offer to
 * install the app, and reports nothing when one is missing — the install
 * item simply never appears in the menu.
 */
export const APP_ICONS: ReadonlyArray<AppIcon> = [
  { src: '/icon-192.png', size: 192, purpose: 'any' },
  { src: '/icon-512.png', size: 512, purpose: 'any' },
  { src: '/icon-maskable-512.png', size: 512, purpose: 'maskable' },
]

function requireIcon(purpose: AppIcon['purpose'], size: number): AppIcon {
  const icon = APP_ICONS.find(
    (candidate) => candidate.purpose === purpose && candidate.size === size,
  )
  if (!icon) {
    throw new Error(`APP_ICONS has no ${purpose} icon at ${size}px`)
  }
  return icon
}

/**
 * What iOS puts on the home screen.
 *
 * 192 rather than the 180 iOS draws at: it is the one icon Safari reads, a
 * downscale of 192 to 180 is invisible, and a fourth file whose only
 * difference is its size is a fourth file to keep in step with the artwork.
 *
 * Looked up rather than indexed. iOS crops nothing, so it must be an `any`
 * icon, not one drawn to survive a crop that never happens.
 * Reordering this list is not a reason for that to happen.
 */
export const APPLE_TOUCH_ICON: AppIcon = requireIcon('any', 192)
