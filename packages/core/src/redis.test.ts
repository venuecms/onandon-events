import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  environmentKey,
  failFastRedisClient,
  warmRedisClients,
} from './redis.ts'

describe('environmentKey', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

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

  it('prefers DEPLOY_ENV over what Vercel says', () => {
    vi.stubEnv('VERCEL_ENV', 'preview')
    vi.stubEnv('DEPLOY_ENV', 'production')
    expect(environmentKey('venue:v1')).toBe('venue:v1')
  })
})

describe('warmRedisClients', () => {
  // The kicked getters read the environment, and this suite must not dial a
  // developer's real redis.
  beforeEach(() => {
    vi.stubEnv('REDIS_URL', undefined)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('kicks only the clients it is asked for', () => {
    failFastRedisClient('warm-test')
    failFastRedisClient('warm-other')
    expect(warmRedisClients(['warm-test'])).toBe(1)
    expect(warmRedisClients(['warm-test', 'never-registered'])).toBe(1)
  })
})
