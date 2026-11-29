// Import dynamically: the screenshot library should load only in smash mode.

export const SMASH_MARKER = 'data-smash'

// `canvas` is in device pixels (`width * scale`); everything else is CSS pixels.
export interface Shot {
  canvas: HTMLCanvasElement
  width: number
  height: number
  scale: number
}

export function captureScale(devicePixelRatio: number): number {
  if (!(devicePixelRatio > 0)) return 1
  return Math.min(Math.max(devicePixelRatio, 1), 2)
}

export function captureFilter(node: Node): boolean {
  if (node.nodeType !== 1) return true
  const el = node as Element
  if (el.hasAttribute(SMASH_MARKER)) return false
  const tag = el.tagName.toLowerCase()
  return tag !== 'script' && tag !== 'noscript'
}

export function isOpaqueColor(value: string): boolean {
  const color = value.trim().toLowerCase()
  if (!color || color === 'transparent' || color === 'none') return false
  const call = /^(?:rgba?|hsla?)\(([^)]*)\)$/.exec(color)
  // No alpha channel to read: a three-argument `rgb(0, 0, 0)` is opaque black.
  if (!call) return true
  const args = call[1].split(/[\s,/]+/).filter(Boolean)
  if (args.length < 4) return true
  const raw = args[3]
  const alpha = Number.parseFloat(raw) / (raw.endsWith('%') ? 100 : 1)
  return alpha !== 0
}

// Explicit because the smashed holes are erased pixels, so a transparent page
// would look like damage.
export function pageBackground(root: Element, body: Element): string {
  const painted = getComputedStyle(body).backgroundColor
  if (isOpaqueColor(painted)) return painted
  const token = getComputedStyle(root).getPropertyValue('--background').trim()
  return token || '#111111'
}

// Through the rendered rect: the canvas is stretched to the viewport, which may
// have been resized since capture.
export function pointInShot(
  rect: { left: number; top: number; width: number; height: number },
  shot: { width: number; height: number },
  clientX: number,
  clientY: number,
): { x: number; y: number } {
  if (!(rect.width > 0) || !(rect.height > 0)) return { x: 0, y: 0 }
  return {
    x: ((clientX - rect.left) / rect.width) * shot.width,
    y: ((clientY - rect.top) / rect.height) * shot.height,
  }
}

export async function captureViewport(): Promise<Shot> {
  const { domToCanvas } = await import('modern-screenshot')
  const width = window.innerWidth
  const height = window.innerHeight
  const scale = captureScale(window.devicePixelRatio)
  const canvas = await domToCanvas(document.documentElement, {
    // Viewport only; a detached <html> clone has no scroll, so it is offset by hand.
    width,
    height,
    scale,
    style: {
      transform: `translate(${-window.scrollX}px, ${-window.scrollY}px)`,
      transformOrigin: 'top left',
    },
    backgroundColor: pageBackground(document.documentElement, document.body),
    filter: captureFilter,
    timeout: 6000,
    fetch: { requestInit: { cache: 'force-cache' } },
  })
  return { canvas, width, height, scale }
}
