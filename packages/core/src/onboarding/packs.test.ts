import { describe, expect, it } from 'vitest'
import {
  MAX_PACK_VENUES,
  STARTER_PACKS,
  publisherDids,
  resolvePacks,
  sidecarVenueEvents,
} from './packs.ts'
import type { StarterPackDef } from './packs.ts'
import type { VenueEvent } from '@onandon/events-contracts'

function event(
  did: string,
  overrides: Partial<VenueEvent> = {},
  n = 0,
): VenueEvent {
  return {
    uri: `at://${did}/community.lexicon.calendar.event/${did}-${n}`,
    did,
    rkey: `rkey-${did}-${n}`,
    name: `Event ${n}`,
    createdAt: '2026-10-01T00:00:00Z',
    locations: [],
    uris: [],
    tags: [],
    source: 'atproto',
    ...overrides,
  }
}

function events(
  did: string,
  count: number,
  overrides: Partial<VenueEvent> = {},
) {
  return Array.from({ length: count }, (_, i) => event(did, overrides, i))
}

const MOST_ACTIVE: StarterPackDef = {
  slug: 'all',
  titleKey: 'pack.music.title',
  descriptionKey: 'pack.music.description',
}

// One pack's refs through the production entry point; a dropped (empty)
// pack reads as [].
function refsFor(all: VenueEvent[], def: StarterPackDef, max?: number) {
  return resolvePacks(all, [def], max).find((p) => p.def === def)?.refs ?? []
}

describe('resolvePacks', () => {
  it('ranks publishers by matching event count, most active first', () => {
    const all = [
      ...events('did:plc:small', 1),
      ...events('did:plc:big', 3),
      ...events('did:plc:mid', 2),
    ]
    expect(refsFor(all, MOST_ACTIVE)).toEqual([
      { did: 'did:plc:big', eventCount: 3 },
      { did: 'did:plc:mid', eventCount: 2 },
      { did: 'did:plc:small', eventCount: 1 },
    ])
  })

  it('breaks count ties by did for a stable order', () => {
    const all = [...events('did:plc:bbb', 1), ...events('did:plc:aaa', 1)]
    expect(refsFor(all, MOST_ACTIVE).map((v) => v.did)).toEqual([
      'did:plc:aaa',
      'did:plc:bbb',
    ])
  })

  it('caps the venue list at the requested size', () => {
    const all = Array.from({ length: MAX_PACK_VENUES + 3 }, (_, i) =>
      event(`did:plc:v${i}`),
    )
    expect(refsFor(all, MOST_ACTIVE)).toHaveLength(MAX_PACK_VENUES)
    expect(refsFor(all, MOST_ACTIVE, 2)).toHaveLength(2)
  })

  it('matches tags case-insensitively, any-of', () => {
    const def: StarterPackDef = {
      slug: 'music',
      titleKey: 'pack.music.title',
      descriptionKey: 'pack.music.description',
      tags: ['Music', 'concert'],
    }
    const all = [
      event('did:plc:venue', { tags: ['MUSIC'] }),
      event('did:plc:venue', { tags: ['Concert', 'other'] }, 1),
      event('did:plc:other', { tags: ['yoga'] }),
      event('did:plc:none', {}),
    ]
    expect(refsFor(all, def)).toEqual([{ did: 'did:plc:venue', eventCount: 2 }])
  })

  it('matches city against any location locality, case-insensitively', () => {
    const def: StarterPackDef = {
      slug: 'berlin',
      titleKey: 'pack.music.title',
      descriptionKey: 'pack.music.description',
      city: 'Berlin',
    }
    const all = [
      event('did:plc:b', { locations: [{ locality: 'berlin' }] }),
      event('did:plc:b', { locations: [{}, { locality: 'BERLIN' }] }, 1),
      event('did:plc:elsewhere', { locations: [{ locality: 'Oslo' }] }),
      event('did:plc:nowhere', {}),
    ]
    expect(refsFor(all, def)).toEqual([{ did: 'did:plc:b', eventCount: 2 }])
  })

  it('requires both tag and city when a pack sets both', () => {
    const def: StarterPackDef = {
      slug: 'berlin-music',
      titleKey: 'pack.music.title',
      descriptionKey: 'pack.music.description',
      tags: ['music'],
      city: 'Berlin',
    }
    const all = [
      event('did:plc:hit', {
        tags: ['music'],
        locations: [{ locality: 'Berlin' }],
      }),
      event('did:plc:tag-only', { tags: ['music'] }),
      event('did:plc:city-only', { locations: [{ locality: 'Berlin' }] }),
    ]
    expect(refsFor(all, def).map((v) => v.did)).toEqual(['did:plc:hit'])
  })

  it('drops a pack nothing matches instead of returning it empty', () => {
    const def: StarterPackDef = {
      slug: 'nope',
      titleKey: 'pack.music.title',
      descriptionKey: 'pack.music.description',
      tags: ['does-not-exist'],
    }
    expect(resolvePacks(events('did:plc:v', 2), [def])).toEqual([])
  })

  it('treats an empty tag list as no tag constraint, like the absent field', () => {
    // A placeholder `tags: []` must not silently vanish the pack.
    const def: StarterPackDef = {
      slug: 'placeholder',
      titleKey: 'pack.music.title',
      descriptionKey: 'pack.music.description',
      tags: [],
    }
    expect(refsFor(events('did:plc:v', 1), def)).toEqual([
      { did: 'did:plc:v', eventCount: 1 },
    ])
  })

  it('resolves several packs in one call, each against its own selector', () => {
    const music: StarterPackDef = {
      slug: 'music',
      titleKey: 'pack.music.title',
      descriptionKey: 'pack.music.description',
      tags: ['music'],
    }
    const all = [
      event('did:plc:band', { tags: ['music'] }),
      event('did:plc:gallery', { tags: ['art'] }),
    ]
    const resolved = resolvePacks(all, [MOST_ACTIVE, music])
    expect(resolved.map((p) => p.def.slug)).toEqual(['all', 'music'])
    expect(resolved[1].refs).toEqual([{ did: 'did:plc:band', eventCount: 1 }])
    expect(resolved[0].refs.map((r) => r.did)).toEqual([
      'did:plc:band',
      'did:plc:gallery',
    ])
  })
})

