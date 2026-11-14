import { describe, expect, it, vi } from 'vitest'
import { createPlaceholderPool, PLACEHOLDER_POOL_SIZE } from './pool'

/**
 * A hand-cranked scheduler: nothing generates until the test drains the
 * queue, which is the "in the background" the pool promises. Draining is
 * async because the pool goes through the renderer's promise between tasks.
 */
function manualSchedule() {
  const queue: Array<() => void> = []
  const settle = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve()
  }
  return {
    schedule: (task: () => void) => void queue.push(task),
    drain: async () => {
      await settle()
      while (queue.length) {
        queue.shift()!()
        await settle()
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

    // Twenty distinct drawings, claimed in order…
    expect(new Set(urls.slice(0, PLACEHOLDER_POOL_SIZE)).size).toBe(
      PLACEHOLDER_POOL_SIZE,
    )
    // …then the sequence starts over rather than rendering more.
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

  it('stops after a renderer failure instead of failing twenty times', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const render = vi.fn(() => {
      throw new Error('no 2d context')
    })
    const { schedule, drain, pending } = manualSchedule()
    const pool = createPlaceholderPool(render, 1, schedule)
    void pool.claim()
    await drain()
    expect(render).toHaveBeenCalledTimes(1)
    expect(pending()).toBe(0)
    expect(quiet).toHaveBeenCalledOnce()
    quiet.mockRestore()
  })
})
