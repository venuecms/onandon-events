import type { listAllRecords } from '@onandon/events-core/events/backfill'
import type { CardEvent, VenueEvent } from '@onandon/events-core/events/types'

// Bookmarks match events by (did, rkey), so a fixture inventing its own URIs selects nothing and passes vacuously.

export const DID = 'did:plc:subscriber'
export const PDS = 'https://pds.example'

export const VENUE_DID = 'did:plc:venue'
export const EVENT_COLLECTION = 'community.lexicon.calendar.event'

// Relative to now: the RSS feed drops anything finished.
export function upcoming(daysOut = 7): string {
  return new Date(Date.now() + daysOut * 86_400_000).toISOString()
}

export function eventUri(rkey: string, did: string = VENUE_DID): string {
  return `at://${did}/${EVENT_COLLECTION}/${rkey}`
}

export function storedEvent(overrides: Partial<VenueEvent> = {}): VenueEvent {
  const rkey = overrides.rkey ?? 'r1'
  const did = overrides.did ?? VENUE_DID
  return {
    uri: eventUri(rkey, did),
    did,
    rkey,
    name: 'Test Event',
    createdAt: '2026-07-01T10:00:00.000Z',
    startsAt: upcoming(),
    locations: [],
    uris: [],
    tags: [],
    source: 'atproto',
    ...overrides,
  }
}

export function cardEvent(overrides: Partial<CardEvent> = {}): CardEvent {
  const rkey = overrides.rkey ?? 'r1'
  const did = overrides.did ?? VENUE_DID
  return {
    uri: eventUri(rkey, did),
    did,
    rkey,
    name: 'Test Event',
    createdAt: '2026-07-01T10:00:00.000Z',
    startsAt: upcoming(),
    locations: [],
    tags: [],
    source: 'atproto',
    ...overrides,
  }
}

export function subjectRecords(
  subjects: string[],
): Array<{ uri: string; value: Record<string, unknown> }> {
  return subjects.map((subject, i) => ({
    uri: `at://${DID}/collection/rec${i}`,
    value: { subject },
  }))
}

/** `failed` is how a walk reports a partial read, which both routes answer with a 502. */
export function listRecordsReturning(
  records: Array<{ uri: string; value: Record<string, unknown> }>,
  failed = false,
): typeof listAllRecords {
  return async () => ({ records, failed })
}

/** A `listAllRecords` that answers per collection, for the feed's two walks. */
export function listRecordsPerCollection(
  byCollection: Record<
    string,
    {
      records: Array<{ uri: string; value: Record<string, unknown> }>
      failed?: boolean
    }
  >,
): typeof listAllRecords {
  return async (_pds, _did, collection) => {
    const answer = byCollection[collection] ?? { records: [] }
    return { records: answer.records, failed: answer.failed ?? false }
  }
}
