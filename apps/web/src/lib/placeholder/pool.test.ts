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

const render = (seed: number, vertical: boolean) =>
  `mask:${seed}:${vertical ? 'v' : 'h'}`
const orientation = (url: string | null) => url?.split(':')[2]

describe('the placeholder pool', () => {
  it('generates nothing until the first claim, then the whole pool in the background', async () => {
    const spy = vi.fn(render)
    const { schedule, drain } = manualSchedule()
    const pool = createPlaceholderPool(spy, 1, schedule)
    expect(spy).not.toHaveBeenCalled()

    void pool.claimPair()
    expect(spy).not.toHaveBeenCalled()

    await drain()
    expect(spy).toHaveBeenCalledTimes(PLACEHOLDER_POOL_SIZE)
  })

  it('deals distinct same-orientation pairs, wrapping over the whole pool', async () => {
    const spy = vi.fn(render)
    const { schedule, drain } = manualSchedule()
    const pool = createPlaceholderPool(spy, 100, schedule)

    const lap = Array.from({ length: PLACEHOLDER_POOL_SIZE }, () =>
      pool.claimPair(),
    )
    const again = Array.from({ length: PLACEHOLDER_POOL_SIZE }, () =>
      pool.claimPair(),
    )
    await drain()
    const urls = await Promise.all(lap.flat())

    for (let i = 0; i < urls.length; i += 2) {
      expect(urls[i]).not.toBe(urls[i + 1])
      expect(orientation(urls[i])).toBe(orientation(urls[i + 1]))
    }
    // Nothing is re-dealt before the wrap, which starts two slots early:
    // each half's last pair reaches back to its first slot.
    expect(new Set(urls.slice(0, PLACEHOLDER_POOL_SIZE - 2)).size).toBe(
      PLACEHOLDER_POOL_SIZE - 2,
    )
    expect(new Set(urls).size).toBe(PLACEHOLDER_POOL_SIZE)
    expect(new Set(urls.map(orientation))).toEqual(new Set(['v', 'h']))
    await expect(Promise.all(again.flat())).resolves.toEqual(urls)
    expect(spy).toHaveBeenCalledTimes(PLACEHOLDER_POOL_SIZE)
  })

  it('deals the first drawing generated to the first claim', async () => {
    const { schedule, drain } = manualSchedule()
    const pool = createPlaceholderPool(render, 5, schedule)
    const [first] = pool.claimPair()
    await drain()
    await expect(first).resolves.toBe('mask:5:v')
  })

  it('takes a renderer that resolves asynchronously', async () => {
    const { schedule, drain } = manualSchedule()
    const pool = createPlaceholderPool(
      (seed, vertical) => Promise.resolve(render(seed, vertical)),
      9,
      schedule,
    )
    const [first] = pool.claimPair()
    await drain()
    await expect(first).resolves.toBe('mask:9:v')
  })

  it('settles every claim artless after a renderer failure, and says so', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const spy = vi.fn(() => {
      throw new Error('chunk failed to load')
    })
    const { schedule, drain, pending } = manualSchedule()
    const pool = createPlaceholderPool(spy, 1, schedule)
    const first = pool.claimPair()
    const last = pool.claimPair()
    await drain()

    // One failure, not the whole pool: generation stops, nothing is left
    // pending — a claim that never settles would pin its card's effect
    // forever.
    expect(spy).toHaveBeenCalledTimes(1)
    expect(pending()).toBe(0)
    await expect(Promise.all([...first, ...last])).resolves.toEqual([
      null,
      null,
      null,
      null,
    ])
    expect(quiet).toHaveBeenCalledOnce()
    quiet.mockRestore()
  })
})
