import { captureViewport, pointInShot } from './capture'
import { SMASH_GRID, SMASH_RADIUS, crackPolygon, shatter } from './fragments'
import { MAX_STEP, SMASH_WORLD, advance } from './physics'
import type { Shot } from './capture'
import type { Fragment } from './fragments'
import type { PunkBand } from './audio'

// The canvas side of smash mode, kept out of the component so the React part
// is lifecycle and markup only.
//
// Two screenshots are held: the pristine one, which every fragment is cut
// from, and a working copy with the holes erased from it. Drawing the working
// copy and then the debris on top is what makes a click look like it took
// those exact pixels off the page and threw them.

// Erase slightly wider than the tiles that flew away, so no one-pixel ghost
// of them is left around the rim of the hole.
const HOLE_OVERSHOOT = 1.08
const HOLE_POINTS = 15
// Debris past this is dropped oldest-first. Reached only by someone clicking
// far faster than the fade clears, and the alternative is an unbounded draw
// loop on a page already running an animation.
const MAX_FRAGMENTS = 720

export class SmashStage {
  private shot: Shot | null = null
  private base: HTMLCanvasElement | null = null
  private baseCtx: CanvasRenderingContext2D | null = null
  private ctx: CanvasRenderingContext2D | null = null
  private fragments: Array<Fragment> = []
  private frame = 0
  private lastFrameAt = 0
  private closed = false

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly band: PunkBand,
  ) {}

  // Takes the screenshot and puts it on screen. Rejects if the page can't be
  // rasterised at all; the caller falls back to not entering the mode.
  async open(): Promise<void> {
    const shot = await captureViewport()
    // Closed while the capture was in flight.
    if (this.closed) return

    const ctx = this.canvas.getContext('2d')
    if (!ctx) throw new Error('smash mode needs a 2d canvas')
    this.canvas.width = shot.canvas.width
    this.canvas.height = shot.canvas.height

    const base = document.createElement('canvas')
    base.width = shot.canvas.width
    base.height = shot.canvas.height
    const baseCtx = base.getContext('2d')
    if (!baseCtx) throw new Error('smash mode needs a 2d canvas')
    baseCtx.drawImage(shot.canvas, 0, 0)

    this.shot = shot
    this.base = base
    this.baseCtx = baseCtx
    this.ctx = ctx
    this.render()
  }

  // One click: a hole erased from the working copy, and the tiles that used to
  // fill it thrown outward.
  smash(clientX: number, clientY: number): void {
    const { shot, baseCtx } = this
    if (this.closed || !shot || !baseCtx) return

    const { x, y } = pointInShot(
      this.canvas.getBoundingClientRect(),
      shot,
      clientX,
      clientY,
    )
    const pieces = shatter({
      impactX: x,
      impactY: y,
      radius: SMASH_RADIUS,
      grid: SMASH_GRID,
      width: shot.width,
      height: shot.height,
    })
    // Clicked off the screenshot — nothing there to break, so no sound either.
    if (pieces.length === 0) return

    this.band.crash()

    baseCtx.save()
    baseCtx.setTransform(shot.scale, 0, 0, shot.scale, 0, 0)
    // Erasing rather than painting over: the hole has to show the void behind
    // the canvas, not a coloured patch.
    baseCtx.globalCompositeOperation = 'destination-out'
    const ring = crackPolygon(x, y, SMASH_RADIUS * HOLE_OVERSHOOT, HOLE_POINTS)
    baseCtx.beginPath()
    baseCtx.moveTo(ring[0][0], ring[0][1])
    for (const [px, py] of ring.slice(1)) baseCtx.lineTo(px, py)
    baseCtx.closePath()
    baseCtx.fill()
    baseCtx.restore()

    this.fragments.push(...pieces)
    if (this.fragments.length > MAX_FRAGMENTS) {
      this.fragments = this.fragments.slice(-MAX_FRAGMENTS)
    }
    this.start()
  }

  close(): void {
    this.closed = true
    if (this.frame) cancelAnimationFrame(this.frame)
    this.frame = 0
    this.fragments = []
    this.shot = null
    this.base = null
    this.baseCtx = null
    this.ctx = null
  }

  // The loop runs only while there is debris in the air. With none, the
  // canvas is a still image and there is nothing for a frame to change.
  private start(): void {
    if (this.frame || this.closed) return
    this.lastFrameAt = 0
    this.frame = requestAnimationFrame((now) => this.tick(now))
  }

  private tick(now: number): void {
    this.frame = 0
    if (this.closed || !this.shot) return
    // The first frame has no previous one to measure against; MAX_STEP is
    // what advance() would have clamped any other guess to anyway.
    const dt = this.lastFrameAt ? (now - this.lastFrameAt) / 1000 : MAX_STEP
    this.lastFrameAt = now
    this.fragments = advance(this.fragments, dt, {
      ...SMASH_WORLD,
      height: this.shot.height,
    })
    this.render()
    // One more frame after the last fragment goes, so the final one is
    // actually erased from the canvas rather than left frozen on it.
    if (this.fragments.length > 0) {
      this.frame = requestAnimationFrame((next) => this.tick(next))
    }
  }

  private render(): void {
    const { ctx, shot, base } = this
    if (!ctx || !shot || !base) return
    const { width, height, scale } = shot
    // Draw in capture CSS pixels; the transform handles the device ratio once
    // so nothing below has to multiply by it.
    ctx.setTransform(scale, 0, 0, scale, 0, 0)
    ctx.clearRect(0, 0, width, height)
    ctx.drawImage(base, 0, 0, width, height)

    for (const f of this.fragments) {
      ctx.save()
      ctx.globalAlpha = Math.max(0, Math.min(1, f.life))
      ctx.translate(f.x, f.y)
      ctx.rotate(f.rot)
      // Source rect in the screenshot's own device pixels, destination in CSS
      // pixels around the fragment's centre.
      ctx.drawImage(
        shot.canvas,
        f.sx * scale,
        f.sy * scale,
        f.sw * scale,
        f.sh * scale,
        -f.sw / 2,
        -f.sh / 2,
        f.sw,
        f.sh,
      )
      ctx.restore()
    }
  }
}
