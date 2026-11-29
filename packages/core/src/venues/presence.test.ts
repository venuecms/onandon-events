import { beforeEach, describe, expect, it } from 'vitest'
import { setVenuePresence, upsertEvents } from '../events/store.ts'
import { usePgStore } from '../test/store-fixture.ts'
import { VENUE_PROFILE_COLLECTION } from './types.ts'
import {
  claimedVenueNames,
  isKnownVenue,
  knownVenueDids,
  loadVenueIdentity,
  loadVenuePresence,
} from './presence.ts'
import type { VenueEvent } from '../events/types.ts'

const DID = 'did:plc:venue'

function event(did: string, rkey: string): VenueEvent {
  return {
    uri: `at://${did}/community.lexicon.calendar.event/${rkey}`,
    did,
    rkey,
    name: 'Show',
    createdAt: '2026-10-01T00:00:00.000Z',
    locations: [],
    uris: [],
    tags: [],
    source: 'atproto',
  }
}

usePgStore({ maxAgeDays: 36_500 })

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
    expect(await knownVenueDids([DID, DID])).toEqual(new Set([DID]))
    expect(await isKnownVenue(DID)).toBe(true)
  })
})

describe('loadVenueIdentity', () => {
  const OTHER = 'did:plc:other'

  beforeEach(async () => {
    await upsertEvents([event(OTHER, 'seed')])
  })

  it('reports the URIs the known-venue verdict was decided from', async () => {
    await upsertEvents([event(DID, 'a'), event(DID, 'b')])
    expect(await loadVenueIdentity(DID)).toEqual({
      presence: null,
      uris: [
        `at://${DID}/community.lexicon.calendar.event/a`,
        `at://${DID}/community.lexicon.calendar.event/b`,
      ],
      known: true,
    })
  })

  it('knows a venue that claimed a presence but published nothing', async () => {
    await setVenuePresence(
      DID,
      JSON.stringify({
        $type: VENUE_PROFILE_COLLECTION,
        name: 'OHM',
        createdAt: '2026-10-03T00:00:00.000Z',
      }),
    )
    expect(await loadVenueIdentity(DID)).toEqual({
      presence: { name: 'OHM' },
      uris: [],
      known: true,
    })
  })

  it('settles a claimed name without reading the event index', async () => {
    await upsertEvents([event(DID, 'a'), event(DID, 'b')])
    await setVenuePresence(
      DID,
      JSON.stringify({
        $type: VENUE_PROFILE_COLLECTION,
        name: 'OHM',
        createdAt: '2026-10-03T00:00:00.000Z',
      }),
    )
    expect(await loadVenueIdentity(DID)).toEqual({
      presence: { name: 'OHM' },
      uris: [],
      known: true,
    })
  })

  it('still reads the index for a presence with no name', async () => {
    await upsertEvents([event(DID, 'a')])
    await setVenuePresence(
      DID,
      JSON.stringify({
        $type: VENUE_PROFILE_COLLECTION,
        url: 'https://ohm.berlin',
        createdAt: '2026-10-03T00:00:00.000Z',
      }),
    )
    expect(await loadVenueIdentity(DID)).toEqual({
      presence: { url: 'https://ohm.berlin' },
      uris: [`at://${DID}/community.lexicon.calendar.event/a`],
      known: true,
    })
  })

  it('knows nothing about a DID with neither', async () => {
    expect(await loadVenueIdentity(DID)).toEqual({
      presence: null,
      uris: [],
      known: false,
    })
  })
})

describe('claimedVenueNames', () => {
  it('answers only for repos that claimed, and carries the claimed name', async () => {
    await setVenuePresence(
      DID,
      JSON.stringify({
        $type: VENUE_PROFILE_COLLECTION,
        name: 'OHM',
        createdAt: '2026-10-03T00:00:00.000Z',
      }),
    )
    await upsertEvents([event('did:plc:publisher', 'a')])
    const claimed = await claimedVenueNames([
      DID,
      'did:plc:publisher',
      'did:plc:nobody',
    ])
    expect([...claimed]).toEqual([[DID, 'OHM']])
    expect(await knownVenueDids(['did:plc:publisher'])).toEqual(
      new Set(['did:plc:publisher']),
    )
  })

  it('reports a claim made under no name as claimed-but-nameless', async () => {
    await setVenuePresence(
      DID,
      JSON.stringify({
        $type: VENUE_PROFILE_COLLECTION,
        url: 'https://ohm.berlin',
        createdAt: '2026-10-03T00:00:00.000Z',
      }),
    )
    const claimed = await claimedVenueNames([DID])
    expect(claimed.has(DID)).toBe(true)
    expect(claimed.get(DID)).toBeNull()
  })

  it('treats an unparseable mirror value as no claim, like every other leg', async () => {
    await setVenuePresence(DID, 'not json')
    expect(await claimedVenueNames([DID])).toEqual(new Map())
  })

  it('reads nothing for an empty list', async () => {
    expect(await claimedVenueNames([])).toEqual(new Map())
  })
})
