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

describe('the placeholder pool', () => {
  it('generates nothing until the first claim, then all twenty in the background', async () => {
    const render = vi.fn((seed: number) => `mask:${seed}`)
    const { schedule, drain } = manualSchedule()
    const pool = createPlaceholderPool(render, 1, schedule)
    expect(render).not.toHaveBeenCalled()

    void pool.claim()
    expect(render).not.toHaveBeenCalled()

    await drain()
    expect(render).toHaveBeenCalledTimes(PLACEHOLDER_POOL_SIZE)
  })

  it('deals the drawings out sequentially and wraps at twenty', async () => {
    const render = vi.fn((seed: number) => `mask:${seed}`)
    const { schedule, drain } = manualSchedule()
    const pool = createPlaceholderPool(render, 100, schedule)

    const claims = Array.from({ length: PLACEHOLDER_POOL_SIZE * 2 }, () =>
      pool.claim(),
    )
    await drain()
    const urls = await Promise.all(claims)

    expect(new Set(urls.slice(0, PLACEHOLDER_POOL_SIZE)).size).toBe(
      PLACEHOLDER_POOL_SIZE,
    )
    expect(urls.slice(PLACEHOLDER_POOL_SIZE)).toEqual(
      urls.slice(0, PLACEHOLDER_POOL_SIZE),
    )
    expect(render).toHaveBeenCalledTimes(PLACEHOLDER_POOL_SIZE)
  })

  it('resolves a claim made before its drawing exists', async () => {
    const { schedule, drain } = manualSchedule()
    const pool = createPlaceholderPool((seed) => `mask:${seed}`, 5, schedule)
    const first = pool.claim()
    await drain()
    await expect(first).resolves.toBe('mask:5')
  })

  it('takes a renderer that resolves asynchronously', async () => {
    const { schedule, drain } = manualSchedule()
    const pool = createPlaceholderPool(
      (seed) => Promise.resolve(`mask:${seed}`),
      9,
      schedule,
    )
    const first = pool.claim()
    await drain()
    await expect(first).resolves.toBe('mask:9')
  })

  it('settles every claim artless after a renderer failure, and says so', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const render = vi.fn(() => {
      throw new Error('chunk failed to load')
    })
    const { schedule, drain, pending } = manualSchedule()
    const pool = createPlaceholderPool(render, 1, schedule)
    const first = pool.claim()
    const last = pool.claim()
    await drain()

    // One failure, not twenty: generation stops, nothing is left pending —
    // a claim that never settles would pin its card's effect forever.
    expect(render).toHaveBeenCalledTimes(1)
    expect(pending()).toBe(0)
    await expect(first).resolves.toBeNull()
    await expect(last).resolves.toBeNull()
    expect(pool.dead).toBe(true)
    expect(quiet).toHaveBeenCalledOnce()
    quiet.mockRestore()
  })
})