describe('STARTER_PACKS', () => {
  it('has unique slugs and a most-active pack that always resolves', () => {
    const slugs = STARTER_PACKS.map((p) => p.slug)
    expect(new Set(slugs).size).toBe(slugs.length)
    // At least one pack must carry no selector, so a sparse index still
    // offers something to follow.
    expect(STARTER_PACKS.some((p) => !p.tags && !p.city)).toBe(true)
  })
})

describe('the sidecar gate in front of the packs (VEN-1046)', () => {
  it('keeps only events published by accounts holding a sidecar', () => {
    const slice = [
      event('did:plc:venue', { tags: ['music'] }),
      event('did:plc:scraped', { tags: ['music'] }),
    ]
    expect(
      sidecarVenueEvents(slice, new Set(['did:plc:venue'])).map((e) => e.did),
    ).toEqual(['did:plc:venue'])
    // No sidecar anywhere in the slice is an empty slice, not an unfiltered
    // one: the onboarding screen would rather offer nothing than offer the
    // accounts the signed-in rail refuses.
    expect(sidecarVenueEvents(slice, new Set())).toEqual([])
  })

  it('asks the gate about each publisher once', () => {
    const slice = [...events('did:plc:a', 3), ...events('did:plc:b', 2)]
    expect(publisherDids(slice)).toEqual(['did:plc:a', 'did:plc:b'])
    expect(publisherDids([])).toEqual([])
  })

  it('takes the top venues from the gated slice, not from the raw one', () => {
    // The regression this ordering exists to prevent: filtering after
    // resolvePacks would cut this pack to the one sidecar venue that
    // happened to land in the top MAX_PACK_VENUES, where filtering first
    // fills every row from the venues that are actually offerable.
    const busiest = Array.from({ length: MAX_PACK_VENUES }, (_, i) =>
      events(`did:plc:scraped${i}`, 10),
    ).flat()
    const sidecarDids = new Set(
      Array.from({ length: MAX_PACK_VENUES }, (_, i) => `did:plc:venue${i}`),
    )
    const venues = [...sidecarDids].map((did) => events(did, 1)).flat()
    const [pack] = resolvePacks(
      sidecarVenueEvents([...busiest, ...venues], sidecarDids),
      [MOST_ACTIVE],
    )
    expect(pack.refs).toHaveLength(MAX_PACK_VENUES)
    expect(pack.refs.every((r) => sidecarDids.has(r.did))).toBe(true)
  })

  it('drops a pack whose only venues have no sidecar, rather than showing it empty', () => {
    const music: StarterPackDef = {
      slug: 'music',
      titleKey: 'pack.music.title',
      descriptionKey: 'pack.music.description',
      tags: ['music'],
    }
    const slice = [
      event('did:plc:venue', { tags: ['art'] }),
      event('did:plc:scraped', { tags: ['music'] }),
    ]
    const resolved = resolvePacks(
      sidecarVenueEvents(slice, new Set(['did:plc:venue'])),
      [music],
    )
    expect(resolved).toEqual([])
  })
})
