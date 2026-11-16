import { describe, expect, it, vi } from 'vitest'
import { createPlaceholderPool, PLACEHOLDER_POOL_SIZE } from './pool'

/**
 * A hand-cranked scheduler: nothing generates until the test drains the
 * queue. Each drained task yields a macrotask, which flushes however many
 * microtasks the renderer's promise chain needs.
 */
function manualSchedule() {
  const queue: Array<() => void> = []
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
  return {
    schedule: (task: () => void) => void queue.push(task),
    drain: async () => {
      await tick()
      while (queue.length) {
        queue.shift()!()
        await tick()
      }
    },
    pending: () => queue.length,
  }
}

const render = (seed: number, variant: boolean) =>
  `mask:${seed}:${variant ? 'a' : 'b'}`
const familyOf = (url: string | null) => url?.split(':')[2]

describe('the placeholder pool', () => {
  it('generates nothing until the first claim, then the whole pool in the background', async () => {
    const spy = vi.fn(render)
    const { schedule, drain } = manualSchedule()
    const pool = createPlaceholderPool(spy, 1, schedule)
    expect(spy).not.toHaveBeenCalled()

    void pool.claim()
    expect(spy).not.toHaveBeenCalled()

    await drain()
    expect(spy).toHaveBeenCalledTimes(PLACEHOLDER_POOL_SIZE)
  })

  it('deals a distinct drawing per claim, wrapping over the whole pool', async () => {
    const spy = vi.fn(render)
    const { schedule, drain } = manualSchedule()
    const pool = createPlaceholderPool(spy, 100, schedule)

    const lap = Array.from({ length: PLACEHOLDER_POOL_SIZE }, () =>
      pool.claim(),
    )
    const again = Array.from({ length: PLACEHOLDER_POOL_SIZE }, () =>
      pool.claim(),
    )
    await drain()
    const urls = await Promise.all(lap)

    expect(new Set(urls).size).toBe(PLACEHOLDER_POOL_SIZE)
    // Neighbouring slots alternate families, so two cards in a row never
    // draw from the same field.
    expect(urls.map(familyOf)).toEqual(
      urls.map((_, i) => (i % 2 === 0 ? 'a' : 'b')),
    )
    await expect(Promise.all(again)).resolves.toEqual(urls)
    expect(spy).toHaveBeenCalledTimes(PLACEHOLDER_POOL_SIZE)
  })

  it('deals the first drawing generated to the first claim', async () => {
    const { schedule, drain } = manualSchedule()
    const pool = createPlaceholderPool(render, 5, schedule)
    const first = pool.claim()
    await drain()
    await expect(first).resolves.toBe('mask:5:a')
  })

  it('takes a renderer that resolves asynchronously', async () => {
    const { schedule, drain } = manualSchedule()
    const pool = createPlaceholderPool(
      (seed, variant) => Promise.resolve(render(seed, variant)),
      9,
      schedule,
    )
    const first = pool.claim()
    await drain()
    await expect(first).resolves.toBe('mask:9:a')
  })

  it('settles every claim artless after a renderer failure, and says so', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const spy = vi.fn(() => {
      throw new Error('chunk failed to load')
    })
    const { schedule, drain, pending } = manualSchedule()
    const pool = createPlaceholderPool(spy, 1, schedule)
    const first = pool.claim()
    const last = pool.claim()
    await drain()

    // One failure, not the whole pool: generation stops, nothing is left
    // pending — a claim that never settles would pin its card's effect
    // forever.
    expect(spy).toHaveBeenCalledTimes(1)
    expect(pending()).toBe(0)
    await expect(Promise.all([first, last])).resolves.toEqual([null, null])
    expect(quiet).toHaveBeenCalledOnce()
    quiet.mockRestore()
  })
})
