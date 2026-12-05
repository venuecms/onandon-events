import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CACHE_TTL_SECONDS, cache } from './cache.ts'
import { FEED_CLOCK_QUANTUM_MS } from './events/page.ts'

const redis = vi.hoisted(() => ({
  client: null as null | {
    get: (key: string) => Promise<string | null>
    set: (
      key: string,
      value: string,
      options: { EX: number },
    ) => Promise<unknown>
  },
}))

vi.mock('./events/store.ts', () => ({ KEY_PREFIX: 'test' }))

vi.mock('./redis.ts', () => ({
  failFastRedisClient: () => () => Promise.resolve(redis.client),
}))

function fakeRedis() {
  const values = new Map<string, string>()
  const client = {
    get: vi.fn((key: string) => Promise.resolve(values.get(key) ?? null)),
    set: vi.fn((key: string, value: string) => {
      values.set(key, value)
      return Promise.resolve('OK')
    }),
  }
  return { client, values }
}

// The in-process layer outlives a test.
function uniqueParams() {
  return [randomUUID()]
}

beforeEach(() => {
  redis.client = null
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('cache', () => {
  // Deliberately the same number, not merely compatible: raising one without
  // the other either rotates cursor page keys faster than their entries live or
  // lengthens how long a started event keeps leading the feed.
  it('is the window the feed clock quantizes to', () => {
    expect(FEED_CLOCK_QUANTUM_MS).toBe(CACHE_TTL_SECONDS * 1000)
  })

  it('serves a repeat read without fetching and expires after the TTL', async () => {
    vi.useFakeTimers()
    const params = uniqueParams()
    const fetch = vi.fn(() => Promise.resolve({ value: 1 }))
    await cache({ type: 'event', params, fetch })
    await cache({ type: 'event', params, fetch })
    expect(fetch).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(CACHE_TTL_SECONDS * 1000 + 1)
    await cache({ type: 'event', params, fetch })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('writes to redis with the TTL so other instances can read it', async () => {
    const { client } = fakeRedis()
    redis.client = client
    const params = uniqueParams()
    await cache({
      type: 'event',
      params,
      fetch: () => Promise.resolve({ value: 1 }),
    })
    expect(client.set).toHaveBeenCalledWith(
      // Any version, so a legitimate bump doesn't read as a broken key.
      expect.stringMatching(/^test:cache:v\d+:event:/),
      expect.stringContaining('"value":1'),
      { EX: CACHE_TTL_SECONDS },
    )
  })

  it('answers from redis without fetching', async () => {
    const { client } = fakeRedis()
    client.get.mockResolvedValue(
      JSON.stringify({ expiresAt: Date.now() + 1000, data: { value: 2 } }),
    )
    redis.client = client
    const fetch = vi.fn(() => Promise.resolve({ value: 1 }))
    await expect(
      cache({ type: 'event', params: uniqueParams(), fetch }),
    ).resolves.toEqual({ value: 2 })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('does not restart the clock when copying a redis entry into memory', async () => {
    vi.useFakeTimers()
    const { client } = fakeRedis()
    client.get.mockResolvedValueOnce(
      JSON.stringify({ expiresAt: Date.now() + 1000, data: { value: 2 } }),
    )
    redis.client = client
    const params = uniqueParams()
    const fetch = vi.fn(() => Promise.resolve({ value: 1 }))
    await cache({ type: 'event', params, fetch })

    vi.advanceTimersByTime(1001)
    await expect(cache({ type: 'event', params, fetch })).resolves.toEqual({
      value: 1,
    })
  })

  it('ignores a redis entry past its embedded expiry', async () => {
    const { client } = fakeRedis()
    client.get.mockResolvedValue(
      JSON.stringify({ expiresAt: Date.now() - 1, data: { value: 2 } }),
    )
    redis.client = client
    await expect(
      cache({
        type: 'event',
        params: uniqueParams(),
        fetch: () => Promise.resolve({ value: 1 }),
      }),
    ).resolves.toEqual({ value: 1 })
  })

  it('evicts the oldest entry past the in-process bound', async () => {
    const params = uniqueParams()
    const fetch = vi.fn(() => Promise.resolve({ value: 1 }))
    await cache({ type: 'event', params, fetch })
    for (let i = 0; i < 200; i++) {
      await cache({
        type: 'event',
        params: uniqueParams(),
        fetch: () => Promise.resolve({ value: 0 }),
      })
    }
    await cache({ type: 'event', params, fetch })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('never caches a falsy answer or one keep rejects', async () => {
    const { client } = fakeRedis()
    redis.client = client
    const missParams = uniqueParams()
    const miss = vi.fn(() => Promise.resolve(null))
    await cache({ type: 'event', params: missParams, fetch: miss })
    await cache({ type: 'event', params: missParams, fetch: miss })
    expect(miss).toHaveBeenCalledTimes(2)

    const emptyParams = uniqueParams()
    const empty = vi.fn(() => Promise.resolve({ total: 0 }))
    const keep = (data: { total: number }) => data.total > 0
    await cache({ type: 'feedPage', params: emptyParams, fetch: empty, keep })
    await cache({ type: 'feedPage', params: emptyParams, fetch: empty, keep })
    expect(empty).toHaveBeenCalledTimes(2)
    expect(client.set).not.toHaveBeenCalled()
  })

  it('does not write an oversized entry to redis', async () => {
    const { client } = fakeRedis()
    redis.client = client
    const params = uniqueParams()
    const fetch = vi.fn(() =>
      Promise.resolve({ value: 'x'.repeat(128 * 1024) }),
    )
    await cache({ type: 'mapEvents', params, fetch })
    await cache({ type: 'mapEvents', params, fetch })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(client.set).not.toHaveBeenCalled()
  })

  it('remembers an answer share rejects without writing it', async () => {
    const { client } = fakeRedis()
    redis.client = client
    const params = uniqueParams()
    const fetch = vi.fn(() => Promise.resolve({ events: [] as string[] }))
    const share = ({ events }: { events: string[] }) => events.length > 0

    await cache({ type: 'feedPage', params, fetch, share })
    await cache({ type: 'feedPage', params, fetch, share })

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(client.set).not.toHaveBeenCalled()
  })

  it('keeps an unshared answer in memory without telling redis', async () => {
    const { client } = fakeRedis()
    redis.client = client
    const params = uniqueParams()
    const fetch = vi.fn(() => Promise.resolve({ value: 1 }))

    await cache({ type: 'feedPage', params, shared: false, fetch })
    await cache({ type: 'feedPage', params, shared: false, fetch })

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(client.get).not.toHaveBeenCalled()
    expect(client.set).not.toHaveBeenCalled()
  })

  it('still coalesces concurrent unshared misses', async () => {
    const params = uniqueParams()
    const fetch = vi.fn(() => Promise.resolve({ value: 1 }))

    await Promise.all([
      cache({ type: 'feedPage', params, shared: false, fetch }),
      cache({ type: 'feedPage', params, shared: false, fetch }),
    ])

    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('shares one fetch between concurrent misses', async () => {
    const params = uniqueParams()
    const fetch = vi.fn(() => Promise.resolve({ value: 1 }))
    await Promise.all([
      cache({ type: 'event', params, fetch }),
      cache({ type: 'event', params, fetch }),
    ])
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('treats filters in a different order as the same key', async () => {
    const id = randomUUID()
    const fetch = vi.fn(() => Promise.resolve({ value: 1 }))
    await cache({ type: 'feedPage', params: [{ id, a: 1, b: 2 }], fetch })
    await cache({ type: 'feedPage', params: [{ b: 2, a: 1, id }], fetch })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('falls through to the fetch when redis fails', async () => {
    const { client } = fakeRedis()
    client.get.mockRejectedValue(new Error('down'))
    client.set.mockRejectedValue(new Error('down'))
    redis.client = client
    await expect(
      cache({
        type: 'event',
        params: uniqueParams(),
        fetch: () => Promise.resolve({ value: 1 }),
      }),
    ).resolves.toEqual({ value: 1 })
  })

  it('falls through to the fetch when redis hangs', async () => {
    vi.useFakeTimers()
    const { client } = fakeRedis()
    client.get.mockReturnValue(new Promise(() => {}))
    client.set.mockReturnValue(new Promise(() => {}))
    redis.client = client
    const read = cache({
      type: 'event',
      params: uniqueParams(),
      fetch: () => Promise.resolve({ value: 1 }),
    })
    await vi.runAllTimersAsync()
    await expect(read).resolves.toEqual({ value: 1 })
  })

  it('rejects when the fetch fails and retries on the next read', async () => {
    const params = uniqueParams()
    const fetch = vi
      .fn<() => Promise<{ value: number }>>()
      .mockRejectedValueOnce(new Error('store down'))
      .mockResolvedValueOnce({ value: 1 })
    await expect(cache({ type: 'event', params, fetch })).rejects.toThrow(
      'store down',
    )
    await expect(cache({ type: 'event', params, fetch })).resolves.toEqual({
      value: 1,
    })
  })
})
