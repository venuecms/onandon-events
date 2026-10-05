import { describe, expect, it } from 'vitest'
import {
  activityMember,
  activityMembersForUri,
  activityScore,
  deriveActivity,
  deriveRsvpActivity,
  isCancelledStatus,
  isSoldOutStatus,
  membersForUris,
  parseActivityEntry,
  rsvpMembersFor,
} from './derive'
import type { VenueEvent } from '#/lib/events/types'

const NOW = Date.parse('2026-10-04T12:00:00.000Z')
const URI = 'at://did:plc:test/community.lexicon.calendar.event/rk1'

function makeEvent(overrides: Partial<VenueEvent> = {}): VenueEvent {
  return {
    uri: URI,
    did: 'did:plc:test',
    rkey: 'rk1',
    name: 'Drone Night',
    createdAt: '2026-10-01T18:00:00.000Z',
    locations: [{ name: 'Fylkingen', locality: 'Stockholm' }],
    uris: [],
    tags: ['Concert'],
    source: 'atproto',
    ...overrides,
  }
}

describe('status predicates', () => {
  it('matches prefixed and bare cancelled tokens', () => {
    expect(
      isCancelledStatus('community.lexicon.calendar.event#cancelled'),
    ).toBe(true)
    expect(isCancelledStatus('cancelled')).toBe(true)
    expect(isCancelledStatus('scheduled')).toBe(false)
    expect(isCancelledStatus(undefined)).toBe(false)
  })

  it('matches sold-out spellings', () => {
    expect(isSoldOutStatus('soldout')).toBe(true)
    expect(isSoldOutStatus('sold-out')).toBe(true)
    expect(isSoldOutStatus('sold_out')).toBe(true)
    expect(isSoldOutStatus('community.lexicon.calendar.event#soldout')).toBe(
      true,
    )
    expect(isSoldOutStatus('cancelled')).toBe(false)
  })
})

describe('deriveActivity', () => {
  it('emits added ordered by the record createdAt', () => {
    const entry = deriveActivity(null, makeEvent(), NOW)
    expect(entry).toEqual({
      kind: 'added',
      uri: URI,
      at: '2026-10-01T18:00:00.000Z',
    })
  })

  it('clamps a future createdAt to now', () => {
    const entry = deriveActivity(
      null,
      makeEvent({ createdAt: '2030-01-01T00:00:00.000Z' }),
      NOW,
    )
    expect(entry?.at).toBe(new Date(NOW).toISOString())
  })

  it('scores an unparseable createdAt as epoch so it ages out', () => {
    const entry = deriveActivity(null, makeEvent({ createdAt: 'nope' }), NOW)
    expect(entry?.at).toBe('1970-01-01T00:00:00.000Z')
  })

  it('returns null when the cid is unchanged', () => {
    const prev = makeEvent({ cid: 'bafy1' })
    const next = makeEvent({ cid: 'bafy1', tags: ['Concert', 'Noise'] })
    expect(deriveActivity(prev, next, NOW)).toBeNull()
  })

  it('emits updated when the cid changes', () => {
    const prev = makeEvent({ cid: 'bafy1' })
    const next = makeEvent({ cid: 'bafy2', name: 'Drone Night II' })
    expect(deriveActivity(prev, next, NOW)).toEqual({
      kind: 'updated',
      uri: URI,
      at: new Date(NOW).toISOString(),
    })
  })

  it('stays quiet when either side lacks a cid', () => {
    // A cid-less side is a legacy stored payload mid-transition; silence
    // beats re-announcing it on every backfill re-walk.
    expect(
      deriveActivity(
        makeEvent(),
        makeEvent({ startsAt: '2026-10-09T20:00:00.000Z' }),
        NOW,
      ),
    ).toBeNull()
    expect(
      deriveActivity(makeEvent({ cid: 'bafy1' }), makeEvent(), NOW),
    ).toBeNull()
  })

  it('emits cancelled on the transition into a cancelled status', () => {
    const prev = makeEvent({ cid: 'bafy1', status: 'scheduled' })
    const next = makeEvent({
      cid: 'bafy2',
      status: 'community.lexicon.calendar.event#cancelled',
    })
    expect(deriveActivity(prev, next, NOW)?.kind).toBe('cancelled')
  })

  it('treats a change to an already-cancelled event as an update', () => {
    const prev = makeEvent({ cid: 'bafy1', status: 'cancelled' })
    const next = makeEvent({
      cid: 'bafy2',
      status: 'cancelled',
      name: 'Renamed',
    })
    expect(deriveActivity(prev, next, NOW)?.kind).toBe('updated')
  })

  it('emits soldout on the transition into a sold-out status', () => {
    const prev = makeEvent({ cid: 'bafy1' })
    const next = makeEvent({ cid: 'bafy2', status: 'sold-out' })
    expect(deriveActivity(prev, next, NOW)?.kind).toBe('soldout')
  })
})

