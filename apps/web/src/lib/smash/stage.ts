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

// The canvas side of smash mode, kept out of the component so the React part
// is lifecycle and markup only.
//
// Up to four layers, drawn in this order:
//
//   page     the screenshot with the holes erased from it
//   retired  debris too old to still be tracked (see retireOldest), painted
//            once and never erased again. Built on the first retirement, so
//            most sessions never pay for it at all
//   debris   the shards that have come to rest, painted once as they land
//            rather than redrawn every frame — there are eventually thousands
//            of them and not one of them is moving
//   flying   whatever is still in the air, drawn per frame
//
// Drawing the page layer and then the debris on top is what makes a click
// look like it took those exact pixels off the page and threw them. And a
// shard on the debris layer is still a Fragment this stage is holding, so a
// later click can lift it back off that layer and throw it again — the glass
// is as breakable as the page was (VEN-1073).
//
// Retired debris gets a layer of its own rather than being baked into the
// page, because punchHole erases the page layer: a hole punched near old
// debris would have taken that debris with it.

// Debris in the air at once, bounding the per-frame draw. Clicking faster
// than a burst settles reaches this; no single spot does, since a burst comes
// to rest inside the radius of the click that threw it and so only so much
// glass is ever in reach of one. The overflow is landed where it is rather
// than dropped — see land().
export const MAX_FLYING = 2400
// Shards still tracked. Past this the oldest are painted into the retired
// layer instead: they stay on screen — nothing that was smashed is allowed
// to vanish — they just stop being breakable again.
const MAX_SETTLED = 9000
// How many to retire at a time once over the line, so crossing it doesn't
// repeat the work on every landing afterwards.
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

    const page = layer(shot)
    page.ctx.drawImage(shot.canvas, 0, 0)

    this.shot = shot
    this.page = page
    this.debris = layer(shot)
    this.ctx = ctx
    this.mask = new DamageMask(shot.width, shot.height)
    this.render()
  }

  // One click: whatever debris is lying within reach comes apart, whatever is
  // left of the page under it is cut away, and all of it is thrown.
  //
  // Returns whether the click found anything at all — false for a click off
  // the screenshot, or into a hole with no glass left lying in it. Nothing in
  // the app reads it: the component throws the answer away, since a click
  // that hit nothing should look like nothing happening. It is the stage's
  // only account of what a click decided, though, and the tests below it have
  // no other way to tell a no-op apart from a hit that happened to leave the
  // layers looking the same (see stage.dom.test.ts).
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

    // Shards caught mid-flight come first, and are the only thing here that
    // is ever left unbroken. Everything below is sitting over the pixels it
    // was cut from and so can be put straight back down if the air is full
    // (see land()); a piece of something still in the air cannot — it would
    // hang there, motionless, for the session. So when there is no room for
    // its pieces, a shard in flight is left flying whole instead.
    const air = shardsInRange(this.flying, x, y, SMASH_RADIUS)
    this.flying = air.missed
    const thrown: Array<Fragment> = []
    let spared = 0
    for (let i = 0; i < air.hit.length; i++) {
      const pieces = splitShard(air.hit[i], split)
      // Every shard after this one may yet be left whole and stay in the
      // air, so the room they would take is counted as already taken.
      // Without that, a later spare eats the room these pieces were given
      // and the cap below reaches back into them.
      const later = air.hit.length - i - 1
      const needed = this.flying.length + thrown.length + pieces.length + later
      if (needed <= MAX_FLYING) {
        thrown.push(...pieces)
      } else {
        this.flying.push(air.hit[i])
        spared++
      }
    }

    // The glass already lying there, taken off the debris layer first: that
    // layer has to be repainted without it before anything is drawn again.
    const lying = shardsInRange(this.settled, x, y, SMASH_RADIUS)
    if (lying.hit.length > 0) {
      this.settled = lying.missed
      this.unbake(lying.hit, x, y)
    }
    const airPieces = thrown.length
    for (const shard of lying.hit) thrown.push(...splitShard(shard, split))

    // Only so much may be in the air at once. The settled pieces over that
    // are put back down where they are: each is sitting exactly where its
    // parent was lying, so it reads as glass that cracked without moving
    // rather than as anything disappearing. Never the mid-flight pieces at
    // the head of the list — those were held inside the cap as they were
    // made.
    const settling = Math.max(airPieces, MAX_FLYING - this.flying.length)
    if (thrown.length > settling) this.land(thrown.splice(settling))

    // Then the page under it, wherever it is still whole. Ground that has
    // already come off is skipped: those pixels are debris now, and cutting
    // them again would throw a second copy of scenery that has gone.
    const cut = shatter({
      impactX: x,
      impactY: y,
      radius: SMASH_RADIUS,
      grid: SMASH_GRID,
      width: shot.width,
      height: shot.height,
      intact: (px, py) => mask.isWhole(px, py),
    })
    // And only if there is room to throw all of it. A hole punched with the
    // air full would be covered by its own shards the moment it was made —
    // nothing to see, and the mask would call that page broken for the rest
    // of the session for nothing. Left whole instead, like a shard caught in
    // flight: the next click, once the air has cleared, breaks it properly.
    const room = MAX_FLYING - this.flying.length - thrown.length
    if (cut.length > 0 && cut.length <= room) {
      // The ring is the only thing recorded, and it is enough: the cut is a
      // disc of the smash radius and the ring is guaranteed to clear that by
      // a good margin (see HOLE_MIN), so every tile centre this cut is asked
      // about next time falls well inside it. Marking the tiles as well only
      // added a second, coarser answer to the same question — and one that
      // rounded outward far enough to claim an uncut neighbour at the edge
      // of the screenshot, where tiles are half their usual size.
      this.punchHole(x, y, mask)
      thrown.push(...cut)
    } else if (cut.length > 0) {
      spared++
    }

    // Nothing there to break — off the screenshot, or a hole with no glass
    // left in it.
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

  // The loop runs only while there is debris in the air. With none, the
  // canvas is a still image and there is nothing for a frame to change.
  private start(): void {
    if (this.frame || this.closed) return
    this.lastFrameAt = 0
    this.frame = requestAnimationFrame((now) => this.tick(now))
  }

  private tick(now: number): void {
    this.frame = 0
    const shot = this.shot
    if (this.closed || !shot) return
    // The first frame has no previous one to measure against; MAX_STEP is
    // what advance() would have clamped any other guess to anyway.
    const dt = this.lastFrameAt ? (now - this.lastFrameAt) / 1000 : MAX_STEP
    this.lastFrameAt = now
    const { moving, settled } = advance(this.flying, dt, {
      ...SMASH_WORLD,
      width: shot.width,
      height: shot.height,
    })
    this.flying = moving
    // Painted once, as it lands, instead of being drawn again on every frame
    // for the rest of the session.
    this.land(settled)
    this.render()
    if (this.flying.length > 0) {
      this.frame = requestAnimationFrame((next) => this.tick(next))
    }
  }

  // Taking shards back off the debris layer. Their pixels were painted into
  // it as they landed, so the only way to remove them is to clear the area
  // they covered and paint back the ones that are staying.
  private unbake(removed: Array<Fragment>, cx: number, cy: number): void {
    const { debris, shot } = this
    if (!debris || !shot) return
    // The blast radius bounds every removed shard's centre; its own reach is
    // how much further than that its pixels went.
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
      // An AABB test against each shard's own reach — cheap enough to run
      // over every shard tracked, and only the few that overlap are redrawn.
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

  // Erases the hole, and records the same ring as broken: what comes off the
  // page is the ring and not the tiles, so the ring is what the mask has to
  // know about.
  private punchHole(x: number, y: number, mask: DamageMask): void {
    const { page, shot } = this
    if (!page || !shot) return
    const ring = crackPolygon(x, y, SMASH_RADIUS)
    const ctx = page.ctx
    ctx.save()
    ctx.setTransform(shot.scale, 0, 0, shot.scale, 0, 0)
    // Erasing rather than painting over: the hole has to show the void behind
    // the canvas, not a coloured patch.
    ctx.globalCompositeOperation = 'destination-out'
    ctx.beginPath()
    ctx.moveTo(ring[0][0], ring[0][1])
    for (const [px, py] of ring.slice(1)) ctx.lineTo(px, py)
    ctx.closePath()
    ctx.fill()
    ctx.restore()
    mask.breakRing(ring)
  }

  // Putting shards down where they are: onto the debris layer, and onto the
  // list of glass the stage is tracking, so a later click can still break
  // them.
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

  // What the stage tracks is bounded, but nothing that was smashed may
  // disappear. The oldest shards are painted into the retired layer, which is
  // never cleared and never erased: they stay exactly where they came to rest
  // and only stop being breakable. The copies they leave on the debris layer
  // are harmless — a later unbake may clear them, and the retired layer still
  // shows them.
  private retireOldest(): void {
    const shot = this.shot
    if (!shot || this.settled.length <= MAX_SETTLED) return
    const old = this.settled.splice(
      0,
      Math.max(RETIRE_BATCH, this.settled.length - MAX_SETTLED),
    )
    // Built on the first retirement rather than on open(). It is another
    // screenful of pixels — a fifth of everything this stage holds — and most
    // sessions never settle the thousands of shards it takes to need one.
    // Its absence is also what tells render() there is nothing to composite.
    this.retired ??= layer(shot)
    this.paintAll(this.retired.ctx, old)
  }

  private render(): void {
    const { ctx, shot, page, retired, debris } = this
    if (!ctx || !shot || !page || !debris) return
    const { width, height, scale } = shot
    // Draw in capture CSS pixels; the transform handles the device ratio once
    // so nothing below has to multiply by it.
    ctx.setTransform(scale, 0, 0, scale, 0, 0)
    ctx.clearRect(0, 0, width, height)
    ctx.drawImage(page.canvas, 0, 0, width, height)
    // Only exists once a session has settled thousands of shards; blitting a
    // blank screenful every frame to find that out is not free.
    if (retired) ctx.drawImage(retired.canvas, 0, 0, width, height)
    ctx.drawImage(debris.canvas, 0, 0, width, height)
    for (const shard of this.flying) this.paint(ctx, shard)
  }

  // Expects the context to already be in capture CSS pixels; see render.
  private paint(ctx: CanvasRenderingContext2D, shard: Fragment): void {
    const shot = this.shot
    if (!shot) return
    const { scale } = shot
    ctx.save()
    ctx.translate(shard.x, shard.y)
    ctx.rotate(shard.rot)
    // Source rect in the screenshot's own device pixels, destination in CSS
    // pixels around the shard's centre.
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
