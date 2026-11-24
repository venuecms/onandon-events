import { describe, expect, it, vi } from 'vitest'
import { BOOKMARK_COLLECTION } from '@onandon-events/contracts/primitives'
import { makeTestEvent } from '@onandon-events/core/test/event'
import { usePgStore } from '@onandon-events/core/test/store-fixture'
import { upsertEvents } from '@onandon-events/core/events/store'
import { createApp } from '../app.ts'
import { VIEWER_DID, VIEWER_USER, get } from './session-fixture.ts'
import type {
  AtprotoSession,
  ListedRecord,
} from '@onandon-events/core/atproto/session'

// The one route driven end to end: the real store, the real composition, the
// real middleware, and a viewer whose repo is a fixture rather than a mock of
// the reader in front of it. What the sibling suite asserts about the HTTP
// contract it asserts against stubs; this is the case that would catch the two
// halves having been wired to different things.

const VENUE = 'did:plc:venue'

function bookmarkOf(uri: string): ListedRecord {
  return {
    uri: `at://${VIEWER_DID}/${BOOKMARK_COLLECTION}/1`,
    cid: 'bafy',
    value: { subject: uri, createdAt: '2026-10-01T00:00:00.000Z' },
  }
}

function viewerWithBookmarks(records: ListedRecord[]): AtprotoSession {
  return {
    did: VIEWER_DID,
    createRecord: vi.fn(),
    putRecord: vi.fn(),
    deleteRecord: vi.fn(),
    listRecords: async ({ collection }) =>
      collection === BOOKMARK_COLLECTION ? { records } : { records: [] },
    uploadBlob: vi.fn(),
  }
}

function appFor(session: AtprotoSession | null) {
  return createApp({
    session: {
      readSession: async () => ({ value: session }),
      readAppSessionUser: async () => (session ? VIEWER_USER : null),
    },
  })
}

describe('GET /v1/saved against a seeded store', () => {
  usePgStore({ maxAgeDays: 3650 })

  it('answers with the events the viewer bookmarked', async () => {
    const event = makeTestEvent(VENUE, 'show-1', {
      name: 'Fylkingen: tape night',
      startsAt: '2099-01-01T19:00:00.000Z',
    })
    await upsertEvents([event])

    const response = await appFor(
      viewerWithBookmarks([bookmarkOf(event.uri)]),
    ).request(get('/v1/saved'))

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      signedIn: true,
      did: VIEWER_DID,
      unavailable: 0,
      complete: true,
      degraded: false,
      items: [{ did: VENUE, rkey: 'show-1', name: 'Fylkingen: tape night' }],
    })
  })

  // A bookmark of an event the store cannot produce is counted, not dropped
  // silently: the page says "every event you've saved" and has to stop
  // claiming that when it is short.
  it('counts a bookmark the store cannot resolve', async () => {
    const response = await appFor(
      viewerWithBookmarks([
        bookmarkOf(`at://${VENUE}/community.lexicon.calendar.event/gone`),
      ]),
    ).request(get('/v1/saved'))

    expect(await response.json()).toMatchObject({
      signedIn: true,
      items: [],
      unavailable: 1,
      degraded: false,
    })
  })

  it('answers an empty signed-out list rather than 401', async () => {
    const response = await appFor(null).request(get('/v1/saved'))

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      signedIn: false,
      items: [],
      degraded: false,
    })
  })

  // The distinction the throwing session reader exists for: an unreadable
  // session store is `degraded`, not signed out. The first renders "we
  // couldn't load your saved events", the second renders "sign in".
  it('answers degraded when the session store will not answer', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const app = createApp({
      session: {
        readSession: () => Promise.reject(new Error('redis unreachable')),
        readAppSessionUser: async () => null,
      },
    })

    const response = await app.request(get('/v1/saved'))

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      signedIn: false,
      items: [],
      degraded: true,
    })
    error.mockRestore()
  })

  it('never lets any of those answers be cached', async () => {
    const response = await appFor(viewerWithBookmarks([])).request(
      get('/v1/saved'),
    )

    expect(response.headers.get('cache-control')).toBe('no-store')
  })
})
