import { afterEach, describe, expect, it, vi } from 'vitest'
import { environmentKey } from './redis.ts'

describe('environmentKey', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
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
})
