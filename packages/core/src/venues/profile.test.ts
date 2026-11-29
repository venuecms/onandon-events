import { describe, expect, it } from 'vitest'
import type { VenueEvent } from '../events/types.ts'
import {
  buildVenuePresenceRecord,
  eventVenueLine,
  parseActorProfile,
  presenceFromRecord,
  sharedVenueAddress,
  sharedVenueName,
  sharedVenueSite,
  venueTitle,
} from './profile.ts'
import { VENUE_PROFILE_COLLECTION } from './types.ts'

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

  it('folds case for agreement, the way the address derivation does', () => {
    expect(
      sharedVenueName([
        makeEvent({ locations: [{ name: 'Larrys Corner' }] }),
        makeEvent({ locations: [{ name: 'LARRYS CORNER' }] }),
      ]),
    ).toBe('Larrys Corner')
  })
})

describe('sharedVenueSite', () => {
  const page = (uri: string) => ({ uri, name: 'Event page' })

  it('derives the one origin every linked event shares', () => {
    const events = [
      makeEvent({ uris: [page('https://larryscorner.nu/events/a')] }),
      makeEvent({ uris: [page('https://larryscorner.nu/events/b')] }),
      makeEvent(), // link-less events don't veto
    ]
    expect(sharedVenueSite(events)).toBe('https://larryscorner.nu')
  })

  it('narrows to the common origin when events also carry outside links', () => {
    const events = [
      makeEvent({
        uris: [
          page('https://larryscorner.nu/events/a'),
          { uri: 'https://billetto.se/e/1', name: 'Tickets' },
        ],
      }),
      makeEvent({ uris: [page('https://larryscorner.nu/events/b')] }),
    ]
    expect(sharedVenueSite(events)).toBe('https://larryscorner.nu')
  })

  it('implies no site when the shared origins are ambiguous or absent', () => {
    expect(
      sharedVenueSite([
        makeEvent({ uris: [page('https://larryscorner.nu/a')] }),
        makeEvent({ uris: [page('https://frim-stockholm.se/b')] }),
      ]),
    ).toBeNull()
    expect(
      sharedVenueSite([
        makeEvent({
          uris: [page('https://a.example/x'), page('https://b.example/x')],
        }),
      ]),
    ).toBeNull()
    expect(sharedVenueSite([makeEvent()])).toBeNull()
    expect(sharedVenueSite([])).toBeNull()
  })

  it('ignores uris that are not http(s) links', () => {
    const events = [
      makeEvent({
        uris: [
          { uri: 'at://did:plc:x/app.bsky.feed.post/1' },
          { uri: 'javascript:alert(1)' },
          page('https://larryscorner.nu/a'),
        ],
      }),
    ]
    expect(sharedVenueSite(events)).toBe('https://larryscorner.nu')
  })
})

describe('sharedVenueAddress', () => {
  const corner = {
    name: 'larrys corner',
    street: '35 Grindsgatan',
    locality: 'Stockholm',
    postalCode: '118 57',
    country: 'SE',
  }

  it('derives the address every located event agrees on', () => {
    const events = [
      makeEvent({ locations: [corner] }),
      makeEvent({
        locations: [{ ...corner, locality: 'STOCKHOLM', name: 'Larrys' }],
      }),
      makeEvent(), // unlocated events don't veto
      makeEvent({ locations: [{ name: 'Online' }] }), // name-only entries too
    ]
    expect(sharedVenueAddress(events)).toEqual(corner)
  })

  it('implies no address when events locate different places or none', () => {
    expect(
      sharedVenueAddress([
        makeEvent({ locations: [corner] }),
        makeEvent({ locations: [{ ...corner, street: '6 Sintervägen' }] }),
      ]),
    ).toBeNull()
    expect(sharedVenueAddress([makeEvent()])).toBeNull()
    expect(sharedVenueAddress([])).toBeNull()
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

describe('eventVenueLine', () => {
  it('names the venue and credits the account that published it', () => {
    expect(eventVenueLine('FRIM', 'VenueCMS')).toEqual({
      name: 'FRIM',
      account: 'VenueCMS',
    })
  })

  it('names a venue publishing from its own account exactly once', () => {
    expect(eventVenueLine('Inkonst', 'INKONST')).toEqual({
      name: null,
      account: 'INKONST',
    })
    expect(eventVenueLine('Malmo Live', 'Malmö Live')).toEqual({
      name: null,
      account: 'Malmö Live',
    })
  })

  it('treats one name as the other qualified, not as a second venue', () => {
    expect(eventVenueLine('Edition', 'Edition Festival').name).toBeNull()
    expect(eventVenueLine('Edition Festival', 'Edition').name).toBeNull()
  })

  it('keeps the venue name beside a handle the account fell back to', () => {
    expect(eventVenueLine('Fylkingen', 'fylkingen.bsky.social')).toEqual({
      name: 'Fylkingen',
      account: 'fylkingen.bsky.social',
    })
    expect(eventVenueLine('Edition', 'edition-festival.com').name).toBe(
      'Edition',
    )
    expect(
      eventVenueLine('inkonst.bsky.social', 'inkonst.bsky.social'),
    ).toEqual({ name: null, account: 'inkonst.bsky.social' })
  })

  it('does not merge names that merely share a prefix', () => {
    expect(eventVenueLine('Bar', 'Barbican')).toEqual({
      name: 'Bar',
      account: 'Barbican',
    })
  })

  it('reads an unpublished venue name as the account alone', () => {
    expect(eventVenueLine(undefined, 'VenueCMS')).toEqual({
      name: null,
      account: 'VenueCMS',
    })
    expect(eventVenueLine('   ', 'VenueCMS')).toEqual({
      name: null,
      account: 'VenueCMS',
    })
    expect(eventVenueLine(undefined, null)).toEqual({
      name: null,
      account: null,
    })
  })

  it('shows the venue alone when the account resolved to nothing', () => {
    expect(eventVenueLine('FRIM', null)).toEqual({
      name: 'FRIM',
      account: null,
    })
  })

  it('compares names that tokenize to nothing as written', () => {
    expect(eventVenueLine('🎉', '🎉').name).toBeNull()
    expect(eventVenueLine('🎉', '🎈')).toEqual({ name: '🎉', account: '🎈' })
  })
})
