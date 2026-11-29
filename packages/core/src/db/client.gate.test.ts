import { describe, expect, it } from 'vitest'
import { fifoGate } from './client.ts'

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void
  const promise = new Promise<void>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

describe('fifoGate', () => {
  it('never admits more than the limit at once and completes everything', async () => {
    const gate = fifoGate(2)
    let running = 0
    let peak = 0
    const gates = Array.from({ length: 5 }, deferred)
    const tasks = gates.map((g) =>
      gate(async () => {
        running++
        peak = Math.max(peak, running)
        await g.promise
        running--
        return 'done'
      }),
    )
    await Promise.resolve()
    expect(running).toBe(2)
    gates.forEach((g) => g.resolve())
    expect(await Promise.all(tasks)).toEqual(
      Array.from({ length: 5 }, () => 'done'),
    )
    expect(peak).toBe(2)
  })

  it('admits waiters in arrival order', async () => {
    const gate = fifoGate(1)
    const order: number[] = []
    const first = deferred()
    const started = gate(async () => {
      await first.promise
    })
    const tasks = [1, 2, 3].map((n) =>
      gate(async () => {
        order.push(n)
      }),
    )
    first.resolve()
    await started
    await Promise.all(tasks)
    expect(order).toEqual([1, 2, 3])
  })

  it('a rejecting task releases its slot', async () => {
    const gate = fifoGate(1)
    await expect(
      gate(async () => Promise.reject(new Error('boom'))),
    ).rejects.toThrow('boom')
    await expect(gate(async () => 'after')).resolves.toBe('after')
  })

  it('a synchronously throwing task still releases its slot', async () => {
    const gate = fifoGate(1)
    await expect(
      gate(() => {
        throw new Error('sync boom')
      }),
    ).rejects.toThrow('sync boom')
    await expect(gate(async () => 'after')).resolves.toBe('after')
  })
})
