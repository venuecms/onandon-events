import { Hono } from 'hono'
import { describe, expect, it, vi } from 'vitest'
import { sessionMiddleware } from './session.ts'
import type { AtprotoSession } from '@onandon-events/core/atproto/session'
import type { SessionReaders } from './session.ts'
import type { ApiEnv } from '../types.ts'

const VIEWER = { did: 'did:plc:viewer' } as AtprotoSession

function readers(overrides: Partial<SessionReaders> = {}): SessionReaders {
  return {
    readSession: vi.fn(async () => ({ value: VIEWER })),
    readAppSessionUser: vi.fn(async () => ({
      did: VIEWER.did,
      handle: 'v.example',
    })),
    ...overrides,
  }
}

function appWith(deps: SessionReaders) {
  return new Hono<ApiEnv>().use(sessionMiddleware(deps))
}

describe('sessionMiddleware', () => {
  it('puts the viewer on c.var for a handler that asks', async () => {
    const app = appWith(readers())
    app.get('/', async (c) => c.json({ did: (await c.var.viewer())?.did }))

    expect(await (await app.request('/')).json()).toEqual({ did: VIEWER.did })
  })

  it('does not read the session for a handler that never asks', async () => {
    const deps = readers()
    const app = appWith(deps)
    app.get('/', (c) => c.text('public'))

    await app.request('/')

    expect(deps.readSession).not.toHaveBeenCalled()
    expect(deps.readAppSessionUser).not.toHaveBeenCalled()
  })

  it('reads the session once however often a handler asks', async () => {
    const deps = readers()
    const app = appWith(deps)
    app.get('/', async (c) => {
      await Promise.all([c.var.viewer(), c.var.viewer(), c.var.viewer()])
      return c.text('ok')
    })

    await app.request('/')

    expect(deps.readSession).toHaveBeenCalledTimes(1)
  })

  it('answers null for an anonymous request rather than throwing', async () => {
    const app = appWith(readers({ readSession: async () => ({ value: null }) }))
    app.get('/', async (c) => c.json({ viewer: await c.var.viewer() }))

    const response = await app.request('/')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ viewer: null })
  })

  // A broken session store must not 500 a page; the viewer just reads as
  // signed out until it recovers.
  it('answers null when the session store throws, and says so in the log', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const app = appWith(
      readers({
        readSession: async () => {
          throw new Error('redis unreachable')
        },
      }),
    )
    app.get('/', async (c) => c.json({ viewer: await c.var.viewer() }))

    const response = await app.request('/')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ viewer: null })
    expect(error).toHaveBeenCalled()
  })

  // Core clears `atoll_sid` when the atproto grant is provably gone; a caller
  // that drops the header leaves the browser re-presenting a dead sid.
  it('applies the Set-Cookie core hands back', async () => {
    const app = appWith(
      readers({
        readSession: async () => ({
          value: null,
          setCookie: 'atoll_sid=; Max-Age=0',
        }),
      }),
    )
    app.get('/', async (c) => {
      await c.var.viewer()
      return c.text('ok')
    })

    expect((await app.request('/')).headers.get('set-cookie')).toBe(
      'atoll_sid=; Max-Age=0',
    )
  })

  // A handler may start the lookup beside another read and never await it —
  // or simply forget. The teardown cookie must survive either.
  it('applies the Set-Cookie even when the handler never awaited the read', async () => {
    const app = appWith(
      readers({
        readSession: async () => ({
          value: null,
          setCookie: 'atoll_sid=; Max-Age=0',
        }),
      }),
    )
    app.get('/', (c) => {
      void c.var.viewer()
      return c.text('ok')
    })

    expect((await app.request('/')).headers.get('set-cookie')).toBe(
      'atoll_sid=; Max-Age=0',
    )
  })

  it('writes no cookie for a request that never read the session', async () => {
    const app = appWith(
      readers({
        readSession: async () => ({
          value: null,
          setCookie: 'atoll_sid=; Max-Age=0',
        }),
      }),
    )
    app.get('/', (c) => c.text('ok'))

    expect((await app.request('/')).headers.get('set-cookie')).toBeNull()
  })

  it('reports whether the session was read, for the cache policy', async () => {
    const app = appWith(readers())
    const seen: Array<boolean> = []
    app.get('/public', (c) => {
      seen.push(c.var.sessionRead())
      return c.text('ok')
    })
    app.get('/private', async (c) => {
      await c.var.viewerUser()
      seen.push(c.var.sessionRead())
      return c.text('ok')
    })

    await app.request('/public')
    await app.request('/private')

    expect(seen).toEqual([false, true])
  })
})
