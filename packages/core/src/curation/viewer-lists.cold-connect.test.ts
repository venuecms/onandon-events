import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createClient } from 'redis'
import { cachedSubjects, resetSubjectsCache } from './viewer-lists.ts'

// The default redis-backed deps, not an injected fake: what regressed was the
// handshake being charged to the command deadline, which only the real getter
// goes through. The getter memoizes its connection for the life of the module,
// so the one case below has to be the only one here that connects.

vi.mock('redis', () => ({ createClient: vi.fn() }))

// Longer than the 250ms command deadline, shorter than the connect budget —
// an ordinary cold TLS handshake from a serverless instance.
const CONNECT_MS = 400

const VIEWER = 'did:plc:viewer'
const COLLECTION = 'app.venue.bookmark'

function stubRedis(): Map<string, string> {
  const store = new Map<string, string>()
  vi.mocked(createClient).mockReturnValue({
    on: () => {},
    connect: () => new Promise((resolve) => setTimeout(resolve, CONNECT_MS)),
    get: async (key: string) => store.get(key) ?? null,
    set: async (key: string, raw: string) => {
      store.set(key, raw)
    },
    del: async (key: string) => {
      store.delete(key)
    },
  } as unknown as ReturnType<typeof createClient>)
  return store
}

describe('the viewer subject cache on a cold instance', () => {
  beforeEach(() => {
    vi.mocked(createClient).mockReset()
    vi.stubEnv('REDIS_URL', 'redis://stub')
  })

  afterEach(() => {
    resetSubjectsCache()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('reads a stored list through a handshake slower than the command deadline', async () => {
    const store = stubRedis()
    const load = vi.fn(async () => ['at://walked'])
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})

    await cachedSubjects(VIEWER, COLLECTION, load, undefined)
    expect(load).toHaveBeenCalledTimes(1)
    expect(store.size).toBe(1)

    // A second instance of the same walk: the list is stored, so a read that
    // survives the handshake answers from it rather than walking the PDS again.
    resetSubjectsCache()
    const answer = await cachedSubjects(VIEWER, COLLECTION, load, undefined)

    expect(answer).toEqual(['at://walked'])
    expect(load).toHaveBeenCalledTimes(1)
    expect(errors).not.toHaveBeenCalled()
    expect(vi.mocked(createClient)).toHaveBeenCalledTimes(1)
  })
})
