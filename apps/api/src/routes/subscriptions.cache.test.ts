import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../app.ts'
import { DID, PDS, listRecordsReturning } from './subscriptions.fixtures.ts'
import type { SessionReaders } from '../middleware/session.ts'

// These set their own CDN header rather than carry `publicCache()`, so its session check is asserted here directly.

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
