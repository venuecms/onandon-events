import { describe, expect, it } from 'vitest'
import type { VenueEvent } from '#/lib/events/types'
import {
  buildVenuePresenceRecord,
  parseActorProfile,
  presenceFromRecord,
  sharedVenueName,
  venueTitle,
} from './profile'
import { VENUE_PROFILE_COLLECTION } from './types'

function makeEvent(overrides: Partial<VenueEvent> = {}): VenueEvent {
  return {
    uri: 'at://did:plc:venue/community.lexicon.calendar.event/rk1',
    did: 'did:plc:venue',
    rkey: 'rk1',
    name: 'Event',
    createdAt: '2026-10-01T00:00:00.000Z',
    locations: [],
    uris: [],
    tags: [],
    source: 'atproto',
    ...overrides,
  }
}

describe('parseActorProfile', () => {
  it('keeps the usable identity fields and trims them', () => {
    expect(
      parseActorProfile({
        handle: ' venue.example.com ',
        displayName: 'Berghain',
        avatar: 'https://cdn.bsky.app/img/avatar/a@jpeg',
        description: 'Club',
        followersCount: 12,
      }),
    ).toEqual({
      handle: 'venue.example.com',
      displayName: 'Berghain',
      avatar: 'https://cdn.bsky.app/img/avatar/a@jpeg',
      description: 'Club',
    })
  })

  it('drops the appview invalid-handle sentinel and unsafe avatar URLs', () => {
    expect(
      parseActorProfile({
        handle: 'handle.invalid',
        avatar: 'javascript:alert(1)',
        displayName: 'X',
      }),
    ).toEqual({ displayName: 'X' })
  })

  it('returns null for junk or empty payloads', () => {
    expect(parseActorProfile(null)).toBeNull()
    expect(parseActorProfile('nope')).toBeNull()
    expect(parseActorProfile({ handle: 42, displayName: '  ' })).toBeNull()
  })
})

describe('presenceFromRecord', () => {
  it('reads back the editable fields and gates the url', () => {
    expect(
      presenceFromRecord({
        $type: VENUE_PROFILE_COLLECTION,
        name: 'OHM',
        description: 'Berlin',
        url: 'https://ohm.berlin',
        createdAt: '2026-10-01T00:00:00.000Z',
      }),
    ).toEqual({ name: 'OHM', description: 'Berlin', url: 'https://ohm.berlin' })
    expect(presenceFromRecord({ name: 'OHM', url: 'at://nope' })).toEqual({
      name: 'OHM',
    })
  })

  it('returns null when nothing usable remains', () => {
    expect(presenceFromRecord({ createdAt: 'x' })).toBeNull()
    expect(presenceFromRecord(undefined)).toBeNull()
  })
})

describe('buildVenuePresenceRecord', () => {
  it('writes only the provided fields plus type and timestamp', () => {
    expect(
      buildVenuePresenceRecord({ name: 'OHM' }, '2026-10-03T00:00:00.000Z'),
    ).toEqual({
      $type: VENUE_PROFILE_COLLECTION,
      name: 'OHM',
      createdAt: '2026-10-03T00:00:00.000Z',
    })
  })
})

describe('sharedVenueName', () => {
  it('derives a name only when every located event agrees', () => {
    const agree = [
      makeEvent({ locations: [{ name: 'OHM', locality: 'Berlin' }] }),
      makeEvent({ locations: [{ locality: 'Berlin' }, { name: 'OHM' }] }),
      makeEvent(), // unlocated events don't veto
    ]
    expect(sharedVenueName(agree)).toBe('OHM')
  })

  it('returns null for aggregator repos whose events name different places', () => {
    const mixed = [
      makeEvent({ locations: [{ name: 'OHM' }] }),
      makeEvent({ locations: [{ name: 'Tresor' }] }),
    ]
    expect(sharedVenueName(mixed)).toBeNull()
    expect(sharedVenueName([makeEvent()])).toBeNull()
  })
})

describe('venueTitle', () => {
  const profile = { handle: 'venue.example', displayName: 'Display' }

  it('prefers self-declared presence over every resolved identity', () => {
    expect(venueTitle('did:plc:v', { name: 'Self' }, profile, 'Events')).toBe(
      'Self',
    )
  })

  it('falls back displayName → event venue name → handle → did', () => {
    expect(venueTitle('did:plc:v', null, profile, 'Events')).toBe('Display')
    expect(venueTitle('did:plc:v', null, { handle: 'h.e' }, 'Events')).toBe(
      'Events',
    )
    expect(venueTitle('did:plc:v', null, { handle: 'h.e' }, null)).toBe('h.e')
    expect(venueTitle('did:plc:v', null, null, null)).toBe('did:plc:v')
  })
})
