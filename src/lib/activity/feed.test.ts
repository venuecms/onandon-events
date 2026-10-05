import { describe, expect, it } from 'vitest'
import { activityActorDids, joinActivity } from './feed'
import type { ActivityEntry } from './types'
import type { VenueEvent } from '#/lib/events/types'

function makeEvent(rkey: string): VenueEvent {
  return {
    uri: `at://did:plc:test/community.lexicon.calendar.event/${rkey}`,
    did: 'did:plc:test',
    rkey,
    name: `Event ${rkey}`,
    createdAt: '2026-10-01T00:00:00.000Z',
    locations: [],
    uris: [],
    tags: [],
    source: 'atproto',
  }
}

function entryFor(rkey: string): ActivityEntry {
  return {
    kind: 'added',
    uri: makeEvent(rkey).uri,
    at: '2026-10-01T00:00:00.000Z',
  }
}

describe('joinActivity', () => {
  it('joins entries to events, preserving entry order', () => {
    const items = joinActivity(
      [entryFor('b'), entryFor('a')],
      [makeEvent('a'), makeEvent('b')],
      new Set(),
    )
    expect(items.map((i) => i.event.rkey)).toEqual(['b', 'a'])
    expect(items.every((i) => !i.saved)).toBe(true)
  })

  it('drops entries whose event is gone', () => {
    const items = joinActivity(
      [entryFor('a'), entryFor('gone')],
      [makeEvent('a')],
      new Set(),
    )
    expect(items).toHaveLength(1)
    expect(items[0].event.rkey).toBe('a')
  })

  it('keeps only the newest entry per event', () => {
    // Entries arrive newest-first; an 'updated' and an 'added' for the same
    // event must not render as two rows with two independent save stars.
    const updated: ActivityEntry = {
      kind: 'updated',
      uri: makeEvent('a').uri,
      at: '2026-10-02T00:00:00.000Z',
    }
    const items = joinActivity(
      [updated, entryFor('a'), entryFor('b')],
      [makeEvent('a'), makeEvent('b')],
      new Set(),
    )
    expect(items.map((i) => i.entry.kind)).toEqual(['updated', 'added'])
    expect(items.map((i) => i.event.rkey)).toEqual(['a', 'b'])
  })

  it('marks saved events from the viewer set', () => {
    const items = joinActivity(
      [entryFor('a'), entryFor('b')],
      [makeEvent('a'), makeEvent('b')],
      new Set([makeEvent('b').uri]),
    )
    expect(items.map((i) => i.saved)).toEqual([false, true])
  })
})

describe('joinActivity social entries', () => {
  const actor = 'did:plc:actor'

  function socialEntry(rkey: string, at = '2026-10-02T00:00:00.000Z') {
    return {
      kind: 'going' as const,
      uri: makeEvent(rkey).uri,
      at,
      actor,
    }
  }

  it('keeps a social entry alongside an event entry for the same event', () => {
    const items = joinActivity(
      [socialEntry('a'), entryFor('a')],
      [makeEvent('a')],
      new Set(),
    )
    expect(items.map((i) => i.entry.kind)).toEqual(['going', 'added'])
  })

  it('keeps only the newest entry per (event, actor)', () => {
    const items = joinActivity(
      [
        socialEntry('a', '2026-10-03T00:00:00.000Z'),
        socialEntry('a', '2026-10-02T00:00:00.000Z'),
      ],
      [makeEvent('a')],
      new Set(),
    )
    expect(items).toHaveLength(1)
    expect(items[0].entry.at).toBe('2026-10-03T00:00:00.000Z')
  })

  it('attaches the resolved actor profile, null when unresolved', () => {
    const items = joinActivity(
      [socialEntry('a')],
      [makeEvent('a')],
      new Set(),
      new Map([[actor, { handle: 'alice.test' }]]),
    )
    expect(items[0].actor).toEqual({
      did: actor,
      profile: { handle: 'alice.test' },
    })
    const bare = joinActivity([socialEntry('a')], [makeEvent('a')], new Set())
    expect(bare[0].actor).toEqual({ did: actor, profile: null })
  })

  it('collects unique actor dids for profile resolution', () => {
    expect(
      activityActorDids([socialEntry('a'), socialEntry('b'), entryFor('a')]),
    ).toEqual([actor])
  })
})