describe('member round trip', () => {
  it('reconstructs the entry from member + score and rejects junk', () => {
    const entry = deriveActivity(null, makeEvent(), NOW)
    expect(entry).not.toBeNull()
    const score = activityScore(entry!)
    expect(score).toBe(Date.parse('2026-10-01T18:00:00.000Z'))
    expect(parseActivityEntry(activityMember(entry!), score)).toEqual(entry)
    expect(parseActivityEntry('not json', score)).toBeNull()
    expect(parseActivityEntry('{"kind":"exploded","uri":"x"}', score)).toBe(
      null,
    )
    expect(parseActivityEntry('{"kind":"added"}', score)).toBeNull()
  })

  it('members exclude the timestamp so repeats collapse, and the removal set covers every kind', () => {
    const a = deriveActivity(null, makeEvent(), NOW)
    const b = deriveActivity(null, makeEvent(), NOW + 60_000)
    expect(activityMember(a!)).toBe(activityMember(b!))
    expect(activityMembersForUri(URI)).toContain(activityMember(a!))
    expect(activityMembersForUri(URI)).toHaveLength(4)
  })
})

describe('rsvp activity', () => {
  it('derives going/interested entries with the actor, clamped to now', () => {
    const entry = deriveRsvpActivity(
      'going',
      URI,
      'did:plc:actor',
      '2026-10-02T00:00:00.000Z',
      NOW,
    )
    expect(entry).toEqual({
      kind: 'going',
      uri: URI,
      actor: 'did:plc:actor',
      at: '2026-10-02T00:00:00.000Z',
    })
    expect(
      deriveRsvpActivity(
        'interested',
        URI,
        'did:plc:actor',
        '2030-01-01T00:00:00.000Z',
        NOW,
      )?.at,
    ).toBe(new Date(NOW).toISOString())
  })

  it('returns null for notgoing', () => {
    expect(
      deriveRsvpActivity(
        'notgoing',
        URI,
        'did:plc:actor',
        '2026-10-02T00:00:00.000Z',
        NOW,
      ),
    ).toBeNull()
  })

  it('scores an unparseable createdAt as epoch', () => {
    expect(
      deriveRsvpActivity('going', URI, 'did:plc:actor', 'garbage', NOW)?.at,
    ).toBe(new Date(0).toISOString())
  })

  it('round-trips an actor-bearing member through the zset encoding', () => {
    const entry = {
      kind: 'going' as const,
      uri: URI,
      actor: 'did:plc:actor',
      at: new Date(NOW).toISOString(),
    }
    const member = activityMember(entry)
    expect(parseActivityEntry(member, NOW)).toEqual(entry)
  })

  it('rejects a social member without an actor', () => {
    expect(
      parseActivityEntry(JSON.stringify({ kind: 'going', uri: URI }), NOW),
    ).toBeNull()
  })

  it('enumerates the removal set for one actor and event', () => {
    expect(rsvpMembersFor('did:plc:actor', URI)).toEqual([
      JSON.stringify({ kind: 'going', uri: URI, actor: 'did:plc:actor' }),
      JSON.stringify({ kind: 'interested', uri: URI, actor: 'did:plc:actor' }),
    ])
  })

  it('filters raw members to those about the given uris', () => {
    const members = [
      JSON.stringify({ kind: 'added', uri: URI }),
      JSON.stringify({ kind: 'going', uri: URI, actor: 'did:plc:actor' }),
      JSON.stringify({ kind: 'going', uri: 'at://other', actor: 'did:x' }),
      'not json',
    ]
    expect(membersForUris(members, new Set([URI]))).toEqual([
      members[0],
      members[1],
    ])
  })
})
