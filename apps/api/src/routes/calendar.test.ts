import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../app.ts'
import { PROBLEM_CONTENT_TYPE } from '../errors.ts'
import {
  DID,
  PDS,
  eventUri,
  listRecordsReturning,
  storedEvent,
  subjectRecords,
} from './subscriptions.fixtures.ts'
import type { AppOptions } from '../app.ts'
import type { CalendarDeps } from './calendar.ts'

function app(calendar: Partial<CalendarDeps> = {}, rest: AppOptions = {}) {
  return createApp({
    ...rest,
    calendar: {
      resolvePdsFn: async () => PDS,
      listRecordsFn: listRecordsReturning([]),
      ensureFreshFn: async () => {},
      loadEventsFn: async () => [],
      ...calendar,
    },
  })
}

function get(
  calendar: Partial<CalendarDeps> = {},
  query = `?did=${DID}`,
  rest: AppOptions = {},
) {
  return app(calendar, rest).request(`/api/calendar.ics${query}`)
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('GET /api/calendar.ics', () => {
  it('serves the saved events as an iCalendar document', async () => {
    const response = await get({
      listRecordsFn: listRecordsReturning(subjectRecords([eventUri('r1')])),
      loadEventsFn: async () => [storedEvent({ rkey: 'r1', name: 'Gig' })],
    })

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe(
      'text/calendar; charset=utf-8',
    )
    const body = await response.text()
    expect(body).toContain('BEGIN:VCALENDAR')
    expect(body).toContain('SUMMARY:Gig')
  })

  it('names the file after the product, for a viewer who saves it', async () => {
    const response = await get()

    expect(response.headers.get('content-disposition')).toBe(
      'inline; filename="on-on-events-saved.ics"',
    )
  })

  it('rejects a did that is not one, without reaching the network', async () => {
    const resolvePdsFn = vi.fn()

    const response = await get({ resolvePdsFn }, '?did=not-a-did')

    expect(response.status).toBe(400)
    expect(response.headers.get('content-type')).toContain(PROBLEM_CONTENT_TYPE)
    expect(await response.json()).toMatchObject({ code: 'validation_failed' })
    expect(resolvePdsFn).not.toHaveBeenCalled()
  })

  it('rejects a request with no did at all', async () => {
    expect((await get({}, '')).status).toBe(400)
  })

  it('trims a did a subscription URL padded with whitespace', async () => {
    const resolvePdsFn = vi.fn(async () => PDS)

    const response = await get({ resolvePdsFn }, `?did=%20${DID}%20`)

    expect(response.status).toBe(200)
    expect(resolvePdsFn).toHaveBeenCalledWith(DID, expect.anything())
  })

  it('answers 404 for a did no PDS can be resolved for', async () => {
    const response = await get({ resolvePdsFn: async () => null })

    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ code: 'not_found' })
  })

  // A calendar app keeps its last good copy on an error, but would silently
  // drop events from a truncated 200.
  it('answers 502 rather than a short calendar when the PDS read was partial', async () => {
    const response = await get({
      listRecordsFn: listRecordsReturning(
        subjectRecords([eventUri('r1')]),
        true,
      ),
    })

    expect(response.status).toBe(502)
    expect(await response.json()).toMatchObject({ code: 'upstream_partial' })
  })

  it('withholds nothing a 4xx caller needs, and nothing a 5xx caller does not', async () => {
    const problem = await (
      await get({
        listRecordsFn: listRecordsReturning([], true),
      })
    ).json()

    expect(problem).toMatchObject({ status: 502 })
    expect(problem).not.toHaveProperty('detail')
  })

  it('lets the CDN answer repeat polls', async () => {
    const response = await get({
      listRecordsFn: listRecordsReturning(subjectRecords([eventUri('r1')])),
      loadEventsFn: async () => [storedEvent({ rkey: 'r1' })],
    })

    expect(response.headers.get('cache-control')).toBe(
      'public, max-age=300, s-maxage=300',
    )
  })

  // Pinning an empty calendar built from a store that had not warmed up would
  // drop every event from a subscriber's app for the whole window.
  it('refuses to pin a calendar whose bookmarks all resolved to nothing', async () => {
    const response = await get({
      listRecordsFn: listRecordsReturning(subjectRecords([eventUri('r1')])),
      loadEventsFn: async () => [],
    })

    expect(response.headers.get('cache-control')).toBe('no-store')
  })

  it('pins an empty calendar for an account that saved nothing', async () => {
    const response = await get({ listRecordsFn: listRecordsReturning([]) })

    expect(response.headers.get('cache-control')).toBe(
      'public, max-age=300, s-maxage=300',
    )
  })

  it('reads the bookmark collection, not whatever the store happens to hold', async () => {
    const listRecordsFn = vi.fn(listRecordsReturning([]))

    await get({ listRecordsFn })

    expect(listRecordsFn).toHaveBeenCalledWith(
      PDS,
      DID,
      'community.lexicon.bookmarks.bookmark',
      expect.anything(),
    )
  })

  // The ingest sweep is what makes the rows worth reading; asking the store
  // first would answer from whatever happened to be there.
  it('refreshes the store before it reads the rows', async () => {
    const order: string[] = []

    await get({
      listRecordsFn: listRecordsReturning(subjectRecords([eventUri('r1')])),
      ensureFreshFn: async () => {
        order.push('fresh')
      },
      loadEventsFn: async () => {
        order.push('load')
        return []
      },
    })

    expect(order).toEqual(['fresh', 'load'])
  })

  it('spares the store a read when the account saved nothing', async () => {
    const loadEventsFn = vi.fn(async () => [])

    await get({ loadEventsFn })

    expect(loadEventsFn).not.toHaveBeenCalled()
  })

  // On the API's own origin a per-event URL built from the request would be a
  // dead link in every subscriber's calendar.
  it('points its event links at the front end, not at itself', async () => {
    vi.stubEnv('WEB_ORIGINS', 'https://onandon.example')

    const body = await (
      await get({
        listRecordsFn: listRecordsReturning(subjectRecords([eventUri('r1')])),
        loadEventsFn: async () => [storedEvent({ rkey: 'r1' })],
      })
    ).text()

    expect(body).toContain('https://onandon.example/events/')
    expect(body).not.toContain('http://localhost/events/')
  })
})
