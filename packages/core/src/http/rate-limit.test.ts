import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  consumeRateToken,
  countFromReplies,
  redisRateCounter,
} from './rate-limit.ts'
import { FakeRedis } from '../test/fake-redis.ts'
import type { RateCounter } from './rate-limit.ts'

const MINUTE = 60_000

function countingCounter(): RateCounter & { keys: () => Array<string> } {
  const counts = new Map<string, number>()
  const counter = (key: string) => {
    const next = (counts.get(key) ?? 0) + 1
    counts.set(key, next)
    return Promise.resolve(next)
  }
  return Object.assign(counter, { keys: () => [...counts.keys()] })
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('consumeRateToken', () => {
  it('allows a caller up to the limit and refuses the next request', async () => {
    const count = countingCounter()
    const spend = () =>
      consumeRateToken({
        bucket: 'read',
        subject: 'ip:203.0.113.7',
        limit: 3,
        windowMs: MINUTE,
        now: 0,
        count,
      })

    expect(await spend()).toMatchObject({ allowed: true, remaining: 2 })
    expect(await spend()).toMatchObject({ allowed: true, remaining: 1 })
    expect(await spend()).toMatchObject({ allowed: true, remaining: 0 })
    expect(await spend()).toMatchObject({ allowed: false, remaining: 0 })
  })

  it('gives the next window a budget of its own', async () => {
    const count = countingCounter()
    const spend = (now: number) =>
      consumeRateToken({
        bucket: 'read',
        subject: 'ip:203.0.113.7',
        limit: 1,
        windowMs: MINUTE,
        now,
        count,
      })

    expect(await spend(0)).toMatchObject({ allowed: true })
    expect(await spend(MINUTE - 1)).toMatchObject({ allowed: false })
    expect(await spend(MINUTE)).toMatchObject({ allowed: true, remaining: 0 })
  })

  it('counts two subjects, and two buckets, apart', async () => {
    const count = countingCounter()
    const spend = (bucket: string, subject: string) =>
      consumeRateToken({
        bucket,
        subject,
        limit: 1,
        windowMs: MINUTE,
        now: 0,
        count,
      })

    expect(await spend('read', 'a')).toMatchObject({ allowed: true })
    expect(await spend('read', 'b')).toMatchObject({ allowed: true })
    expect(await spend('write', 'a')).toMatchObject({ allowed: true })
    expect(await spend('read', 'a')).toMatchObject({ allowed: false })
  })

  it('says when the window turns over, never zero seconds', async () => {
    const count = countingCounter()
    const at = (now: number) =>
      consumeRateToken({
        bucket: 'read',
        subject: 'a',
        limit: 10,
        windowMs: MINUTE,
        now,
        count,
      })

    expect((await at(0)).resetSeconds).toBe(60)
    expect((await at(30_000)).resetSeconds).toBe(30)
    expect((await at(MINUTE - 1)).resetSeconds).toBe(1)
  })

  it('spends nothing and allows everything when the budget is off', async () => {
    const count = countingCounter()

    expect(
      await consumeRateToken({
        bucket: 'read',
        subject: 'a',
        limit: 0,
        windowMs: MINUTE,
        now: 0,
        count,
      }),
    ).toMatchObject({ allowed: true, counted: false, remaining: 0 })
    expect(count.keys()).toEqual([])
  })

  it('fails open when the counter cannot answer', async () => {
    expect(
      await consumeRateToken({
        bucket: 'read',
        subject: 'a',
        limit: 1,
        windowMs: MINUTE,
        now: 0,
        count: () => Promise.resolve(null),
      }),
    ).toMatchObject({ allowed: true, counted: false, remaining: 1 })
  })

  it('says a counter answered when one did', async () => {
    expect(
      await consumeRateToken({
        bucket: 'read',
        subject: 'a',
        limit: 2,
        windowMs: MINUTE,
        now: 0,
        count: countingCounter(),
      }),
    ).toMatchObject({ allowed: true, counted: true, remaining: 1 })
  })

  it('keys the environment apart from production, like every other key', async () => {
    vi.stubEnv('DEPLOY_ENV', 'preview')
    const count = countingCounter()
    await consumeRateToken({
      bucket: 'read',
      subject: 'a',
      limit: 1,
      windowMs: MINUTE,
      now: 0,
      count,
    })

    expect(count.keys()).toEqual(['preview:ratelimit:read:a:0'])
  })
})

describe('redisRateCounter', () => {
  it('answers null when there is no redis to count in', async () => {
    vi.stubEnv('REDIS_URL', '')

    expect(await redisRateCounter('ratelimit:read:a:0', MINUTE)).toBeNull()
  })

  it('increments the key and gives it a ttl', async () => {
    const redis = new FakeRedis()
    const counter = async (key: string, ttlMs: number) =>
      countFromReplies(await redis.multi().incr(key).pExpire(key, ttlMs).exec())

    expect(await counter('k', MINUTE)).toBe(1)
    expect(await counter('k', MINUTE)).toBe(2)
    expect(redis.ttlOf('k')).toBe(MINUTE)
  })
})

describe('countFromReplies', () => {
  it('reads the INCR reply, which is the first', () => {
    expect(countFromReplies([7, true])).toBe(7)
  })

  it('answers null for a reply that is not a number', () => {
    expect(countFromReplies([])).toBeNull()
    expect(countFromReplies(['nope', true])).toBeNull()
  })
})
