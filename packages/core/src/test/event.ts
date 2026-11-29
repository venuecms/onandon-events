import { atUri } from '../events/parse.ts'
import type { VenueEvent } from '../events/types.ts'

export const TEST_EVENT_COLLECTION = 'community.lexicon.calendar.event'

export function makeTestEvent(
  did: string,
  rkey: string,
  overrides: Partial<VenueEvent> = {},
): VenueEvent {
  return {
    uri: atUri(did, TEST_EVENT_COLLECTION, rkey),
    did,
    rkey,
    name: 'Untitled',
    createdAt: '2026-10-01T00:00:00.000Z',
    locations: [],
    uris: [],
    tags: [],
    source: 'atproto',
    ...overrides,
  }
}
