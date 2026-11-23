import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getDb } from '../db/client.ts'
import {
  loadEventUrisByDids,
  setVenuePresence,
  upsertEvents,
} from '../events/store.ts'
import { usePgStore } from '../test/store-fixture.ts'
import {
  LABEL_MEMO_SEAM_KEY,
  loadVenueLabel,
  loadVenueLabels,
  venueEventIdentities,
  venueEventNames,
} from './label.ts'
import { VENUE_NAME_SCAN_CAP, VENUE_PROFILE_COLLECTION } from './types.ts'
import type { ActorProfile } from './types.ts'
import type { VenueEvent } from '../events/types.ts'

const DID = 'did:plc:publisher'

function makeEvent(venue?: string): VenueEvent {
  return {
    uri: `at://${DID}/community.lexicon.calendar.event/${venue ?? 'none'}`,
    did: DID,
    rkey: venue ?? 'none',
    name: 'Show',
    createdAt: '2026-10-01T00:00:00.000Z',
    locations: venue ? [{ name: venue }] : [],
    uris: [],
    tags: [],
    source: 'atproto',
  }
}

// The one store-backed seam the resolution order depends on: which URIs each
// repo published, faked off a list of events so a test still just says "this
// repo published these", and asserted on to pin the number of order-index
// reads a batch costs. The event bodies also go into the memory store,
// because the name derivation reads them for real — the URIs are what the
// gate and the name share, which is why there is one seam and not two.
async function deps(profile: ActorProfile | null, events: VenueEvent[]) {
  await upsertEvents(events)
  const byDid = new Map<string, string[]>()
  for (const e of events) byDid.set(e.did, [...(byDid.get(e.did) ?? []), e.uri])
  return {
    fetchProfile: vi.fn(async () => profile),
    loadEventUris: vi.fn(
      async (dids: string[]) =>
        new Map(dids.map((d) => [d, byDid.get(d) ?? []])),
    ),
  }
}

// The store is Postgres, so the fixtures need a real one; the horizon is
// widened past their dates because this suite is about label resolution, not
// retention. The label memo is process-global and has to go between tests
// either way.
usePgStore({ maxAgeDays: 36_500 })

beforeEach(() => {
  delete (globalThis as Record<string, unknown>)[LABEL_MEMO_SEAM_KEY]
})

describe('loadVenueLabel', () => {
  it('labels an aggregator by its own identity, not one of its events', async () => {
    // The VEN-844 case: one DID republishing several venues' events. The label
    // has to describe the DID, because that is where the link goes.
    const label = await loadVenueLabel(
      DID,
      await deps({ displayName: 'Chicago Shows', handle: 'chi.events' }, [
        makeEvent('Empty Bottle'),
        makeEvent('The Hideout'),
      ]),
    )
    expect(label).toBe('Chicago Shows')
  })

  it('uses the venue name a single-venue repo agrees on', async () => {
    const label = await loadVenueLabel(
      DID,
      await deps({ handle: 'ohm.berlin' }, [
        makeEvent('OHM'),
        { ...makeEvent('OHM'), rkey: 'b', uri: `at://${DID}/e/b` },
      ]),
    )
    expect(label).toBe('OHM')
  })

  it('falls back to the handle when the events name no single venue', async () => {
    const label = await loadVenueLabel(
      DID,
      await deps({ handle: 'chi.events' }, [
        makeEvent('Empty Bottle'),
        makeEvent('The Hideout'),
      ]),
    )
    expect(label).toBe('chi.events')
  })

  it('returns null when nothing but the DID identifies the repo', async () => {
    // A bare DID is an identifier, not a label — callers render their own
    // generic wording instead of a 32-character link.
    expect(
      await loadVenueLabel(DID, await deps(null, [makeEvent()])),
    ).toBeNull()
  })

  it('refuses to look up a DID this app knows nothing about', async () => {
    // No presence and no indexed events is the same gate fetchVenueProfile
    // applies: without it this would answer appview profile lookups for any
    // DID a caller cares to name.
    const collaborators = await deps({ displayName: 'Somebody' }, [])
    expect(await loadVenueLabel(DID, collaborators)).toBeNull()
    expect(collaborators.fetchProfile).not.toHaveBeenCalled()
  })

  it('settles a claimed name without an appview or index read', async () => {
    await setVenuePresence(
      DID,
      JSON.stringify({
        $type: VENUE_PROFILE_COLLECTION,
        name: 'OHM Berlin',
        createdAt: '2026-10-03T00:00:00.000Z',
      }),
    )
    const collaborators = await deps({ displayName: 'Chicago Shows' }, [
      makeEvent('Empty Bottle'),
    ])
    expect(await loadVenueLabel(DID, collaborators)).toBe('OHM Berlin')
    expect(collaborators.fetchProfile).not.toHaveBeenCalled()
    expect(collaborators.loadEventUris).not.toHaveBeenCalled()
  })

  it('still resolves when a claimed presence carries no name', async () => {
    await setVenuePresence(
      DID,
      JSON.stringify({
        $type: VENUE_PROFILE_COLLECTION,
        url: 'https://ohm.berlin',
        createdAt: '2026-10-03T00:00:00.000Z',
      }),
    )
    expect(
      await loadVenueLabel(DID, await deps({ displayName: 'OHM' }, [])),
    ).toBe('OHM')
  })

  it('memoises a resolution so a hover sweep resolves each publisher once', async () => {
    // The router preloads on hover, so without this a 24-card feed would fire
    // 24 appview requests and 24 index hauls.
    const collaborators = {
      ...(await deps({ handle: 'chi.events' }, [
        makeEvent('Empty Bottle'),
        makeEvent('The Hideout'),
      ])),
      nowMs: 1_000,
    }
    expect(await loadVenueLabel(DID, collaborators)).toBe('chi.events')
    expect(await loadVenueLabel(DID, collaborators)).toBe('chi.events')
    expect(collaborators.fetchProfile).toHaveBeenCalledTimes(1)
    expect(collaborators.loadEventUris).toHaveBeenCalledTimes(1)
  })

  it('memoises nulls, and re-resolves once the entry goes stale', async () => {
    const unknown = { ...(await deps(null, [])), nowMs: 1_000 }
    expect(await loadVenueLabel(DID, unknown)).toBeNull()
    expect(await loadVenueLabel(DID, unknown)).toBeNull()
    expect(unknown.loadEventUris).toHaveBeenCalledTimes(1)
    // Five minutes on, a venue that has since claimed a presence gets named.
    await setVenuePresence(
      DID,
      JSON.stringify({
        $type: VENUE_PROFILE_COLLECTION,
        name: 'OHM',
        createdAt: '2026-10-03T00:00:00.000Z',
      }),
    )
    expect(await loadVenueLabel(DID, { ...unknown, nowMs: 301_001 })).toBe(
      'OHM',
    )
  })
})

