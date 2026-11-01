import { afterEach, describe, expect, it, vi } from 'vitest'
import { parityHandler } from './ops'
import type { Gap, ParityReport } from './parity'

// The HTTP face of the store comparison (VEN-972): these pin the guard and
// response contract of /api/store/parity — who may call, which verdict maps
// to which status, what a failure may disclose — with the store runner
// injected, since the gate itself is already pinned by parity.test.ts
// against real stores.

afterEach(() => {
  vi.restoreAllMocks()
})

const gap = (): Gap => ({ count: 0, sample: [] })

function fakeReport(safeToCutOver: boolean): ParityReport {
  return {
    nowMs: 0,
    cutoffMs: 0,
    generation: 2,
    events: {
      redisKeys: 3,
      redisIndexed: 3,
      pgRows: 3,
      matched: 3,
      missing: gap(),
      behindHorizon: gap(),
      clockDivergence: gap(),
      unparseable: gap(),
      pgOnly: gap(),
    },
    extras: {
      redisKeys: 0,
      legacyUriKeys: 0,
      pgRows: 0,
      matched: 0,
      missing: gap(),
      orphanNoPgEvent: gap(),
      pgOnly: gap(),
    },
    presence: {
      redisFields: 0,
      pgRows: 0,
      redisOnly: gap(),
      pgOnly: gap(),
    },
    repos: { redisKnown: 1, pgRows: 1, pgStamped: 1 },
    residual: {},
    safeToCutOver,
  }
}

const get = (url: string, headers?: Record<string, string>) =>
  new Request(url, { headers })

describe('parityHandler', () => {
  const safeParity = {
    parity: async () => fakeReport(true),
  }

  it('refuses to serve when no token is configured — fresh deploys fail closed', async () => {
    const parity = vi.fn(async () => fakeReport(true))
    const handler = parityHandler({ parity, token: () => undefined })
    const res = await handler(get('https://x/api/store/parity'))
    expect(res.status).toBe(503)
    expect(parity).not.toHaveBeenCalled()
  })

  it('treats an empty configured token as absent', async () => {
    const handler = parityHandler({ ...safeParity, token: () => '' })
    const res = await handler(get('https://x/api/store/parity?token='))
    expect(res.status).toBe(503)
  })

  it('accepts the token as a Bearer header or a query param, nothing else', async () => {
    const handler = parityHandler({ ...safeParity, token: () => 's3cret' })
    const status = async (url: string, headers?: Record<string, string>) =>
      (await handler(get(url, headers))).status

    expect(await status('https://x/api/store/parity')).toBe(401)
    expect(
      await status('https://x/api/store/parity', {
        authorization: 'Bearer wrong',
      }),
    ).toBe(401)
    expect(await status('https://x/api/store/parity?token=nope')).toBe(401)
    expect(
      await status('https://x/api/store/parity', {
        authorization: 'Bearer s3cret',
      }),
    ).toBe(200)
    // RFC 7235: the auth scheme is case-insensitive (iOS Shortcuts lowercases).
    expect(
      await status('https://x/api/store/parity', {
        authorization: 'bearer s3cret',
      }),
    ).toBe(200)
    expect(await status('https://x/api/store/parity?token=s3cret')).toBe(200)
  })

  it('serves the full report, 200 when SAFE, never cacheable', async () => {
    const handler = parityHandler({ ...safeParity, token: () => 's3cret' })
    const res = await handler(get('https://x/api/store/parity?token=s3cret'))
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = (await res.json()) as ParityReport
    expect(body.safeToCutOver).toBe(true)
    expect(body.events.redisKeys).toBe(3)
  })

  it('answers 409 with the full report when the gate blocks', async () => {
    const handler = parityHandler({
      parity: async () => fakeReport(false),
      token: () => 's3cret',
    })
    const res = await handler(get('https://x/api/store/parity?token=s3cret'))
    expect(res.status).toBe(409)
    const body = (await res.json()) as ParityReport
    expect(body.safeToCutOver).toBe(false)
  })

  it('maps a store failure to an opaque 500', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const handler = parityHandler({
      parity: async () => {
        throw new Error('ECONNREFUSED redis://internal-host:6379')
      },
      token: () => 's3cret',
    })
    const res = await handler(get('https://x/api/store/parity?token=s3cret'))
    expect(res.status).toBe(500)
    const body = (await res.json()) as { error: string }
    expect(body.error).not.toContain('internal-host')
    expect(spy).toHaveBeenCalled()
  })
})
