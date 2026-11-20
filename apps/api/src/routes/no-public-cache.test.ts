import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { PublicCacheViolation, publicCache } from '../cache-policy.ts'
import { sessionMiddleware } from '../middleware/session.ts'
import type { ApiEnv } from '../types.ts'

// The invariant this whole surface exists under: a For You feed, a saved list
// or a viewer's RSVP held at a shared cache is one viewer's state served to
// another. apps/web kept it by never calling cache()/cachePublicly() in those
// server fns — a convention a new one could miss. Here it is assertions.
//
// The per-route half, that each answers `cache-control: no-store`, is in
// session-routes.test.ts, which drives them against stubbed readers.

const ROUTE_DIR = new URL('.', import.meta.url).pathname

// Three domains have a public half and a viewer half, and they are separate
// modules so the import check below stays a whole-file one: `-viewer.ts` is
// the half that may not be cached. oauth.ts reads no viewer but mints the
// cookie the rest of them read, which is the same state a shared cache would
// hand to the wrong person.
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

// The public reads and the infra routes, which carry their own cache-control,
// plus the helpers and fixtures that sit in this directory without answering
// anything.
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
  // Source-level, because a runtime check can only catch a route a test
  // actually requests: `publicCache()` on one nobody exercises would ship.
  // The import and not the word, so the paragraph in curation.ts explaining
  // why these routes may not have it does not read as having it.
  it('imports publicCache into none of its route modules', () => {
    const importsIt = /import\s*\{[^}]*\bpublicCache\b[^}]*\}/

    const offenders = SESSION_ROUTE_FILES.filter((file) =>
      importsIt.test(readFileSync(join(ROUTE_DIR, file), 'utf8')),
    )

    expect(offenders).toEqual([])
  })

  // So the list above cannot silently stop covering this directory — the
  // failure mode being a new session route that no assertion here reaches.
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
  // The enforcement itself, tripped the way one of these routes would trip it:
  // not a missing header, an error on the first request.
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

  // The same refusal for a route that reached the session some other way: the
  // cookie on the way out is session state by definition.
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
