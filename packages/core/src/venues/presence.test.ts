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

// The store is Postgres, and these read it back — so the suite needs a real
// one, with the horizon widened past the fixture dates (this suite is about
// presence resolution, not retention).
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

describe('loadVenueIdentity', () => {
  // A populated store throughout: this read carries the venue page's
  // freshness check, and an *empty* store is what makes that check pay for an
  // inline backfill sweep (see ensureFresh). Every case here is about the
  // identity verdict, not about a cold start.
  const OTHER = 'did:plc:other'

  beforeEach(async () => {
    await upsertEvents([event(OTHER, 'seed')])
  })

  it('reports the URIs the known-venue verdict was decided from', async () => {
    // The venue page needs both, and reads them together so the order index
    // is not scanned once per question (VEN-862).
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
    // venueTitle returns a claimed name first, so the event-derived name
    // behind it is unreachable — reading the index and up to the cap's worth
    // of payloads to compute it would be pure waste (VEN-862).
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
    // A claim carrying only a link does not title the page, so the
    // event-derived name is reachable and has to be decided.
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
    // The seeded repo's events must not make this one known — the verdict is
    // narrowed by DID, not "the store has anything".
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
    // A repo with indexed events is *known*, which is what the follow gate
    // asks; it is not a claim about who is publishing them, which is what
    // the tick says. The two predicates must not converge.
    expect(await knownVenueDids(['did:plc:publisher'])).toEqual(
      new Set(['did:plc:publisher']),
    )
  })

  it('reports a claim made under no name as claimed-but-nameless', async () => {
    // A presence record of a url alone is a valid claim. venueLine reads the
    // null as "no line of its own, so no tick" — but the DID is still
    // present, so callers can tell it apart from an unclaimed repo.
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
