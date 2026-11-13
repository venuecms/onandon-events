import { describe, expect, it } from 'vitest'
import {
  activityMember,
  POST_TEXT_MAX,
  activityScore,
  derivePostActivity,
  deriveRsvpActivity,
  membersForUris,
  parseActivityEntry,
  rsvpMembersFor,
} from './derive.ts'

const NOW = Date.parse('2026-10-04T12:00:00.000Z')
const URI = 'at://did:plc:test/community.lexicon.calendar.event/rk1'

describe('member round trip', () => {
  it('reconstructs the entry from member + score and rejects junk', () => {
    const entry = deriveRsvpActivity(
      'going',
      URI,
      'did:plc:actor',
      '2026-10-01T18:00:00.000Z',
      NOW,
    )
    expect(entry).not.toBeNull()
    const score = activityScore(entry!)
    expect(score).toBe(Date.parse('2026-10-01T18:00:00.000Z'))
    expect(parseActivityEntry(activityMember(entry!), score)).toEqual(entry)
    expect(parseActivityEntry('not json', score)).toBeNull()
    expect(parseActivityEntry('{"kind":"exploded","uri":"x"}', score)).toBe(
      null,
    )
    // Members from the removed event-news kinds (VEN-869) parse to null
    // instead of resurrecting as feed items.
    expect(
      parseActivityEntry(JSON.stringify({ kind: 'added', uri: URI }), score),
    ).toBeNull()
  })

  it('members exclude the timestamp so repeats collapse', () => {
    const a = deriveRsvpActivity(
      'going',
      URI,
      'did:plc:actor',
      new Date(NOW).toISOString(),
      NOW,
    )
    const b = deriveRsvpActivity(
      'going',
      URI,
      'did:plc:actor',
      new Date(NOW + 60_000).toISOString(),
      NOW + 60_000,
    )
    expect(activityMember(a!)).toBe(activityMember(b!))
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

describe('posted entries (VEN-867)', () => {
  const ACTOR = 'did:plc:poster'

  it('derives a posted entry ordered by the post createdAt, clamped to now', () => {
    const entry = derivePostActivity(
      URI,
      ACTOR,
      'p1',
      ' come to this! ',
      new Date(NOW - 1000).toISOString(),
      NOW,
    )
    expect(entry).toEqual({
      kind: 'posted',
      uri: URI,
      actor: ACTOR,
      rkey: 'p1',
      text: 'come to this!',
      at: new Date(NOW - 1000).toISOString(),
    })
    expect(
      derivePostActivity(URI, ACTOR, 'p1', 'x', '2999-01-01T00:00:00Z', NOW).at,
    ).toBe(new Date(NOW).toISOString())
    expect(derivePostActivity(URI, ACTOR, 'p1', 'x', 'garbage', NOW).at).toBe(
      new Date(0).toISOString(),
    )
  })

  it('bounds the stored snippet and omits empty text', () => {
    const long = 'a'.repeat(500)
    expect(
      derivePostActivity(URI, ACTOR, 'p1', long, '', NOW).text,
    ).toHaveLength(POST_TEXT_MAX)
    expect(
      derivePostActivity(URI, ACTOR, 'p1', '   ', '', NOW).text,
    ).toBeUndefined()
  })

  it('round-trips a posted member through the zset encoding', () => {
    const entry = derivePostActivity(
      URI,
      ACTOR,
      'p1',
      'come!',
      new Date(NOW).toISOString(),
      NOW,
    )
    expect(parseActivityEntry(activityMember(entry), NOW)).toEqual(entry)
  })

  it('rejects a posted member without its rkey', () => {
    expect(
      parseActivityEntry(
        JSON.stringify({ kind: 'posted', uri: URI, actor: ACTOR }),
        NOW,
      ),
    ).toBeNull()
  })

  it('keeps posted members out of the RSVP removal set', () => {
    // An RSVP change must never clear an actor's post about the same event.
    const member = activityMember(
      derivePostActivity(URI, ACTOR, 'p1', '', '', NOW),
    )
    expect(rsvpMembersFor(ACTOR, URI)).not.toContain(member)
  })

  it('matches posted members in membersForUris for event cleanup', () => {
    const member = activityMember(
      derivePostActivity(URI, ACTOR, 'p1', 'come!', '', NOW),
    )
    expect(membersForUris([member], new Set([URI]))).toEqual([member])
  })
})

describe('posted snippet encoding safety (VEN-867 review)', () => {
  it('never splits a surrogate pair at the snippet bound', () => {
    const text = 'a'.repeat(POST_TEXT_MAX - 1) + '😀 and more'
    const snippet = derivePostActivity(
      URI,
      'did:plc:p',
      'p1',
      text,
      '',
      NOW,
    ).text
    expect(snippet).toBe('a'.repeat(POST_TEXT_MAX - 1) + '😀')
    // Round-trips through UTF-8 without replacement characters.
    expect(snippet?.includes('�')).toBe(false)
  })
})
