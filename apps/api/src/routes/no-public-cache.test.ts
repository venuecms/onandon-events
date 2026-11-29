import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { PublicCacheViolation, publicCache } from '../cache-policy.ts'
import { sessionMiddleware } from '../middleware/session.ts'
import type { ApiEnv } from '../types.ts'

const ROUTE_DIR = new URL('.', import.meta.url).pathname

// `-viewer.ts` is each domain's uncacheable half. oauth.ts reads no viewer but mints the cookie the rest read.
const SESSION_ROUTE_FILES = [
  'activity.ts',
  'auth.ts',
  'curation.ts',
  'events-viewer.ts',
  'map-viewer.ts',
  'oauth.ts',
  'onboarding-viewer.ts',
  'rsvp.ts',
  'venues-viewer.ts',
]

const NOT_A_SESSION_ROUTE = [
  'calendar.ts',
  'cron.ts',
  'events.ts',
  'feed.ts',
  'health.ts',
  'map.ts',
  'media.ts',
  'onboarding.ts',
  'origin.ts',
  'session-fixture.ts',
  'subscriptions.fixtures.ts',
  'venues.ts',
  'viewer-route.ts',
]

describe('the session surface carries no public cache policy', () => {
  // The import, not the word, which curation.ts names in a comment.
  it('imports publicCache into none of its route modules', () => {
    const importsIt = /import\s*\{[^}]*\bpublicCache\b[^}]*\}/

    const offenders = SESSION_ROUTE_FILES.filter((file) =>
      importsIt.test(readFileSync(join(ROUTE_DIR, file), 'utf8')),
    )

    expect(offenders).toEqual([])
  })

  it('lists every route module in this directory', () => {
    const present = readdirSync(ROUTE_DIR).filter(
      (file) =>
        file.endsWith('.ts') &&
        !file.endsWith('.test.ts') &&
        !NOT_A_SESSION_ROUTE.includes(file),
    )

    expect(present.sort()).toEqual(SESSION_ROUTE_FILES)
  })
})

describe('publicCache on a session-reading route', () => {
  it('throws rather than quietly skipping the headers', async () => {
    let raised: unknown
    const app = new Hono<ApiEnv>()
      .onError((error, c) => {
        raised = error
        return c.text('', 500)
      })
      .use(
        sessionMiddleware({
          readSession: async () => ({ value: null }),
          readAppSessionUser: async () => null,
        }),
      )
      .get('/v1/saved', publicCache(), async (c) => {
        await c.var.viewerOrThrow()
        return c.json({ items: [] })
      })

    await app.request('http://api.test/v1/saved')

    expect(raised).toBeInstanceOf(PublicCacheViolation)
  })

  it('throws for a response that sets a cookie', async () => {
    let raised: unknown
    const app = new Hono<ApiEnv>()
      .onError((error, c) => {
        raised = error
        return c.text('', 500)
      })
      .use(
        sessionMiddleware({
          readSession: async () => ({ value: null }),
          readAppSessionUser: async () => null,
        }),
      )
      .get('/v1/public', publicCache(), (c) => {
        c.header('set-cookie', 'atoll_sid=; Max-Age=0')
        return c.json({ ok: true })
      })

    await app.request('http://api.test/v1/public')

    expect(raised).toBeInstanceOf(PublicCacheViolation)
  })
})
