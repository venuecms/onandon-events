import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setVenuePresence } from '#/lib/events/store'
import { loadVenueLabel, loadVenueLabels } from './label'
import { VENUE_PROFILE_COLLECTION } from './types'
import type { ActorProfile } from './types'
import type { VenueEvent } from '#/lib/events/types'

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

function deps(profile: ActorProfile | null, events: VenueEvent[]) {
  return {
    fetchProfile: vi.fn(async () => profile),
    loadEvents: vi.fn(async () => events),
  }
}

beforeEach(() => {
  // Reset the globalThis-backed memory store and label memo between tests.
  delete (globalThis as Record<string, unknown>)[
    '__venue_events_memory_store__'
  ]
  delete (globalThis as Record<string, unknown>)['__atoll_venue_label_memo__']
})

describe('loadVenueLabel', () => {
  it('labels an aggregator by its own identity, not one of its events', async () => {
    // The VEN-844 case: one DID republishing several venues' events. The label
    // has to describe the DID, because that is where the link goes.
    const label = await loadVenueLabel(
      DID,
      deps({ displayName: 'Chicago Shows', handle: 'chi.events' }, [
        makeEvent('Empty Bottle'),
        makeEvent('The Hideout'),
      ]),
    )
    expect(label).toBe('Chicago Shows')
  })

  it('uses the venue name a single-venue repo agrees on', async () => {
    const label = await loadVenueLabel(
      DID,
      deps({ handle: 'ohm.berlin' }, [makeEvent('OHM'), makeEvent('OHM')]),
    )
    expect(label).toBe('OHM')
  })

  it('falls back to the handle when the events name no single venue', async () => {
    const label = await loadVenueLabel(
      DID,
      deps({ handle: 'chi.events' }, [
        makeEvent('Empty Bottle'),
        makeEvent('The Hideout'),
      ]),
    )
    expect(label).toBe('chi.events')
  })

  it('returns null when nothing but the DID identifies the repo', async () => {
    // A bare DID is an identifier, not a label — callers render their own
    // generic wording instead of a 32-character link.
    expect(await loadVenueLabel(DID, deps(null, [makeEvent()]))).toBeNull()
  })

  it('refuses to look up a DID this app knows nothing about', async () => {
    // No presence and no indexed events is the same gate fetchVenuePage
    // applies: without it this would answer appview profile lookups for any
    // DID a caller cares to name.
    const collaborators = deps({ displayName: 'Somebody' }, [])
    expect(await loadVenueLabel(DID, collaborators)).toBeNull()
    expect(collaborators.fetchProfile).not.toHaveBeenCalled()
  })

  it('settles a claimed name without an appview or events read', async () => {
    await setVenuePresence(
      DID,
      JSON.stringify({
        $type: VENUE_PROFILE_COLLECTION,
        name: 'OHM Berlin',
        createdAt: '2026-10-03T00:00:00.000Z',
      }),
    )
    const collaborators = deps({ displayName: 'Chicago Shows' }, [
      makeEvent('Empty Bottle'),
    ])
    expect(await loadVenueLabel(DID, collaborators)).toBe('OHM Berlin')
    expect(collaborators.fetchProfile).not.toHaveBeenCalled()
    expect(collaborators.loadEvents).not.toHaveBeenCalled()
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
    expect(await loadVenueLabel(DID, deps({ displayName: 'OHM' }, []))).toBe(
      'OHM',
    )
  })

  it('memoises a resolution so a hover sweep resolves each publisher once', async () => {
    // The router preloads on hover, so without this a 24-card feed would fire
    // 24 appview requests and 24 index hauls.
    const collaborators = {
      ...deps({ handle: 'chi.events' }, [
        makeEvent('Empty Bottle'),
        makeEvent('The Hideout'),
      ]),
      nowMs: 1_000,
    }
    expect(await loadVenueLabel(DID, collaborators)).toBe('chi.events')
    expect(await loadVenueLabel(DID, collaborators)).toBe('chi.events')
    expect(collaborators.fetchProfile).toHaveBeenCalledTimes(1)
    expect(collaborators.loadEvents).toHaveBeenCalledTimes(1)
  })

  it('memoises nulls, and re-resolves once the entry goes stale', async () => {
    const unknown = { ...deps(null, []), nowMs: 1_000 }
    expect(await loadVenueLabel(DID, unknown)).toBeNull()
    expect(await loadVenueLabel(DID, unknown)).toBeNull()
    expect(unknown.loadEvents).toHaveBeenCalledTimes(1)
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
    const loadEvents = vi.fn(async (did: string) =>
      did === OTHER ? [otherEvent('Empty Bottle'), otherEvent('Hideout')] : [],
    )
    const labels = await loadVenueLabels([DID, OTHER, DID], {
      fetchProfiles,
      loadEvents,
    })
    expect(labels.get(DID)).toBe('OHM Berlin')
    expect(labels.get(OTHER)).toBe('chi.events')
    // The claimed DID never reaches the profile fetch; the rest go in one
    // deduped batch.
    expect(fetchProfiles).toHaveBeenCalledTimes(1)
    expect(fetchProfiles).toHaveBeenCalledWith([OTHER])
  })

  it('shares the single-path memo and gates unknown DIDs without a profile fetch', async () => {
    const fetchProfiles = vi.fn(async () => new Map<string, ActorProfile>())
    const loadEvents = vi.fn(async () => [])
    const first = await loadVenueLabels([DID], {
      fetchProfiles,
      loadEvents,
      nowMs: 1_000,
    })
    // No presence, no events: gated to null, and getProfiles never fires.
    expect(first.get(DID)).toBeNull()
    expect(fetchProfiles).not.toHaveBeenCalled()
    // The null is memoised where loadVenueLabel will find it.
    expect(
      await loadVenueLabel(DID, { loadEvents, nowMs: 2_000 }),
    ).toBeNull()
    expect(loadEvents).toHaveBeenCalledTimes(1)
  })
})