describe('loadVenueLabels', () => {
  const OTHER = 'did:plc:other'

  function otherEvent(venue: string): VenueEvent {
    return { ...makeEvent(venue), did: OTHER, uri: `at://${OTHER}/e/${venue}` }
  }

  it('settles claimed names from presence and batches the rest through one profiles call', async () => {
    await setVenuePresence(
      DID,
      JSON.stringify({
        $type: VENUE_PROFILE_COLLECTION,
        name: 'OHM Berlin',
        createdAt: '2026-10-03T00:00:00.000Z',
      }),
    )
    const fetchProfiles = vi.fn(
      async () =>
        new Map<string, ActorProfile>([[OTHER, { handle: 'chi.events' }]]),
    )
    const collaborators = {
      ...(await deps(null, [
        otherEvent('Empty Bottle'),
        otherEvent('Hideout'),
      ])),
      fetchProfiles,
    }
    const labels = await loadVenueLabels([DID, OTHER, DID], collaborators)
    expect(labels.get(DID)).toBe('OHM Berlin')
    expect(labels.get(OTHER)).toBe('chi.events')
    // The claimed DID never reaches the profile fetch or the index read; the
    // rest go in one deduped batch, and the index is read once for both the
    // known-venue gate and the event-derived names.
    expect(fetchProfiles).toHaveBeenCalledTimes(1)
    expect(fetchProfiles).toHaveBeenCalledWith([OTHER])
    expect(collaborators.loadEventUris).toHaveBeenCalledTimes(1)
    // Capped: existence needs one URI and the name derivation gives up above
    // the cap, so an aggregator's whole list is never materialised.
    expect(collaborators.loadEventUris).toHaveBeenCalledWith([OTHER], {
      perDidLimit: VENUE_NAME_SCAN_CAP,
    })
  })

  it('shares the single-path memo and gates unknown DIDs without a profile fetch', async () => {
    const fetchProfiles = vi.fn(async () => new Map<string, ActorProfile>())
    const collaborators = { ...(await deps(null, [])), fetchProfiles }
    const first = await loadVenueLabels([DID], {
      ...collaborators,
      nowMs: 1_000,
    })
    // No presence, no events: gated to null, and getProfiles never fires.
    expect(first.get(DID)).toBeNull()
    expect(fetchProfiles).not.toHaveBeenCalled()
    // The null is memoised where loadVenueLabel will find it.
    expect(
      await loadVenueLabel(DID, { ...collaborators, nowMs: 2_000 }),
    ).toBeNull()
    expect(collaborators.loadEventUris).toHaveBeenCalledTimes(1)
  })
})

