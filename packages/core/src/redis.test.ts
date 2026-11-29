import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createClient } from 'redis'
import { environmentKey, failFastRedisClient } from './redis.ts'

vi.mock('redis', () => ({ createClient: vi.fn() }))

describe('environmentKey', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  // DEPLOY_ENV wins over VERCEL_ENV, so a box with it set would otherwise
  // decide every case below.
  beforeEach(() => {
    vi.stubEnv('DEPLOY_ENV', undefined)
  })

  it('leaves production keys as they are', () => {
    vi.stubEnv('VERCEL_ENV', 'production')
    expect(environmentKey('auth:lock:name')).toBe('auth:lock:name')
  })

  it('namespaces every other environment', () => {
    vi.stubEnv('VERCEL_ENV', 'preview')
    expect(environmentKey('venue:v1')).toBe('preview:venue:v1')
  })

  it('treats a process outside Vercel as development', () => {
    vi.stubEnv('VERCEL_ENV', undefined)
    expect(environmentKey('venue:v1')).toBe('development:venue:v1')
  })

  // The neutral name a non-Vercel host sets, which has to win: otherwise a
  // deployment elsewhere namespaces its production keys as a preview's.
  it('prefers DEPLOY_ENV over what Vercel says', () => {
    vi.stubEnv('VERCEL_ENV', 'preview')
    vi.stubEnv('DEPLOY_ENV', 'production')
    expect(environmentKey('venue:v1')).toBe('venue:v1')
  })
})

type FakeClient = { connect: () => Promise<void>; on: () => void }

function fakeClient(connectMs: number): {
  client: FakeClient
  connects: () => number
} {
  let connects = 0
  return {
    connects: () => connects,
    client: {
      on: () => {},
      connect: () => {
        connects += 1
        return new Promise((resolve) => setTimeout(resolve, connectMs))
      },
    },
  }
}

function stubConnect(connectMs: number): () => number {
  const { client, connects } = fakeClient(connectMs)
  vi.mocked(createClient).mockReturnValue(
    client as unknown as ReturnType<typeof createClient>,
  )
  return connects
}

// No timer, so nothing of it outlives the test.
function stubNeverConnects(): () => number {
  let connects = 0
  vi.mocked(createClient).mockReturnValue({
    on: () => {},
    connect: () => {
      connects += 1
      return new Promise<void>(() => {})
    },
  } as unknown as ReturnType<typeof createClient>)
  return () => connects
}

function stubRefusesToConnect(failAfterMs: number): () => number {
  let connects = 0
  vi.mocked(createClient).mockReturnValue({
    on: () => {},
    connect: () => {
      connects += 1
      return new Promise<void>((_, reject) =>
        setTimeout(() => reject(new Error('ECONNREFUSED')), failAfterMs),
      )
    },
  } as unknown as ReturnType<typeof createClient>)
  return () => connects
}

