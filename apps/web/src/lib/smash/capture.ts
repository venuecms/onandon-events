// Turning the live page into pixels. modern-screenshot serialises the DOM
// into an SVG foreignObject and rasterises that, which is the only way a
// browser will hand a page back as an image — and it is why fonts and remote
// images have to be inlined first, which the library does for us.
//
// Imported dynamically from the one place that calls this, so the ~56kB never
// reaches anyone who doesn't turn smash mode on.

// Marks the overlay, so the screenshot doesn't contain the canvas it is about
// to be drawn into.
export const SMASH_MARKER = 'data-smash'

// A screenshot plus the coordinate space it was taken in: CSS pixels of the
// viewport at capture time. `canvas` is `width * scale` by `height * scale`
// device pixels, and everything else in smash mode works in the CSS pair.
export interface Shot {
  canvas: HTMLCanvasElement
  width: number
  height: number
  scale: number
}

// Retina is worth paying for; a 3x phone screen is not — it triples the
// memory of every fragment blit for a difference nobody can see mid-explosion.
export function captureScale(devicePixelRatio: number): number {
  if (!(devicePixelRatio > 0)) return 1
  return Math.min(Math.max(devicePixelRatio, 1), 2)
}

// What goes into the screenshot. The overlay itself must not, or smash mode
// photographs its own canvas; scripts are weight with nothing to show.
export function captureFilter(node: Node): boolean {
  if (node.nodeType !== 1) return true
  const el = node as Element
  if (el.hasAttribute(SMASH_MARKER)) return false
  const tag = el.tagName.toLowerCase()
  return tag !== 'script' && tag !== 'noscript'
}

// Whether a CSS colour would actually paint over what is behind it.
export function isOpaqueColor(value: string): boolean {
  const color = value.trim().toLowerCase()
  if (!color || color === 'transparent' || color === 'none') return false
  const call = /^(?:rgba?|hsla?)\(([^)]*)\)$/.exec(color)
  // Named colours and hex notation have no alpha to find. Nor do the
  // three-argument function forms — reading the last channel of
  // `rgb(0, 0, 0)` as an alpha would call opaque black see-through.
  if (!call) return true
  const args = call[1].split(/[\s,/]+/).filter(Boolean)
  if (args.length < 4) return true
  const raw = args[3]
  const alpha = Number.parseFloat(raw) / (raw.endsWith('%') ? 100 : 1)
  // A value this doesn't understand is assumed to paint; the fallback below
  // is only worth taking when the page clearly painted nothing.
  return alpha !== 0
}

// The colour behind the page. Needed explicitly: the holes smashed in the
// screenshot are erased pixels, so anything the page left transparent would
// otherwise read as damage that nothing flew out of.
export function pageBackground(root: Element, body: Element): string {
  const painted = getComputedStyle(body).backgroundColor
  if (isOpaqueColor(painted)) return painted
  // The theme token the body's own class resolves from — the fallback for a
  // body that happens not to paint one.
  const token = getComputedStyle(root).getPropertyValue('--background').trim()
  return token || '#111111'
}

// Where a pointer event landed, in the screenshot's coordinate space. Through
// the rendered rect rather than clientX directly, because the canvas is
// stretched to the viewport and a window resized since the capture leaves the
// two sizes different.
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
    // The viewport, not the document: a feed can be twenty screens tall, and
    // only what the viewer is looking at is being smashed. The clone is
    // scrolled back under that box by hand, since a detached copy of <html>
    // has no scroll position of its own.
    width,
    height,
    scale,
    style: {
      transform: `translate(${-window.scrollX}px, ${-window.scrollY}px)`,
      transformOrigin: 'top left',
    },
    backgroundColor: pageBackground(document.documentElement, document.body),
    filter: captureFilter,
    // A slow remote image should cost a beat, not the whole gag.
    timeout: 6000,
    fetch: { requestInit: { cache: 'force-cache' } },
  })
  return { canvas, width, height, scale }
}
