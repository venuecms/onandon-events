// @vitest-environment jsdom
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
import type { Fragment } from './fragments'

const SHOT_WIDTH = 1200
const SHOT_HEIGHT = 800
const SCALE = 2

interface Drawn {
  source: unknown
  // [sx, sy, sw, sh, dx, dy, dw, dh] of a nine-argument drawImage.
  args: Array<number>
}

class FakeContext {
  drawn: Array<Drawn> = []
  cleared: Array<Array<number>> = []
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

  shards(): Array<Drawn> {
    return this.drawn.filter((d) => d.source === shot.canvas)
  }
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
  // jsdom reports the rect as zeroes; identity matches a full-viewport canvas.
  pointInShot: (
    _rect: unknown,
    _shot: unknown,
    clientX: number,
    clientY: number,
  ) => ({ x: clientX, y: clientY }),
}))

const { SmashStage, MAX_FLYING } = await import('./stage')

let pending: Array<FrameRequestCallback> = []
let clock = 0

function frame(ms = 1000 / 60) {
  const due = pending
  pending = []
  clock += ms
  for (const cb of due) cb(clock)
}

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

const CUT = shatter({
  impactX: 600,
  impactY: 400,
  radius: SMASH_RADIUS,
  grid: SMASH_GRID,
  width: SHOT_WIDTH,
  height: SHOT_HEIGHT,
}).length

// Context order from open(); the retired layer's (3) exists only once used.
const VISIBLE = 0
const PAGE = 1
const DEBRIS = 2
const RETIRED = 3

type Stage = InstanceType<typeof SmashStage>

function debrisOf(stage: Stage): Array<Fragment> {
  return (stage as unknown as { settled: Array<Fragment> }).settled
}

function flyingOf(stage: Stage): Array<Fragment> {
  return (stage as unknown as { flying: Array<Fragment> }).flying
}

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
  const stage = new SmashStage(document.createElement('canvas'))
  await stage.open()
  return {
    stage,
    visible: contexts[VISIBLE],
    page: contexts[PAGE],
    debris: contexts[DEBRIS],
    retired: () => contexts[RETIRED] as FakeContext | undefined,
  }
}

