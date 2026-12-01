// Opaque PNGs under public/, since iOS ignores an SVG `apple-touch-icon`.

/** `--background` in styles.css. */
export const ICON_BACKGROUND = '#fafafa'

export interface AppIcon {
  src: string
  size: number
  /** `any` is drawn as given; `maskable` is drawn to be cropped. */
  purpose: 'any' | 'maskable'
}

/** Chrome requires both 192 and 512 to offer install, and says nothing when one is missing. */
export const APP_ICONS: ReadonlyArray<AppIcon> = [
  { src: '/icon-192.png', size: 192, purpose: 'any' },
  { src: '/icon-512.png', size: 512, purpose: 'any' },
  { src: '/icon-512-maskable.png', size: 512, purpose: 'maskable' },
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

/** Looked up, not indexed: iOS crops nothing, so it must be an `any` icon. */
export const APPLE_TOUCH_ICON: AppIcon = requireIcon('any', 192)
