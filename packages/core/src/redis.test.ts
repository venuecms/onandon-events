import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { environmentKey } from './redis.ts'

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
