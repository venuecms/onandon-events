import { beforeEach, describe, expect, it } from 'vitest'
import { setVenuePresence } from '#/lib/events/store'
import { VENUE_PROFILE_COLLECTION } from './types'
import { isKnownVenue, knownVenueDids, loadVenuePresence } from './presence'

const DID = 'did:plc:venue'

beforeEach(() => {
  // Reset the store module's globalThis-backed memory store between tests.
  delete (globalThis as Record<string, unknown>)[
    '__venue_events_memory_store__'
  ]
})

describe('loadVenuePresence', () => {
  it('returns null for a venue that never claimed', async () => {
    expect(await loadVenuePresence(DID)).toBeNull()
  })

  it('parses a mirrored presence record', async () => {
    await setVenuePresence(
      DID,
      JSON.stringify({
        $type: VENUE_PROFILE_COLLECTION,
        name: 'OHM',
        url: 'https://ohm.berlin',
        createdAt: '2026-10-03T00:00:00.000Z',
      }),
    )
    expect(await loadVenuePresence(DID)).toEqual({
      name: 'OHM',
      url: 'https://ohm.berlin',
    })
  })

  it('treats field-less and unparseable mirror values as no presence', async () => {
    // The same predicate the venue page uses — a mirrored record whose
    // fields were all dropped must not count as a claimed venue anywhere.
    await setVenuePresence(
      DID,
      JSON.stringify({
        $type: VENUE_PROFILE_COLLECTION,
        createdAt: '2026-10-03T00:00:00.000Z',
      }),
    )
    expect(await loadVenuePresence(DID)).toBeNull()

    await setVenuePresence(DID, 'not json {')
    expect(await loadVenuePresence(DID)).toBeNull()
  })
})

describe('knownVenueDids', () => {
  it('settles presence-claimed DIDs without touching the event index', async () => {
    await setVenuePresence(
      DID,
      JSON.stringify({
        $type: VENUE_PROFILE_COLLECTION,
        name: 'OHM',
        createdAt: '2026-10-03T00:00:00.000Z',
      }),
    )
    // Duplicates collapse; the claimed DID is known with no residue left to
    // scan the index for, and the single-DID predicate rides the same body.
    expect(await knownVenueDids([DID, DID])).toEqual(new Set([DID]))
    expect(await isKnownVenue(DID)).toBe(true)
  })
})
