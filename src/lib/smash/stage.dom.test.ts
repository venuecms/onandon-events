// @vitest-environment jsdom
//
// What a click does to the stage's layers. jsdom has neither a 2d context nor
// layout, so both are stood in for: the contexts record the calls made on
// them — which is how a test counts the shards drawn in a frame and measures
// how big they were — and the screenshot is a fake of a known size.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MIN_SHARD,
  RESPLIT,
  SMASH_GRID,
  SMASH_RADIUS,
  shardReach,
  shatter,
} from './fragments'
import type { Shot } from './capture'
import type { PunkBand } from './audio'
import type { Fragment } from './fragments'

const SHOT_WIDTH = 1200
const SHOT_HEIGHT = 800
const SCALE = 2

interface Drawn {
  source: unknown
  // The numeric arguments after the source, so a nine-argument drawImage
  // reads [sx, sy, sw, sh, dx, dy, dw, dh].
  args: Array<number>
}

class FakeContext {
  drawn: Array<Drawn> = []
  cleared: Array<Array<number>> = []
  // One per hole punched: the ring is erased by filling a path.
  fills = 0
  globalCompositeOperation = 'source-over'

  drawImage(source: unknown, ...args: Array<number>) {
    this.drawn.push({ source, args })
  }
  clearRect(...rect: Array<number>) {
    this.cleared.push(rect)
  }
  save() {}
  restore() {}
  setTransform() {}
  translate() {}
  rotate() {}
  beginPath() {}
  moveTo() {}
  lineTo() {}
  closePath() {}
  fill() {
    this.fills++
  }

  // Every drawImage that took its pixels from the screenshot — one per shard.
  shards(): Array<Drawn> {
    return this.drawn.filter((d) => d.source === shot.canvas)
  }
  // The destination width of each, which is the shard's own size in CSS px.
  widths(): Array<number> {
    return this.shards().map((d) => d.args[6])
  }
  forget() {
    this.drawn = []
    this.cleared = []
  }
}

let shot: Shot
let contexts: Array<FakeContext> = []

vi.mock('./capture', () => ({
  captureViewport: () => Promise.resolve(shot),
  // The real one divides through the canvas's rendered rect, which jsdom
  // reports as all zeroes. For a canvas stretched to the viewport it is the
  // identity, which is what the coordinates below assume.
  pointInShot: (
    _rect: unknown,
    _shot: unknown,
    clientX: number,
    clientY: number,
  ) => ({ x: clientX, y: clientY }),
}))

const { SmashStage, MAX_FLYING } = await import('./stage')

class FakeBand {
  crashes = 0
  crash() {
    this.crashes++
  }
}

let pending: Array<FrameRequestCallback> = []
let clock = 0

function frame(ms = 1000 / 60) {
  const due = pending
  pending = []
  clock += ms
  for (const cb of due) cb(clock)
}

// Runs the loop out, the way a browser would, until the stage stops asking
// for frames — which it does only once every shard has come to rest.
function runUntilStill(limit = 1000): number {
  let frames = 0
  while (pending.length > 0 && frames < limit) {
    frame()
    frames++
  }
  if (frames >= limit) throw new Error('the debris never came to rest')
  return frames
}

beforeEach(() => {
  pending = []
  clock = 0
  contexts = []
  const canvas = document.createElement('canvas')
  canvas.width = SHOT_WIDTH * SCALE
  canvas.height = SHOT_HEIGHT * SCALE
  shot = { canvas, width: SHOT_WIDTH, height: SHOT_HEIGHT, scale: SCALE }

  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    pending.push(cb)
    return pending.length
  })
  vi.stubGlobal('cancelAnimationFrame', () => {})
  // One recording double per canvas the stage asks for a context from. The
  // cast is the only way to stand in for an interface this wide.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
    const ctx = new FakeContext()
    contexts.push(ctx)
    return ctx as unknown as CanvasRenderingContext2D
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

