import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../app.ts'
import { DID, PDS, listRecordsReturning } from './subscriptions.fixtures.ts'
import type { SessionReaders } from '../middleware/session.ts'

// `/api/calendar.ics` and `/api/feed.xml` are the first routes here to answer
// `public, s-maxage=300`, and they set that header themselves because the
// value is a decision about the store rather than a constant — which means
// they do not carry `publicCache()`, and do not get its refusal to put CDN
// headers on an answer that read the viewer's session.
//
// So the half of that guarantee which actually matters is asserted directly:
// a DID is all these routes take, and an answer one viewer's cookie could
// change is one the CDN would hand to the next viewer.

function readers() {
  return {
    readSession: vi.fn<SessionReaders['readSession']>(async () => ({
      value: null,
    })),
    readAppSessionUser: vi.fn<SessionReaders['readAppSessionUser']>(
      async () => null,
    ),
  }
}

const SUBSCRIPTION_ROUTES = [
  `/api/calendar.ics?did=${DID}`,
  `/api/feed.xml?did=${DID}`,
]

/** An account with no records, so neither route reaches a store. */
const EMPTY = {
  calendar: {
    resolvePdsFn: async () => PDS,
    listRecordsFn: listRecordsReturning([]),
    ensureFreshFn: async () => {},
    loadEventsFn: async () => [],
  },
  feed: {
    resolvePdsFn: async () => PDS,
    listRecordsFn: listRecordsReturning([]),
    ensureFreshFn: async () => {},
    loadCardsByUrisFn: async () => [],
    loadCardsByDidsFn: async () => [],
    loadEventsFn: async () => [],
    claimedNamesFn: async () => new Map<string, string | null>(),
  },
}

describe('the publicly cached subscription routes', () => {
  for (const path of SUBSCRIPTION_ROUTES) {
    it(`${path.split('?')[0]} never reads the viewer's session`, async () => {
      const session = readers()

      const response = await createApp({ session, ...EMPTY }).request(path, {
        headers: { cookie: 'atoll_sid=abc' },
      })

      expect(response.status).toBe(200)
      expect(session.readSession).not.toHaveBeenCalled()
      expect(session.readAppSessionUser).not.toHaveBeenCalled()
    })

    it(`${path.split('?')[0]} sets no cookie on an answer the CDN may keep`, async () => {
      const response = await createApp(EMPTY).request(path)

      expect(response.headers.get('cache-control')).toContain('s-maxage')
      expect(response.headers.get('set-cookie')).toBeNull()
    })
  }
})
