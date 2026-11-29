import { captureViewport, pointInShot } from './capture'
import { DamageMask } from './damage'
import {
  SMASH_GRID,
  SMASH_RADIUS,
  crackPolygon,
  shardReach,
  shardsInRange,
  shatter,
  splitShard,
} from './fragments'
import { MAX_STEP, SMASH_WORLD, advance } from './physics'
import type { Shot } from './capture'
import type { Fragment } from './fragments'

// Layers, bottom to top: page (screenshot minus holes), retired (untracked
// debris, painted once), debris (settled shards, painted on landing), flying.
// Retired debris is its own layer because punchHole erases the page layer.

// Bounds the per-frame draw; overflow is landed in place, not dropped.
export const MAX_FLYING = 2400
// Past this the oldest shards are painted into the retired layer: still
// visible, no longer breakable.
const MAX_SETTLED = 9000
const RETIRE_BATCH = 1024

interface Layer {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
}

export class SmashStage {
  private shot: Shot | null = null
  private page: Layer | null = null
  private retired: Layer | null = null
  private debris: Layer | null = null
  private ctx: CanvasRenderingContext2D | null = null
  private mask: DamageMask | null = null
  private flying: Array<Fragment> = []
  private settled: Array<Fragment> = []
  private frame = 0
  private lastFrameAt = 0
  private closed = false

  constructor(private readonly canvas: HTMLCanvasElement) {}

  async open(): Promise<void> {
    const shot = await captureViewport()
    if (this.closed) return

    const ctx = this.canvas.getContext('2d')
    if (!ctx) throw new Error('smash mode needs a 2d canvas')
    this.canvas.width = shot.canvas.width
    this.canvas.height = shot.canvas.height

    const page = layer(shot)
    page.ctx.drawImage(shot.canvas, 0, 0)

    this.shot = shot
    this.page = page
    this.debris = layer(shot)
    this.ctx = ctx
    this.mask = new DamageMask(shot.width, shot.height)
    this.render()
  }

  // Returns whether the click found anything; only the tests read it.
  smash(clientX: number, clientY: number): boolean {
    const { shot, mask } = this
    if (this.closed || !shot || !mask) return false

    const { x, y } = pointInShot(
      this.canvas.getBoundingClientRect(),
      shot,
      clientX,
      clientY,
    )
    const split = { impactX: x, impactY: y, radius: SMASH_RADIUS }

    // Mid-flight shards are left whole when there's no room for their pieces:
    // unlike settled pieces they can't be put back down in place.
    const air = shardsInRange(this.flying, x, y, SMASH_RADIUS)
    this.flying = air.missed
    const thrown: Array<Fragment> = []
    let spared = 0
    for (let i = 0; i < air.hit.length; i++) {
      const pieces = splitShard(air.hit[i], split)
      // Reserve room for later shards that may stay airborne, or a later spare
      // eats the room these pieces were given.
      const later = air.hit.length - i - 1
      const needed = this.flying.length + thrown.length + pieces.length + later
      if (needed <= MAX_FLYING) {
        thrown.push(...pieces)
      } else {
        this.flying.push(air.hit[i])
        spared++
      }
    }

    // Taken off the debris layer before anything is drawn again.
    const lying = shardsInRange(this.settled, x, y, SMASH_RADIUS)
    if (lying.hit.length > 0) {
      this.settled = lying.missed
      this.unbake(lying.hit, x, y)
    }
    const airPieces = thrown.length
    for (const shard of lying.hit) thrown.push(...splitShard(shard, split))

    // Settled pieces over the cap are put back down in place; never the
    // mid-flight pieces at the head, which were made within the cap.
    const settling = Math.max(airPieces, MAX_FLYING - this.flying.length)
    if (thrown.length > settling) this.land(thrown.splice(settling))

    const cut = shatter({
      impactX: x,
      impactY: y,
      radius: SMASH_RADIUS,
      grid: SMASH_GRID,
      width: shot.width,
      height: shot.height,
      intact: (px, py) => mask.isWhole(px, py),
    })
    // Only when there's room to throw it all; otherwise the page is left whole
    // for the next click rather than marked broken under its own shards.
    const room = MAX_FLYING - this.flying.length - thrown.length
    if (cut.length > 0 && cut.length <= room) {
      // Only the ring is recorded: it clears the cut by a margin (HOLE_MIN), and
      // marking tiles would round outward into uncut neighbours at the edge.
      this.punchHole(x, y, mask)
      thrown.push(...cut)
    } else if (cut.length > 0) {
      spared++
    }

    if (thrown.length === 0 && spared === 0) return false

    this.flying.push(...thrown)
    this.start()
    return true
  }

  close(): void {
    this.closed = true
    if (this.frame) cancelAnimationFrame(this.frame)
    this.frame = 0
    this.flying = []
    this.settled = []
    this.shot = null
    this.page = null
    this.retired = null
    this.debris = null
    this.ctx = null
    this.mask = null
  }

