// @vitest-environment jsdom
//
// What a click does to the stage's layers. jsdom has neither a 2d context nor
// layout, so both are stood in for: the contexts record the calls made on
// them — which is how a test counts the shards drawn in a frame and measures
// how big they were — and the screenshot is a fake of a known size.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SMASH_GRID, SMASH_RADIUS, shatter } from './fragments'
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

  it('stops asking for frames once the debris has settled', async () => {
    const { stage } = await open()
    stage.smash(600, 400)
    const frames = runUntilStill()
    expect(frames).toBeGreaterThan(1)
    expect(pending).toEqual([])
  })

  // The page can only come off once. A second click where there is nothing
  // left would otherwise throw a duplicate of scenery already on the floor,
  // and that duplicate no longer fades away.
  it('refuses to break the same piece of page twice', async () => {
    const { stage, band } = await open()
    stage.smash(600, 400)
    runUntilStill()
    expect(band.crashes).toBe(1)

    stage.smash(600, 400)
    // Nothing there: the hole is empty and the shards that came out of it
    // are on the floor, well out of reach.
    expect(band.crashes).toBe(1)
    expect(pending).toEqual([])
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
    stage.smash(600 + 2 * SMASH_RADIUS - 4, 400)
    frame()
    const second = visible.shards().length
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
    stage.smash(600 + SMASH_RADIUS, 400)
    frame()
    expect(band.crashes).toBe(2)
    const cut = visible.shards().length
    expect(cut).toBeGreaterThan(0)
    expect(cut).toBeLessThan(CUT)
  })

  describe('re-smashing the glass on the floor', () => {
    // Smashed low enough that the shards land within reach of the same spot,
    // over a piece of page that is a hole by then — so everything the second
    // click throws is something that had already landed.
    const low = SHOT_HEIGHT - 60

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
    // just lifted off the debris layer sit, so a bite of the floor vanished
    // with them. Now the excess is landed where it is, and stays breakable.
    //
    // A desktop screenful, because that is where the cap is actually met: the
    // floor of a page this size holds enough glass that one click into the
    // deep end of it throws more than the air will hold.
    it('caps what it holds in the air without dropping the excess', async () => {
      const wide = 2560
      const tall = 1440
      const canvas = document.createElement('canvas')
      canvas.width = wide * SCALE
      canvas.height = tall * SCALE
      shot = { canvas, width: wide, height: tall, scale: SCALE }
      const { stage, visible, debris, retired } = await open()

      // Break the whole page, column by column, so the glass collects along
      // the bottom. One spot hammered over and over only thins out — a hit
      // scatters the pieces it makes — so the pile is built by the rest of
      // the page landing on it, not by digging in one place.
      for (let x = 120; x < wide; x += 240) {
        for (let y = 120; y < tall; y += 240) {
          stage.smash(x, y)
          runUntilStill()
        }
      }

      visible.forget()
      debris.forget()
      // Into the far end, where the last column's debris is still tracked.
      stage.smash(wide - 60, tall - 60)
      // Before any frame runs: whatever overflowed is on the floor already.
      const landedDuringClick = debris.shards().length
      frame()
      const air = visible.shards().length
      // The cap holds, and it really was reached — a frame or two of landings
      // is all that separates this from the cap itself.
      expect(air).toBeLessThanOrEqual(MAX_FLYING)
      expect(air).toBeGreaterThan(MAX_FLYING * 0.9)
      // Everything over the cap went onto the debris layer during the click,
      // which is the part that used to be dropped on the floor of the
      // interpreter instead of the picture. There is far more of it than the
      // cap itself.
      expect(landedDuringClick).toBeGreaterThan(MAX_FLYING)
      // And all of it still comes to rest.
      runUntilStill()

      // A floor this deep is also the only thing that reaches the limit on
      // tracked shards, so this is where retirement gets exercised: the
      // oldest are painted into a layer that is never cleared, so they stay
      // on screen having only stopped being breakable.
      expect(retired()?.shards().length).toBeGreaterThan(0)
      expect(retired()?.cleared).toEqual([])
      // Which is also when that layer joins the per-frame composite.
      visible.forget()
      stage.smash(wide / 2, tall - 60)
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
    // piece of something mid-flight would hang there motionless for the rest
    // of the session. So a shard caught in the air with no room for its
    // pieces is left flying whole, and nothing settles above the floor.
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
      // into four, rather than the dust a worked-over floor is made of.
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
      // burst that is still in the air with the cap already met.
      frame()
      stage.smash(spots[0][0], spots[0][1])
      runUntilStill()

      const settled = (stage as unknown as { settled: Array<Fragment> }).settled
      expect(settled.length).toBeGreaterThan(0)
      // Every shard at rest either fell to the floor, or was put down
      // without ever moving — still exactly over the pixels it was cut from,
      // where nobody can tell it was picked up. Nothing in between: that is
      // what a shard frozen mid-arc would be.
      for (const shard of settled) {
        const onFloor = shard.y >= tall - Math.max(shard.sw, shard.sh)
        const unmoved =
          Math.abs(shard.x - (shard.sx + shard.sw / 2)) < 1e-6 &&
          Math.abs(shard.y - (shard.sy + shard.sh / 2)) < 1e-6
        expect(
          onFloor || unmoved,
          `a shard at rest at ${Math.round(shard.x)},${Math.round(shard.y)}, cut from ${Math.round(shard.sx)},${Math.round(shard.sy)}`,
        ).toBe(true)
      }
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
