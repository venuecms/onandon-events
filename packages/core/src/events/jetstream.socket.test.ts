import { describe, expect, it, vi } from 'vitest'

const sockets: FakeSocket[] = []

class FakeSocket {
  private handlers = new Map<string, Array<(...args: unknown[]) => void>>()
  constructor(public url: string) {
    sockets.push(this)
  }
  on(event: string, cb: (...args: unknown[]) => void) {
    const arr = this.handlers.get(event) ?? []
    arr.push(cb)
    this.handlers.set(event, arr)
  }
  close() {}
  emit(event: string, ...args: unknown[]) {
    for (const cb of this.handlers.get(event) ?? []) cb(...args)
  }
}

vi.mock('ws', () => ({ default: FakeSocket }))

describe('runSocket cursor recording', () => {
  it('settles (as rejected) when the cursor write fails (OOM regression)', async () => {
    const { runSocket } = await import('./jetstream.ts')
    const record = vi.fn(async () => {
      throw new Error("OOM command not allowed when used memory > 'maxmemory'")
    })
    await expect(
      runSocket({
        url: 'wss://example.test/subscribe',
        budgetMs: 10,
        apply: () => null,
        record,
      }),
    ).rejects.toThrow('OOM')
    expect(record).toHaveBeenCalledTimes(1)
  })

  it('records the stream clock in ms on a live-edge end', async () => {
    const { runSocket } = await import('./jetstream.ts')
    let recorded: number | null = null
    const run = runSocket({
      url: 'wss://example.test/subscribe',
      budgetMs: 5_000,
      liveEdgeUs: 5_000_000,
      apply: () => null,
      record: async (endMs) => {
        recorded = endMs
      },
    })
    sockets
      .at(-1)!
      .emit('message', Buffer.from(JSON.stringify({ time_us: 5_000_000 })))
    await run
    expect(recorded).toBe(5_000)
  })

  it('rejects without recording when an ingest write failed', async () => {
    const { runSocket } = await import('./jetstream.ts')
    const record = vi.fn(async () => {})
    const run = runSocket({
      url: 'wss://example.test/subscribe',
      budgetMs: 5_000,
      liveEdgeUs: 5_000_000,
      apply: () => Promise.reject(new Error('OOM command not allowed')),
      record,
    })
    sockets
      .at(-1)!
      .emit('message', Buffer.from(JSON.stringify({ time_us: 5_000_000 })))
    await expect(run).rejects.toThrow('1 ingest write(s) failed')
    expect(record).not.toHaveBeenCalled()
  })
})