describe('failFastRedisClient connect budget', () => {
  beforeEach(() => {
    vi.mocked(createClient).mockReset()
    vi.stubEnv('REDIS_URL', 'redis://stub')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('answers null when REDIS_URL is not configured', async () => {
    vi.stubEnv('REDIS_URL', undefined)
    const get = failFastRedisClient('test', 50)
    await expect(get()).resolves.toBeNull()
  })

  // The case the budget exists for: a connect slower than a caller's command
  // deadline but far faster than the walk a miss costs.
  it('waits for a connect that finishes inside the budget', async () => {
    stubConnect(120)
    const get = failFastRedisClient('test', 1_000)
    await expect(get()).resolves.not.toBeNull()
  })

  it('answers null for a connect that overruns the budget', async () => {
    stubConnect(200)
    const get = failFastRedisClient('test', 50)
    await expect(get()).resolves.toBeNull()
  })

  // Overrunning the budget must not abandon the attempt: the connection carries
  // on warming so the next caller finds it ready, rather than every caller
  // paying its own handshake.
  it('keeps one overrunning attempt alive for the next caller', async () => {
    const connects = stubConnect(150)
    const get = failFastRedisClient('test', 50)

    await expect(get()).resolves.toBeNull()
    await new Promise((resolve) => setTimeout(resolve, 150))

    await expect(get()).resolves.not.toBeNull()
    expect(connects()).toBe(1)
  })

  // The three reads a For You render fires arrive together on a cold instance.
  it('shares one handshake between callers that arrive together', async () => {
    const connects = stubConnect(60)
    const get = failFastRedisClient('test', 1_000)

    const answers = await Promise.all([get(), get(), get()])

    expect(answers.every((client) => client !== null)).toBe(true)
    expect(connects()).toBe(1)
  })

  // The budget is the attempt's, not each call's: a For You render asks six
  // times over, and charging every one of them the full budget would make an
  // unreachable redis cost a multiple of it.
  // A hung connect, as a black-holed host gives: nothing rejects, so the
  // cooldown never arms and only the overrun itself bounds the request. Without
  // that, every read of a For You render waits the budget out again.
  it('waits out a hanging connect once, not once per read', async () => {
    stubNeverConnects()
    const get = failFastRedisClient('test', 120)

    const startedAt = Date.now()
    for (let read = 0; read < 5; read += 1) {
      await expect(get()).resolves.toBeNull()
    }

    expect(Date.now() - startedAt).toBeLessThan(350)
  })

  it('holds no caller longer than the budget it asked for', async () => {
    stubNeverConnects()
    const get = failFastRedisClient('test', 1_000)

    const startedAt = Date.now()
    await expect(get(60)).resolves.toBeNull()

    expect(Date.now() - startedAt).toBeLessThan(250)
  })

  // The shape an unreachable redis really takes: a rejecting connect, which
  // un-memoizes the attempt. The rejection reaches a caller whose budget
  // outlasts it; past that the client's own 'error' listener is what reports
  // the outage.
  it('attempts once per cooldown when the connect is refused', async () => {
    const connects = stubRefusesToConnect(60)
    const get = failFastRedisClient('test', 150)

    const startedAt = Date.now()
    await expect(get()).rejects.toThrow('ECONNREFUSED')
    for (let call = 0; call < 5; call += 1) {
      await expect(get()).resolves.toBeNull()
    }

    expect(Date.now() - startedAt).toBeLessThan(450)
    expect(connects()).toBe(1)
  })

  // cache.ts's shape: a short-budget read, the fetch a miss costs, then a write
  // worth more waiting than the read was. Charged against elapsed time since
  // the attempt began, the fetch alone would have spent the write's budget.
  it('gives a later caller its own budget after a long gap', async () => {
    stubConnect(260)
    const get = failFastRedisClient('test', 25)

    await expect(get()).resolves.toBeNull()
    await new Promise((resolve) => setTimeout(resolve, 150))

    await expect(get(500)).resolves.not.toBeNull()
  })

  // A short-budget caller giving up must not undo what a longer one already
  // learned, or the write that fills a shared entry waits its whole budget
  // again behind a read that overran in a fraction of it.
  it('remembers the longest budget that overran, not the last', async () => {
    stubNeverConnects()
    const get = failFastRedisClient('test', 150)

    // The shorter one starts while the longer still has budget left, and so
    // gives up after it: the overrun it records must not replace the longer's.
    const patient = get(400)
    await new Promise((resolve) => setTimeout(resolve, 300))
    const brief = get()
    expect(await patient).toBeNull()
    expect(await brief).toBeNull()

    const startedAt = Date.now()
    await expect(get(300)).resolves.toBeNull()

    expect(Date.now() - startedAt).toBeLessThan(100)
  })

  // A short-budget read must not spend a later, more patient caller's budget
  // for it: the write that follows a landing render's reads is what fills the
  // cache for every other instance.
  it('leaves a later caller its full budget after short ones gave up', async () => {
    stubConnect(400)
    const get = failFastRedisClient('test', 25)

    expect(await Promise.all([get(), get(), get()])).toEqual([null, null, null])

    await expect(get(500)).resolves.not.toBeNull()
  })

  // Sessions and the OAuth handshake cannot degrade to "no redis", so their
  // getter passes no budget and waits on connectTimeout instead.
  it('waits however long it takes when given no budget', async () => {
    stubConnect(120)
    const get = failFastRedisClient('test')
    await expect(get()).resolves.not.toBeNull()
  })
})