// What one click over whole page cuts: a disc of the grid, not all of it
// (see fragments.ts). Asked of the real thing rather than written down, so a
// change to the grid or the radius does not need copying in here.
const CUT = shatter({
  impactX: 600,
  impactY: 400,
  radius: SMASH_RADIUS,
  grid: SMASH_GRID,
  width: SHOT_WIDTH,
  height: SHOT_HEIGHT,
}).length

// open() asks for three contexts, in this order. The retired layer is built
// on the first retirement and so has no context until then — contexts[3].
const VISIBLE = 0
const PAGE = 1
const DEBRIS = 2
const RETIRED = 3

type Stage = InstanceType<typeof SmashStage>

// The glass the stage is still tracking, which is private to it: these tests
// need to know what was lying where before a click to say anything exact
// about what the click then threw.
function debrisOf(stage: Stage): Array<Fragment> {
  return (stage as unknown as { settled: Array<Fragment> }).settled
}

function flyingOf(stage: Stage): Array<Fragment> {
  return (stage as unknown as { flying: Array<Fragment> }).flying
}

// How many pieces the glass already within reach of a click will come apart
// into. Debris stays where it was broken now (VEN-1073), so a second click
// anywhere near the first throws floor pieces as well as whatever page is
// left — and the tests below that are about the page have to subtract them.
function floorPieces(stage: Stage, x: number, y: number): number {
  const whole = RESPLIT * RESPLIT
  return debrisOf(stage)
    .filter((s) => Math.hypot(s.x - x, s.y - y) <= SMASH_RADIUS)
    .reduce(
      (sum, s) =>
        sum + (Math.min(s.sw, s.sh) / RESPLIT >= MIN_SHARD ? whole : 1),
      0,
    )
}

async function open() {
  const band = new FakeBand()
  const stage = new SmashStage(
    document.createElement('canvas'),
    band as unknown as PunkBand,
  )
  await stage.open()
  return {
    stage,
    band,
    visible: contexts[VISIBLE],
    page: contexts[PAGE],
    debris: contexts[DEBRIS],
    // Undefined until something has been retired into it.
    retired: () => contexts[RETIRED] as FakeContext | undefined,
  }
}

