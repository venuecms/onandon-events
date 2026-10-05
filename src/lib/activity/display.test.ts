import { describe, expect, it } from 'vitest'
import { activityPhrase } from './display'
import type { VenueEvent } from '#/lib/events/types'

function makeEvent(overrides: Partial<VenueEvent> = {}): VenueEvent {
  return {
    uri: 'at://did:plc:test/community.lexicon.calendar.event/rk1',
    did: 'did:plc:test',
    rkey: 'rk1',
    name: 'Drone Night',
    createdAt: '2026-10-01T18:00:00.000Z',
    locations: [{ name: 'Fylkingen', locality: 'Stockholm' }],
    uris: [],
    tags: [],
    source: 'atproto',
    ...overrides,
  }
}

describe('activityPhrase', () => {
  it('uses the venue as the actor for added/updated', () => {
    expect(activityPhrase('added', makeEvent())).toEqual({
      headline: 'Fylkingen added:',
      namesEvent: false,
    })
    expect(activityPhrase('updated', makeEvent()).headline).toBe(
      'Fylkingen updated:',
    )
  })

  it('falls back to a generic actor when there is no venue', () => {
    expect(activityPhrase('added', makeEvent({ locations: [] })).headline).toBe(
      'An organizer added:',
    )
  })

  it('phrases cancellations and sell-outs per Frame 31, naming the event', () => {
    expect(activityPhrase('cancelled', makeEvent())).toEqual({
      headline: 'Drone Night at Fylkingen was cancelled.',
      namesEvent: true,
    })
    expect(activityPhrase('soldout', makeEvent())).toEqual({
      headline: 'Drone Night at Fylkingen is now sold out.',
      namesEvent: true,
    })
    expect(
      activityPhrase('cancelled', makeEvent({ locations: [] })).headline,
    ).toBe('Drone Night was cancelled.')
  })
})

describe('activityPhrase social kinds', () => {
  it('names the actor by display name, then handle, then Someone', () => {
    expect(
      activityPhrase('going', makeEvent(), {
        profile: { displayName: 'Alice', handle: 'alice.test' },
      }),
    ).toEqual({ headline: 'Alice is going to:', namesEvent: false })
    expect(
      activityPhrase('interested', makeEvent(), {
        profile: { handle: 'alice.test' },
      }).headline,
    ).toBe('@alice.test is interested in:')
    expect(
      activityPhrase('going', makeEvent(), { profile: null }).headline,
    ).toBe('Someone is going to:')
    expect(activityPhrase('going', makeEvent()).headline).toBe(
      'Someone is going to:',
    )
  })
})

describe('activityPhrase posted (VEN-867)', () => {
  it('phrases a quoting post about the actor', () => {
    expect(
      activityPhrase('posted', makeEvent(), {
        profile: { displayName: 'Alice', handle: 'alice.test' },
      }),
    ).toEqual({ headline: 'Alice posted about:', namesEvent: false })
    expect(activityPhrase('posted', makeEvent()).headline).toBe(
      'Someone posted about:',
    )
  })
})
