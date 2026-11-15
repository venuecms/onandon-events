import { describe, expect, it, vi } from 'vitest'
import {
  captureServerLatency,
  createTimings,
  spanProperties,
} from './latency.ts'

// A clock the test drives, so durations are exact rather than approximately
// whatever the machine managed.
function fakeClock(): { now: () => number; advance: (ms: number) => void } {
  let ms = 1_000
  return {
    now: () => ms,
    advance: (by) => {
      ms += by
    },
  }
}

describe('createTimings', () => {
  it('records how long a tracked leg took', async () => {
    const clock = fakeClock()
    const timings = createTimings(clock.now)
    let settle: (value: string) => void = () => undefined
    const work = new Promise<string>((resolve) => {
      settle = resolve
    })
    const tracked = timings.track('saved', work)
    clock.advance(250)
    settle('ok')

    await expect(tracked).resolves.toBe('ok')
    expect(timings.spans()).toEqual([{ name: 'saved', ms: 250, failed: false }])
  })

  it('measures from the call, so legs started together overlap', async () => {
    const clock = fakeClock()
    const timings = createTimings(clock.now)
    const slow = timings.track('slow', Promise.resolve('a'))
    const fast = timings.track('fast', Promise.resolve('b'))
    await Promise.all([slow, fast])

    expect(timings.spans().map((s) => s.name)).toEqual(['slow', 'fast'])
    expect(timings.spans().every((s) => s.ms === 0)).toBe(true)
  })

  it('records a rejected leg and rethrows it unchanged', async () => {
    const clock = fakeClock()
    const timings = createTimings(clock.now)
    const failure = new Error('pds down')
    let reject: (error: Error) => void = () => undefined
    const work = new Promise<never>((_, rej) => {
      reject = rej
    })
    const tracked = timings.track('followed', work)
    clock.advance(4_000)
    reject(failure)

    await expect(tracked).rejects.toBe(failure)
    expect(timings.spans()).toEqual([
      { name: 'followed', ms: 4_000, failed: true },
    ])
  })

  it('totals the wall clock since the recorder was made', () => {
    const clock = fakeClock()
    const timings = createTimings(clock.now)
    clock.advance(900)

    expect(timings.totalMs()).toBe(900)
  })

  it('hands out a copy, so a caller cannot edit the record', () => {
    const timings = createTimings(fakeClock().now)
    timings.spans().push({ name: 'forged', ms: 1, failed: false })

    expect(timings.spans()).toEqual([])
  })
})

describe('spanProperties', () => {
  it('flattens each span to its own millisecond property', () => {
    expect(
      spanProperties([
        { name: 'saved', ms: 120, failed: false },
        { name: 'store', ms: 40, failed: false },
      ]),
    ).toEqual({ saved_ms: 120, store_ms: 40 })
  })

  it('marks a failed span so a fast failure is not read as a fast leg', () => {
    expect(spanProperties([{ name: 'followed', ms: 3, failed: true }])).toEqual(
      {
        followed_ms: 3,
        followed_failed: true,
      },
    )
  })

  it('rounds to whole milliseconds', () => {
    expect(
      spanProperties([{ name: 'store', ms: 12.7, failed: false }]),
    ).toEqual({ store_ms: 13 })
  })
})

describe('captureServerLatency', () => {
  it('captures the event with its properties', () => {
    const capture = vi.fn()
    captureServerLatency('for you feed served', { total_ms: 900 }, { capture })

    expect(capture).toHaveBeenCalledTimes(1)
    const [payload] = capture.mock.calls[0] as [
      {
        event: string
        distinctId: string
        properties: Record<string, unknown>
      },
    ]
    expect(payload.event).toBe('for you feed served')
    expect(payload.properties.total_ms).toBe(900)
  })

  it('sends an anonymous event, so no person profile is created', () => {
    const capture = vi.fn()
    captureServerLatency('for you feed served', {}, { capture })

    const [payload] = capture.mock.calls[0] as [
      { distinctId: string; properties: Record<string, unknown> },
    ]
    expect(payload.properties.$process_person_profile).toBe(false)
    expect(payload.distinctId).not.toContain('did:')
  })

  it('does nothing without a client', () => {
    expect(() => captureServerLatency('x', {}, null)).not.toThrow()
  })

  it('never lets a capture failure reach the request', () => {
    const capture = vi.fn(() => {
      throw new Error('posthog exploded')
    })
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    expect(() => captureServerLatency('x', {}, { capture })).not.toThrow()

    error.mockRestore()
  })
})
