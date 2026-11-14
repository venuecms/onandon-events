import { describe, expect, it, vi } from 'vitest'

// A socket run must settle no matter how its collaborators fail — runReplay
// awaits it inside the cron pipeline, so a hang here burns the whole function
// budget and gets killed at the platform's maxDuration with no status report.
// The ws module is mocked so the runs are driven synthetically; jetstream.ts
// is imported dynamically inside each test because vi.mock's factory must not
// run before this module's body has evaluated FakeSocket.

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
    // Regression for the production hang: stop() is fired as `void stop(…)`,
    // so a throwing record() used to escape as an unhandled rejection and
    // leave the run promise pending forever — every cron run then died at
    // maxDuration (FUNCTION_INVOCATION_TIMEOUT) with the memory-freeing trim
    // leg never reached. A failed cursor write must SETTLE the run, and it
    // settles as rejected rather than resolved so the pipeline reports
    // failed.replay/failed.postReplay instead of a clean run — the cursor
    // stays put and the window re-replays next run, same data semantics as a
    // socket error, but visible in the cron log.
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
    // A commit whose store write failed is not covered; recording the cursor
    // past it would skip it forever (posts have no listRecords backfill).
    // The run must end like a socket error — cursor untouched — but visibly.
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