describe('venueEventNames', () => {
  // Deciding the name exactly means reading every event the repo published,
  // which for an aggregator is its whole history — the read VEN-862 took off
  // the venue page. Above the cap the repo names no single venue, which is
  // already the answer for an aggregator; deriving one from a sample would
  // title the page after whichever venue the sample happened to contain.
  function venueEvent(rkey: string, venue: string): VenueEvent {
    return {
      ...makeEvent(venue),
      rkey,
      uri: `at://${DID}/community.lexicon.calendar.event/${rkey}`,
    }
  }

  // Through the real order-index read, so the URIs the cap is applied to are
  // the ones the store actually holds.
  async function nameOf(did: string): Promise<string | null> {
    const names = await venueEventNames(await loadEventUrisByDids([did]))
    return names.get(did) ?? null
  }

  it('derives the name a repo under the cap agrees on', async () => {
    await upsertEvents(
      Array.from({ length: VENUE_NAME_SCAN_CAP }, (_, i) =>
        venueEvent(`e${i}`, 'OHM'),
      ),
    )
    expect(await nameOf(DID)).toBe('OHM')
  })

  it('implies no name for a repo above the cap', async () => {
    await upsertEvents(
      Array.from({ length: VENUE_NAME_SCAN_CAP + 1 }, (_, i) =>
        venueEvent(`e${i}`, 'OHM'),
      ),
    )
    expect(await nameOf(DID)).toBeNull()
  })

  it('implies no name for a repo whose events disagree, or has none', async () => {
    await upsertEvents([
      venueEvent('a', 'Empty Bottle'),
      venueEvent('b', 'The Hideout'),
    ])
    expect(await nameOf(DID)).toBeNull()
    expect(await nameOf('did:plc:nobody')).toBeNull()
  })

  it('reports a name per repo in one batch, aggregators included', async () => {
    // The packs-screen shape: several repos resolved together, each decided
    // from its own events.
    const other = 'did:plc:other'
    await upsertEvents([
      venueEvent('a', 'OHM'),
      venueEvent('b', 'OHM'),
      {
        ...venueEvent('c', 'Empty Bottle'),
        did: other,
        uri: `at://${other}/c`,
      },
      { ...venueEvent('d', 'The Hideout'), did: other, uri: `at://${other}/d` },
    ])
    expect(
      await venueEventNames(await loadEventUrisByDids([DID, other])),
    ).toEqual(
      new Map([
        [DID, 'OHM'],
        [other, null],
      ]),
    )
  })
})

describe('venueEventIdentities', () => {
  // The venue page's whole event-implied identity — name, site, address —
  // from one store read. Through the real store deliberately: the site is
  // derived from the record's `uris`, which live only in the payload jsonb,
  // so this is the test that the field survives the write/read round trip.
  it('derives name, site, and address a repo agrees on', async () => {
    const corner = {
      name: 'larrys corner',
      street: '35 Grindsgatan',
      locality: 'Stockholm',
      postalCode: '118 57',
      country: 'SE',
    }
    await upsertEvents(
      (['a', 'b'] as const).map((rkey) => ({
        ...makeEvent('larrys corner'),
        rkey,
        uri: `at://${DID}/community.lexicon.calendar.event/${rkey}`,
        locations: [corner],
        uris: [
          { uri: `https://larryscorner.nu/events/${rkey}`, name: 'Event page' },
          // An outside link narrows nothing as long as the page links agree.
          ...(rkey === 'b'
            ? [{ uri: 'https://billetto.se/e/1', name: 'Tickets' }]
            : []),
        ],
      })),
    )
    expect(
      (await venueEventIdentities(await loadEventUrisByDids([DID]))).get(DID),
    ).toEqual({
      name: 'larrys corner',
      site: 'https://larryscorner.nu',
      address: corner,
    })
  })

  it('implies nothing for a repo with no events', async () => {
    expect(
      (await venueEventIdentities(new Map([['did:plc:nobody', []]]))).get(
        'did:plc:nobody',
      ),
    ).toEqual({ name: null, site: null, address: null })
  })

  it('tolerates a legacy payload whose uris is not an array', async () => {
    // The 'older writers, manual repairs' case normalizeStoredEvent exists
    // for: a stored `"uris": null` is a jsonb value a bare coalesce passes
    // through, and this derivation iterates the field. The read's
    // jsonb_typeof guard must fold it to [] — site null, page intact —
    // rather than let the venue page 500 over one poisoned row.
    await upsertEvents([makeEvent('OHM')])
    const db = await getDb()
    if (!db) throw new Error('store fixture provided no db')
    await db.query(
      `update events set payload = jsonb_set(payload, '{uris}', 'null'::jsonb)`,
    )
    expect(
      (await venueEventIdentities(await loadEventUrisByDids([DID]))).get(DID),
    ).toEqual({ name: 'OHM', site: null, address: null })
  })
})