describe('SmashStage', () => {
  it('puts the screenshot on screen before anything is broken', async () => {
    const { visible, page } = await open()
    expect(page.drawn[0].source).toBe(shot.canvas)
    expect(visible.drawn.length).toBeGreaterThan(0)
    expect(visible.shards()).toEqual([])
  })

  it('cuts a disc of shards off the page on the first click', async () => {
    const { stage, visible } = await open()
    visible.forget()
    expect(stage.smash(600, 400)).toBe(true)
    frame()
    expect(visible.shards()).toHaveLength(CUT)
  })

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
    expect(sources.slice(0, 2)).not.toContain(shot.canvas)
    expect(new Set(sources.slice(2))).toEqual(new Set([shot.canvas]))
  })

  it('punches its holes in the page layer and nowhere else', async () => {
    const { stage, page, debris } = await open()
    stage.smash(600, 400)
    runUntilStill()
    expect(page.globalCompositeOperation).toBe('destination-out')
    expect(debris.globalCompositeOperation).toBe('source-over')
    const erasing = contexts.filter(
      (ctx) => ctx.globalCompositeOperation === 'destination-out',
    )
    expect(erasing).toEqual([page])
  })

  it('does not build the retired layer until it has to', async () => {
    const { stage, retired } = await open()
    stage.smash(600, 400)
    runUntilStill()
    expect(retired()).toBeUndefined()
  })

  it('lands every shard and paints it into the debris layer', async () => {
    const { stage, debris } = await open()
    stage.smash(600, 400)
    runUntilStill()
    expect(debris.shards()).toHaveLength(CUT)
  })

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

  it('keeps the glass of a spot hammered over and over in that spot', async () => {
    const { stage } = await open()
    let held = 0
    for (let hit = 1; hit <= 30; hit++) {
      const broke = stage.smash(600, 200)
      runUntilStill()
      const glass = debrisOf(stage)
      expect(glass.length, `after ${hit} hits`).toBeGreaterThanOrEqual(held)
      held = glass.length
      expect(broke, `the ${hit}th hit was a no-op`).toBe(true)
      for (const s of glass) {
        expect(
          Math.hypot(s.x - 600, s.y - 200),
          `glass at ${Math.round(s.x)},${Math.round(s.y)} after ${hit} hits`,
        ).toBeLessThan(SMASH_RADIUS * 1.25)
      }
    }
    expect(held).toBeGreaterThan(CUT)
  })

  it('stops asking for frames once the debris has settled', async () => {
    const { stage } = await open()
    stage.smash(600, 400)
    const frames = runUntilStill()
    expect(frames).toBeGreaterThan(1)
    expect(pending).toEqual([])
  })

  it('refuses to break the same piece of page twice', async () => {
    const { stage, page, visible } = await open()
    stage.smash(600, 400)
    runUntilStill()
    expect(page.fills).toBe(1)

    const lying = floorPieces(stage, 600, 400)
    expect(lying).toBeGreaterThan(0)
    visible.forget()
    stage.smash(600, 400)
    frame()
    expect(visible.shards()).toHaveLength(lying)
    expect(page.fills).toBe(1)
  })

  it('does not re-cut the rim of a hole it has already erased', async () => {
    const { stage, visible } = await open()
    stage.smash(600, 400)
    runUntilStill()
    visible.forget()
    const at = 600 + 2 * SMASH_RADIUS - 4
    const lying = floorPieces(stage, at, 400)
    stage.smash(at, 400)
    frame()
    const second = visible.shards().length - lying
    expect(second).toBeGreaterThan(0)
    expect(second).toBeLessThan(CUT)
  })

  it('still cuts the part of a click that is over whole page', async () => {
    const { stage, visible } = await open()
    stage.smash(600, 400)
    runUntilStill()
    visible.forget()
    const at = 600 + SMASH_RADIUS
    const lying = floorPieces(stage, at, 400)
    expect(stage.smash(at, 400)).toBe(true)
    frame()
    const cut = visible.shards().length - lying
    expect(cut).toBeGreaterThan(0)
    expect(cut).toBeLessThan(CUT)
  })

  describe('re-smashing the glass that is already lying there', () => {
    const low = 400

    it('breaks the shards that have landed into smaller ones', async () => {
      const { stage, visible, debris } = await open()
      stage.smash(600, low)
      runUntilStill()
      const landed = debris.widths()
      expect(landed.length).toBeGreaterThan(0)

      visible.forget()
      expect(stage.smash(600, low)).toBe(true)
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
      expect(debris.cleared.length).toBeGreaterThan(0)
    })

    it('caps what it holds in the air without dropping the excess', async () => {
      const wide = 2560
      const tall = 1440
      const canvas = document.createElement('canvas')
      canvas.width = wide * SCALE
      canvas.height = tall * SCALE
      shot = { canvas, width: wide, height: tall, scale: SCALE }
      const { stage, visible, debris } = await open()
      const anchor: [number, number] = [320, 320]
      stage.smash(...anchor)
      runUntilStill()
      const lying = debrisOf(stage).slice()
      expect(lying.length).toBeGreaterThan(0)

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
      const before = new Set(lying)
      stage.smash(...anchor)
      const landed = debrisOf(stage).filter((s) => !before.has(s))
      expect(landed.length).toBeGreaterThan(lying.length)
      expect(debris.shards().length).toBeGreaterThanOrEqual(landed.length)
      frame()
      expect(visible.shards().length).toBeLessThanOrEqual(MAX_FLYING)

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
      runUntilStill()
      expect(flyingOf(stage)).toEqual([])
    })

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
      visible.forget()
      stage.smash(wide / 2, tall / 2)
      frame()
      expect(visible.drawn.slice(0, 3).map((d) => d.source)).not.toContain(
        shot.canvas,
      )
    })

    it('leaves whole page alone rather than spend it on a full air', async () => {
      const wide = 2560
      const tall = 1440
      const canvas = document.createElement('canvas')
      canvas.width = wide * SCALE
      canvas.height = tall * SCALE
      shot = { canvas, width: wide, height: tall, scale: SCALE }
      const { stage, visible, page } = await open()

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

      const fresh: [number, number] = [wide - 200, tall - 200]
      const holes = page.fills
      expect(stage.smash(...fresh)).toBe(true)
      expect(page.fills).toBe(holes)

      runUntilStill()
      visible.forget()
      stage.smash(...fresh)
      frame()
      expect(page.fills).toBe(holes + 1)
      expect(visible.shards().length).toBeGreaterThan(
        SMASH_GRID * SMASH_GRID * 0.7,
      )
    })

    it('never freezes a shard away from the pixels it came from', async () => {
      const wide = 2560
      const tall = 1440
      const canvas = document.createElement('canvas')
      canvas.width = wide * SCALE
      canvas.height = tall * SCALE
      shot = { canvas, width: wide, height: tall, scale: SCALE }
      const { stage } = await open()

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

      frame()
      expect(debrisOf(stage)).toEqual([])
      const inAir = flyingOf(stage).length
      stage.smash(spots[0][0], spots[0][1])

      expect(debrisOf(stage)).toEqual([])
      expect(flyingOf(stage).length).toBeGreaterThanOrEqual(inAir)
      expect(flyingOf(stage).length).toBeLessThanOrEqual(MAX_FLYING)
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

  it('has nothing to break off the screenshot, and says so', async () => {
    const { stage } = await open()
    expect(stage.smash(-500, -500)).toBe(false)
    expect(pending).toEqual([])
  })

  it('ignores a click after it has been closed', async () => {
    const { stage } = await open()
    stage.close()
    expect(stage.smash(600, 400)).toBe(false)
    expect(pending).toEqual([])
  })

  it('drops the debris it was holding when it closes', async () => {
    const { stage, debris } = await open()
    stage.smash(600, 400)
    runUntilStill()
    stage.close()
    debris.forget()
    stage.smash(600, SHOT_HEIGHT - 10)
    expect(debris.cleared).toEqual([])
  })
})
