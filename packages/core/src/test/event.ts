import { atUri } from '../events/parse.ts'
import type { VenueEvent } from '../events/types.ts'

// The one VenueEvent factory for store/db tests: a minimal valid event whose
// uri is derived from (did, collection, rkey) by the same atUri production
// keys on, so a fixture can never carry a uri its own identity fields
// disagree with. Suites with richer defaults wrap it rather than restating
// the base shape — one definition to grow when the event type does.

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
