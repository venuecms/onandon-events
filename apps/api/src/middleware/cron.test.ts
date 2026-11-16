import { Hono } from 'hono'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { errorHandler } from '../errors.ts'
import { requireCronSecret } from './cron.ts'
import type { ApiEnv } from '../types.ts'

function app() {
  const instance = new Hono<ApiEnv>()
  instance.onError(errorHandler)
  instance.get('/cron/replay', requireCronSecret(), (c) => c.text('replayed'))
  return instance
}

function get(headers: Record<string, string> = {}) {
  return app().request('/cron/replay', { headers })
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('requireCronSecret', () => {
  it('accepts the configured bearer token', async () => {
    vi.stubEnv('CRON_SECRET', 'sssh')

    expect((await get({ authorization: 'Bearer sssh' })).status).toBe(200)
  })

  it('rejects a wrong token', async () => {
    vi.stubEnv('CRON_SECRET', 'sssh')

    const response = await get({ authorization: 'Bearer nope' })

    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({ code: 'unauthorized' })
  })

  it('rejects a request carrying no authorization at all', async () => {
    vi.stubEnv('CRON_SECRET', 'sssh')

    expect((await get()).status).toBe(401)
  })

  // Parity with the route this replaces, which is what lets a dev box trigger
  // a replay by hand — and a hole on a deployment, hence the warning.
  //
  // Re-imported, because the "warn once" flag is module state: asserting it
  // against the module this file already loaded would pass or fail on whether
  // some earlier test had tripped it.
  it('leaves the route open when no secret is configured, and says so', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubEnv('CRON_SECRET', '')
    vi.resetModules()
    const fresh = await import('./cron.ts')

    const instance = new Hono<ApiEnv>()
    instance.get('/cron/replay', fresh.requireCronSecret(), (c) => c.text('ok'))

    expect((await instance.request('/cron/replay')).status).toBe(200)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('CRON_SECRET'))
  })
})