  private start(): void {
    if (this.frame || this.closed) return
    this.lastFrameAt = 0
    this.frame = requestAnimationFrame((now) => this.tick(now))
  }

  private tick(now: number): void {
    this.frame = 0
    const shot = this.shot
    if (this.closed || !shot) return
    const dt = this.lastFrameAt ? (now - this.lastFrameAt) / 1000 : MAX_STEP
    this.lastFrameAt = now
    const { moving, settled } = advance(this.flying, dt, {
      ...SMASH_WORLD,
      width: shot.width,
      height: shot.height,
    })
    this.flying = moving
    this.land(settled)
    this.render()
    if (this.flying.length > 0) {
      this.frame = requestAnimationFrame((next) => this.tick(next))
    }
  }

  // Pixels baked into a layer can only be removed by clearing the area and
  // repainting the shards that stay.
  private unbake(removed: Array<Fragment>, cx: number, cy: number): void {
    const { debris, shot } = this
    if (!debris || !shot) return
    let reach = 0
    for (const shard of removed) reach = Math.max(reach, shardReach(shard))
    const span = SMASH_RADIUS + reach
    const left = cx - span
    const top = cy - span
    const size = span * 2

    const ctx = debris.ctx
    ctx.save()
    ctx.setTransform(shot.scale, 0, 0, shot.scale, 0, 0)
    ctx.clearRect(left, top, size, size)
    for (const shard of this.settled) {
      const edge = shardReach(shard)
      if (
        shard.x + edge < left ||
        shard.x - edge > left + size ||
        shard.y + edge < top ||
        shard.y - edge > top + size
      ) {
        continue
      }
      this.paint(ctx, shard)
    }
    ctx.restore()
  }

  private punchHole(x: number, y: number, mask: DamageMask): void {
    const { page, shot } = this
    if (!page || !shot) return
    const ring = crackPolygon(x, y, SMASH_RADIUS)
    const ctx = page.ctx
    ctx.save()
    ctx.setTransform(shot.scale, 0, 0, shot.scale, 0, 0)
    // Erase, so the hole shows what's behind the canvas.
    ctx.globalCompositeOperation = 'destination-out'
    ctx.beginPath()
    ctx.moveTo(ring[0][0], ring[0][1])
    for (const [px, py] of ring.slice(1)) ctx.lineTo(px, py)
    ctx.closePath()
    ctx.fill()
    ctx.restore()
    mask.breakRing(ring)
  }

  private land(shards: Array<Fragment>): void {
    if (shards.length === 0 || !this.debris) return
    for (const shard of shards) {
      shard.vx = 0
      shard.vy = 0
      shard.spin = 0
    }
    this.paintAll(this.debris.ctx, shards)
    this.settled.push(...shards)
    this.retireOldest()
  }

  // Retired shards are never erased; copies left on the debris layer are
  // harmless.
  private retireOldest(): void {
    const shot = this.shot
    if (!shot || this.settled.length <= MAX_SETTLED) return
    const old = this.settled.splice(
      0,
      Math.max(RETIRE_BATCH, this.settled.length - MAX_SETTLED),
    )
    // Lazy: most sessions never need it, and render() relies on its absence.
    this.retired ??= layer(shot)
    this.paintAll(this.retired.ctx, old)
  }

  private render(): void {
    const { ctx, shot, page, retired, debris } = this
    if (!ctx || !shot || !page || !debris) return
    const { width, height, scale } = shot
    ctx.setTransform(scale, 0, 0, scale, 0, 0)
    ctx.clearRect(0, 0, width, height)
    ctx.drawImage(page.canvas, 0, 0, width, height)
    if (retired) ctx.drawImage(retired.canvas, 0, 0, width, height)
    ctx.drawImage(debris.canvas, 0, 0, width, height)
    for (const shard of this.flying) this.paint(ctx, shard)
  }

  private paint(ctx: CanvasRenderingContext2D, shard: Fragment): void {
    const shot = this.shot
    if (!shot) return
    const { scale } = shot
    ctx.save()
    ctx.translate(shard.x, shard.y)
    ctx.rotate(shard.rot)
    ctx.drawImage(
      shot.canvas,
      shard.sx * scale,
      shard.sy * scale,
      shard.sw * scale,
      shard.sh * scale,
      -shard.sw / 2,
      -shard.sh / 2,
      shard.sw,
      shard.sh,
    )
    ctx.restore()
  }

  private paintAll(
    ctx: CanvasRenderingContext2D,
    shards: Array<Fragment>,
  ): void {
    const shot = this.shot
    if (!shot) return
    ctx.save()
    ctx.setTransform(shot.scale, 0, 0, shot.scale, 0, 0)
    for (const shard of shards) this.paint(ctx, shard)
    ctx.restore()
  }
}

function layer(shot: Shot): Layer {
  const canvas = document.createElement('canvas')
  canvas.width = shot.canvas.width
  canvas.height = shot.canvas.height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('smash mode needs a 2d canvas')
  return { canvas, ctx }
}