describe('SmashStage', () => {
  it('puts the screenshot on screen before anything is broken', async () => {
    const { visible, page } = await open()
    // The pristine shot into the page layer, and that layer to the screen.
    expect(page.drawn[0].source).toBe(shot.canvas)
    expect(visible.drawn.length).toBeGreaterThan(0)
    expect(visible.shards()).toEqual([])
  })

  it('cuts a disc of shards off the page on the first click', async () => {
    const { stage, band, visible } = await open()
    visible.forget()
    stage.smash(600, 400)
    frame()
    expect(visible.shards()).toHaveLength(CUT)
    expect(band.crashes).toBe(1)
  })

  // The debris is grit, not tiles (VEN-1073).
  it('throws shards small enough to read as broken glass', async () => {
    const { stage, visible } = await open()
    visible.forget()
    stage.smash(600, 400)
    frame()
    for (const width of visible.widths()) {
      expect(width).toBeLessThan(30)
      expect(width).toBeGreaterThan(0)
    }
  })

  it('draws the debris over the page and the flying shards over both', async () => {
    const { stage, visible } = await open()
    visible.forget()
    stage.smash(600, 400)
    frame()
    const sources = visible.drawn.map((d) => d.source)
    // The layers first, then every shard in the air on top. Two layers and
    // not three: the retired one is skipped until something has been retired
    // into it, since blitting a screenful of nothing per frame is not free.
    expect(sources.slice(0, 2)).not.toContain(shot.canvas)
    expect(new Set(sources.slice(2))).toEqual(new Set([shot.canvas]))
  })

  // Retired debris is baked into a layer of its own precisely because the
  // page layer gets erased: a hole punched next to old debris would have
  // taken that debris with it, and debris is never allowed to disappear.
  it('punches its holes in the page layer and nowhere else', async () => {
    const { stage, page, debris } = await open()
    stage.smash(600, 400)
    runUntilStill()
    // save/restore are no-ops here, so the last mode set is still readable.
    expect(page.globalCompositeOperation).toBe('destination-out')
    expect(debris.globalCompositeOperation).toBe('source-over')
    // And on no other surface, whichever ones this session built.
    const erasing = contexts.filter(
      (ctx) => ctx.globalCompositeOperation === 'destination-out',
    )
    expect(erasing).toEqual([page])
  })

  // Another screenful of pixels, for something most sessions never settle
  // enough debris to need.
  it('does not build the retired layer until it has to', async () => {
    const { stage, retired } = await open()
    stage.smash(600, 400)
    runUntilStill()
    expect(retired()).toBeUndefined()
  })

  // The other half of the issue: the shards do not fade out, they land and
  // are painted into a layer that stays on screen for the session.
  it('lands every shard and paints it into the debris layer', async () => {
    const { stage, debris } = await open()
    stage.smash(600, 400)
    runUntilStill()
    expect(debris.shards()).toHaveLength(CUT)
  })

  // And it lands around the click. Debris used to arc and drop, so a smash
  // anywhere left its glass along the bottom edge of the window and the mess
  // could only ever be made in one band of it (VEN-1073).
  it('leaves a burst around the click, not at the bottom of the window', async () => {
    const { stage } = await open()
    stage.smash(600, 200)
    runUntilStill()
    const glass = debrisOf(stage)
    expect(glass).toHaveLength(CUT)
    for (const s of glass) {
      expect(
        Math.hypot(s.x - 600, s.y - 200),
        `glass at ${Math.round(s.x)},${Math.round(s.y)}`,
      ).toBeLessThan(SMASH_RADIUS * 1.3)
    }
  })

  // A spot worked over keeps its glass. It gets cut finer and shoved about
  // every time, but none of it walks off down the page — which is what makes
  // a mess all over a page possible rather than a mess in one strip of it.
  //
  // Thirty hits, not a hundred, and that bound is the honest one: a click
  // re-breaks within SMASH_RADIUS while its own burst reaches a fifth past
  // that, so glass does slowly wander out of the disc and the same pixel
  // clicked some eighty times does run dry (see PILE_SPRAY). What is pinned
  // here is that it takes that kind of patience, that none of the glass ever
  // goes anywhere but the spot it was broken in, and that none is ever lost.
  it('keeps the glass of a spot hammered over and over in that spot', async () => {
    const { stage, band } = await open()
    let held = 0
    for (let hit = 1; hit <= 30; hit++) {
      const crashes = band.crashes
      stage.smash(600, 200)
      runUntilStill()
      const glass = debrisOf(stage)
      // Never less than there was: nothing fades and nothing leaves.
      expect(glass.length, `after ${hit} hits`).toBeGreaterThanOrEqual(held)
      held = glass.length
      // And the click found something to break, every time.
      expect(band.crashes, `the ${hit}th hit was a no-op`).toBe(crashes + 1)
      for (const s of glass) {
        expect(
          Math.hypot(s.x - 600, s.y - 200),
          `glass at ${Math.round(s.x)},${Math.round(s.y)} after ${hit} hits`,
        ).toBeLessThan(SMASH_RADIUS * 1.25)
      }
    }
    // Finer than it started, so there is more of it.
    expect(held).toBeGreaterThan(CUT)
  })

  it('stops asking for frames once the debris has settled', async () => {
    const { stage } = await open()
    stage.smash(600, 400)
    const frames = runUntilStill()
    expect(frames).toBeGreaterThan(1)
    expect(pending).toEqual([])
  })

  // The page can only come off once. A second click where there is nothing
  // left would otherwise throw a duplicate of scenery already lying there,
  // and that duplicate no longer fades away.
  it('refuses to break the same piece of page twice', async () => {
    const { stage, page, visible } = await open()
    stage.smash(600, 400)
    runUntilStill()
    expect(page.fills).toBe(1)

    // The same spot again. Its glass is still within reach — that is the
    // point of the mode — so the click has plenty to break, and everything
    // it throws is that glass: not one shard is a second copy of the page.
    const lying = floorPieces(stage, 600, 400)
    expect(lying).toBeGreaterThan(0)
    visible.forget()
    stage.smash(600, 400)
    frame()
    expect(visible.shards()).toHaveLength(lying)
    expect(page.fills).toBe(1)
  })

  // The hole reaches further out than the tiles it replaces, so the ring is
  // what the damage mask records. A second click overlapping the rim used to
  // cut the band between the two and throw shards of pixels already erased —
  // invisible debris, and a hole punched where there was nothing left.
  it('does not re-cut the rim of a hole it has already erased', async () => {
    const { stage, visible } = await open()
    stage.smash(600, 400)
    runUntilStill()
    visible.forget()
    // Far enough out that the two discs of cut tiles barely touch, so almost
    // everything the second click could find is rim rather than whole page.
    const at = 600 + 2 * SMASH_RADIUS - 4
    const lying = floorPieces(stage, at, 400)
    stage.smash(at, 400)
    frame()
    // Only the page the click took, the first burst's glass set aside.
    const second = visible.shards().length - lying
    // Some, since most of that click is over page that was never touched —
    // but nowhere near as much as the overlap would add on its own.
    expect(second).toBeGreaterThan(0)
    expect(second).toBeLessThan(CUT)
  })

  it('still cuts the part of a click that is over whole page', async () => {
    const { stage, band, visible } = await open()
    stage.smash(600, 400)
    runUntilStill()
    visible.forget()
    // Overlapping the first hole by half.
    const at = 600 + SMASH_RADIUS
    const lying = floorPieces(stage, at, 400)
    stage.smash(at, 400)
    frame()
    expect(band.crashes).toBe(2)
    const cut = visible.shards().length - lying
    expect(cut).toBeGreaterThan(0)
    expect(cut).toBeLessThan(CUT)
  })

  describe('re-smashing the glass that is already lying there', () => {
    // Anywhere will do: a burst comes to rest inside the radius of the click
    // that threw it (VEN-1073), so the same spot clicked twice is a spot
    // whose page is a hole by then and whose glass is all still in reach.
    const low = 400

    it('breaks the shards that have landed into smaller ones', async () => {
      const { stage, band, visible, debris } = await open()
      stage.smash(600, low)
      runUntilStill()
      const landed = debris.widths()
      expect(landed.length).toBeGreaterThan(0)

      visible.forget()
      stage.smash(600, low)
      expect(band.crashes).toBe(2)
      frame()
      const pieces = visible.widths()
      expect(pieces.length).toBeGreaterThan(0)
      expect(Math.max(...pieces)).toBeLessThan(Math.min(...landed))
    })

    it('lifts them back off the debris layer as it does', async () => {
      const { stage, debris } = await open()
      stage.smash(600, low)
      runUntilStill()
      debris.forget()
      stage.smash(600, low)
      // The layer was painted as they landed, so the only way to take them
      // off it is to clear the area and paint back what is staying.
      expect(debris.cleared.length).toBeGreaterThan(0)
    })

    // Only so much may be in the air at once. The excess used to be sliced
    // off the front of the flying list — which is exactly where the pieces
    // just lifted off the debris layer sit, so a bite of the glass vanished
    // with them. Now the excess is landed where it is, and stays breakable.
    //
    // Reaching the cap takes a filled air and then a click into glass, in
    // that order: a burst stays inside its own click's radius now, so no one
    // spot ever holds the cap's worth of shards on its own.
    it('caps what it holds in the air without dropping the excess', async () => {
      const wide = 2560
      const tall = 1440
      const canvas = document.createElement('canvas')
      canvas.width = wide * SCALE
      canvas.height = tall * SCALE
      shot = { canvas, width: wide, height: tall, scale: SCALE }
      const { stage, visible, debris } = await open()
      const anchor: [number, number] = [320, 320]
      // Glass lying at the anchor, settled and still tracked.
      stage.smash(...anchor)
      runUntilStill()
      // By identity, and nothing below mutates these: splitShard leaves the
      // shard it was given alone, and the click runs with no frame in it.
      const lying = debrisOf(stage).slice()
      expect(lying.length).toBeGreaterThan(0)

      // Then fill the air, without letting any of it land, well clear of the
      // anchor so none of these clicks touches the glass lying there.
      for (let x = 100; x < wide; x += 2 * SMASH_RADIUS) {
        for (let y = 100; y < tall; y += 2 * SMASH_RADIUS) {
          if (Math.hypot(x - anchor[0], y - anchor[1]) > 3 * SMASH_RADIUS) {
            stage.smash(x, y)
          }
        }
      }
      expect(flyingOf(stage).length).toBeGreaterThan(MAX_FLYING * 0.9)
      expect(debrisOf(stage)).toHaveLength(lying.length)

      visible.forget()
      debris.forget()
      // Now into the anchor, with no room left in the air for its glass.
      // Everything over the cap is put down during the click itself, which is
      // the part that used to be dropped on the floor of the interpreter
      // rather than the picture. Picked out by identity: the click rebuilds
      // the tracked list as the glass it missed followed by what it put down,
      // so the newcomers are not a tail of it.
      const before = new Set(lying)
      stage.smash(...anchor)
      const landed = debrisOf(stage).filter((s) => !before.has(s))
      expect(landed.length).toBeGreaterThan(lying.length)
      // Painted as it went down rather than left for a frame to draw. More
      // draws than landings, because taking the glass that is coming apart
      // off that layer means repainting the glass that is staying.
      expect(debris.shards().length).toBeGreaterThanOrEqual(landed.length)
      frame()
      expect(visible.shards().length).toBeLessThanOrEqual(MAX_FLYING)

      // And every piece put down that way is sitting where its parent was
      // lying — glass that cracked without moving, rather than a shard
      // stopped dead in the middle of its own drift.
      const reach = Math.max(...lying.map(shardReach))
      for (const shard of landed) {
        const parent = lying.some(
          (s) => Math.hypot(s.x - shard.x, s.y - shard.y) <= reach,
        )
        expect(
          parent,
          `a shard put down at ${Math.round(shard.x)},${Math.round(shard.y)}`,
        ).toBe(true)
      }
      // All of it still comes to rest.
      runUntilStill()
      expect(flyingOf(stage)).toEqual([])
    })

    // The limit on tracked shards, which only a whole page worked over ever
    // reaches. The oldest are painted into a layer that is never cleared, so
    // they stay exactly where they were and only stop being breakable —
    // nothing that was smashed is allowed to disappear.
    it('retires its oldest glass onto a layer of its own', async () => {
      const wide = 2560
      const tall = 1440
      const canvas = document.createElement('canvas')
      canvas.width = wide * SCALE
      canvas.height = tall * SCALE
      shot = { canvas, width: wide, height: tall, scale: SCALE }
      const { stage, visible, retired } = await open()

      for (let x = 120; x < wide; x += 240) {
        for (let y = 120; y < tall; y += 240) {
          stage.smash(x, y)
          runUntilStill()
        }
      }

      expect(retired()?.shards().length).toBeGreaterThan(0)
      expect(retired()?.cleared).toEqual([])
      // Which is also when that layer joins the per-frame composite.
      visible.forget()
      stage.smash(wide / 2, tall / 2)
      frame()
      expect(visible.drawn.slice(0, 3).map((d) => d.source)).not.toContain(
        shot.canvas,
      )
    })

    // A hole punched with the air full would be covered by its own shards
    // the moment it was made — and the mask would then call that page broken
    // for the rest of the session, having shown nobody anything. So the page
    // waits instead, and the click that comes after the air has cleared
    // breaks it for real.
    it('leaves whole page alone rather than spend it on a full air', async () => {
      const wide = 2560
      const tall = 1440
      const canvas = document.createElement('canvas')
      canvas.width = wide * SCALE
      canvas.height = tall * SCALE
      shot = { canvas, width: wide, height: tall, scale: SCALE }
      const { stage, band, visible, page } = await open()

      // Fill the air, without letting any of it land.
      const spots: Array<[number, number]> = []
      for (let x = 200; x < wide && spots.length < 16; x += 2 * SMASH_RADIUS) {
        for (
          let y = 200;
          y < tall && spots.length < 16;
          y += 2 * SMASH_RADIUS
        ) {
          spots.push([x, y])
        }
      }
      for (const [x, y] of spots) stage.smash(x, y)

      // Somewhere untouched, well clear of every burst.
      const fresh: [number, number] = [wide - 200, tall - 200]
      const crashes = band.crashes
      const holes = page.fills
      stage.smash(...fresh)
      // It made a sound — there was glass there — but did not take it: no
      // hole punched, and so nothing recorded against that page either.
      expect(band.crashes).toBe(crashes + 1)
      expect(page.fills).toBe(holes)

      // And once the air has cleared, the same click gets the whole cut.
      runUntilStill()
      visible.forget()
      stage.smash(...fresh)
      frame()
      expect(page.fills).toBe(holes + 1)
      expect(visible.shards().length).toBeGreaterThan(
        SMASH_GRID * SMASH_GRID * 0.7,
      )
    })

    // The one thing a full air cannot do is put a shard down where it is: a
    // piece of something still drifting would hang there, motionless, in the
    // middle of its own arc for the rest of the session. So a shard caught in
    // the air with no room for its pieces is left flying whole instead.
    it('never freezes a shard away from the pixels it came from', async () => {
      const wide = 2560
      const tall = 1440
      const canvas = document.createElement('canvas')
      canvas.width = wide * SCALE
      canvas.height = tall * SCALE
      shot = { canvas, width: wide, height: tall, scale: SCALE }
      const { stage } = await open()

      // Fill the air without letting any of it land: enough clicks across
      // whole page, back to back, to pass the cap with nothing but
      // first-generation shards — the ones a later hit really would break
      // into four, rather than the dust a worked-over spot is made of.
      const spots: Array<[number, number]> = []
      for (let x = 200; x < wide && spots.length < 16; x += 2 * SMASH_RADIUS) {
        for (
          let y = 200;
          y < tall && spots.length < 16;
          y += 2 * SMASH_RADIUS
        ) {
          spots.push([x, y])
        }
      }
      for (const [x, y] of spots) stage.smash(x, y)

      // One frame to get it all moving, then smash back into the middle of a
      // burst that is still in the air with the cap already met. Nothing has
      // come to rest yet, so there is no glass lying at that spot either.
      frame()
      expect(debrisOf(stage)).toEqual([])
      const inAir = flyingOf(stage).length
      stage.smash(spots[0][0], spots[0][1])

      // So nothing at all may have been put down: the only thing in reach
      // was still moving. It was broken if its pieces fit and left whole if
      // they did not, and either way it is still in the air.
      expect(debrisOf(stage)).toEqual([])
      expect(flyingOf(stage).length).toBeGreaterThanOrEqual(inAir)
      expect(flyingOf(stage).length).toBeLessThanOrEqual(MAX_FLYING)
      // And it does all come to rest, rather than this being a stage with
      // nothing in it.
      runUntilStill()
      expect(debrisOf(stage).length).toBeGreaterThan(0)
    })

    it('lands the smaller pieces too, so they can be broken again', async () => {
      const { stage, debris } = await open()
      stage.smash(600, low)
      runUntilStill()
      const first = Math.min(...debris.widths())
      debris.forget()
      stage.smash(600, low)
      runUntilStill()
      const second = debris.widths()
      expect(second.length).toBeGreaterThan(0)
      expect(Math.min(...second)).toBeLessThan(first)
    })
  })

  it('has nothing to break, and nothing to say, off the screenshot', async () => {
    const { stage, band } = await open()
    stage.smash(-500, -500)
    expect(band.crashes).toBe(0)
    expect(pending).toEqual([])
  })

  it('ignores a click after it has been closed', async () => {
    const { stage, band } = await open()
    stage.close()
    stage.smash(600, 400)
    expect(band.crashes).toBe(0)
    expect(pending).toEqual([])
  })

  it('drops the debris it was holding when it closes', async () => {
    const { stage, debris } = await open()
    stage.smash(600, 400)
    runUntilStill()
    stage.close()
    debris.forget()
    // Nothing left to repaint, and no screenshot left to repaint it from.
    stage.smash(600, SHOT_HEIGHT - 10)
    expect(debris.cleared).toEqual([])
  })
})
