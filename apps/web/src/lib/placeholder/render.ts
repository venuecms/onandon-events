import { placeholderPaths } from './pattern'

// 3:4, matching EVENT_CARD_BOX. The PNG is used as a CSS mask, so only its
// alpha channel matters — the ink colour is the masked layer's business,
// which is how one drawing serves both the black-and-white rest state and
// the theme-ink reveal, in light and dark mode, without being regenerated.
export const PLACEHOLDER_SIZE = { width: 480, height: 640 } as const

/** Browser-only: rasterises one pattern to a data URL for mask-image. */
export function renderPlaceholder(seed: number): string {
  const canvas = document.createElement('canvas')
  canvas.width = PLACEHOLDER_SIZE.width
  canvas.height = PLACEHOLDER_SIZE.height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('placeholder: 2d canvas unavailable')
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = '#000'
  for (const path of placeholderPaths({ seed, ...PLACEHOLDER_SIZE })) {
    if (path.points.length < 2) continue
    ctx.lineWidth = path.width
    ctx.beginPath()
    ctx.moveTo(path.points[0][0], path.points[0][1])
    for (let i = 1; i < path.points.length; i++) {
      ctx.lineTo(path.points[i][0], path.points[i][1])
    }
    ctx.stroke()
  }
  return canvas.toDataURL('image/png')
}
