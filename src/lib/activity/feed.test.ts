import { describe, expect, it } from 'vitest'
import {
  activityActorDids,
  activityPostUris,
  joinActivity,
  scopeActivity,
} from './feed'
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

// A baseline people-action by a second actor, so tests can hold two
// actors' entries apart.
const OTHER = 'did:plc:other'

function entryFor(rkey: string): ActivityEntry {
  return {
    kind: 'going',
    uri: makeEvent(rkey).uri,
    at: '2026-10-01T00:00:00.000Z',
    actor: OTHER,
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

  it('keeps only the newest entry per (event, actor) — a flip is one row', () => {
    // Entries arrive newest-first; an actor's 'interested' and 'going' for
    // the same event must not render as two rows with two independent save
    // stars.
    const flipped: ActivityEntry = {
      kind: 'interested',
      uri: makeEvent('a').uri,
      at: '2026-10-02T00:00:00.000Z',
      actor: OTHER,
    }
    const items = joinActivity(
      [flipped, entryFor('a'), entryFor('b')],
      [makeEvent('a'), makeEvent('b')],
      new Set(),
    )
    expect(items.map((i) => i.entry.kind)).toEqual(['interested', 'going'])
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

  it('keeps entries by different actors for one event apart', () => {
    const items = joinActivity(
      [socialEntry('a'), entryFor('a')],
      [makeEvent('a')],
      new Set(),
    )
    expect(items.map((i) => i.actor.did)).toEqual([actor, OTHER])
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
    ).toEqual([actor, OTHER])
  })
})

describe('joinActivity posted entries (VEN-867)', () => {
  const actor = 'did:plc:actor'
  const postUri = `at://${actor}/app.bsky.feed.post/p1`

  function postedEntry(
    rkey: string,
    postRkey = 'p1',
    at = '2026-10-02T00:00:00.000Z',
  ): ActivityEntry {
    return {
      kind: 'posted',
      uri: makeEvent(rkey).uri,
      at,
      actor,
      rkey: postRkey,
      text: 'come!',
    }
  }

  it('keeps a post and an RSVP by one actor as separate items', () => {
    const rsvp: ActivityEntry = {
      kind: 'going',
      uri: makeEvent('a').uri,
      at: '2026-10-02T00:00:00.000Z',
      actor,
    }
    const items = joinActivity(
      [postedEntry('a'), rsvp],
      [makeEvent('a')],
      new Set(),
    )
    expect(items.map((i) => i.entry.kind)).toEqual(['posted', 'going'])
  })

  it('keeps only the newest post per (event, actor)', () => {
    const items = joinActivity(
      [
        postedEntry('a', 'p2', '2026-10-03T00:00:00.000Z'),
        postedEntry('a', 'p1', '2026-10-02T00:00:00.000Z'),
      ],
      [makeEvent('a')],
      new Set(),
    )
    expect(items).toHaveLength(1)
    expect(items[0].entry.rkey).toBe('p2')
  })

  it('attaches the quoting post with its appview stats', () => {
    const items = joinActivity(
      [postedEntry('a')],
      [makeEvent('a')],
      new Set(),
      undefined,
      new Map([[postUri, { cid: 'c1', likeCount: 2, replyCount: 1 }]]),
    )
    expect(items[0].post).toEqual({
      uri: postUri,
      did: actor,
      rkey: 'p1',
      cid: 'c1',
      likeCount: 2,
      replyCount: 1,
    })
  })

  it('attaches the post without stats when the appview had none', () => {
    const items = joinActivity([postedEntry('a')], [makeEvent('a')], new Set())
    expect(items[0].post).toEqual({ uri: postUri, did: actor, rkey: 'p1' })
  })

  it('collects unique post uris for the getPosts batch', () => {
    expect(
      activityPostUris([
        postedEntry('a'),
        postedEntry('b'),
        { kind: 'going', uri: makeEvent('a').uri, at: '', actor },
        entryFor('a'),
      ]),
    ).toEqual([postUri])
  })
})

describe('scopeActivity', () => {
  const viewer = 'did:plc:viewer'
  const friend = 'did:plc:friend'
  const stranger = 'did:plc:stranger'
  const venueEvent = 'at://did:plc:venue/community.lexicon.calendar.event/v1'

  function going(actor: string, uri = makeEvent('a').uri): ActivityEntry {
    return { kind: 'going', uri, at: '2026-10-03T00:00:00.000Z', actor }
  }

  it('keeps entries whose actor the viewer follows on Bluesky', () => {
    const scope = {
      venueDids: new Set<string>(),
      actorDids: new Set([friend]),
    }
    expect(scopeActivity([going(friend), going(stranger)], scope)).toEqual([
      going(friend),
    ])
  })

  it('keeps entries on events published by a followed venue', () => {
    const scope = {
      venueDids: new Set(['did:plc:venue']),
      actorDids: new Set<string>(),
    }
    expect(
      scopeActivity([going(stranger, venueEvent), going(stranger)], scope),
    ).toEqual([going(stranger, venueEvent)])
  })

  it("keeps the viewer's own actions via the self-follow in actorDids", () => {
    // resolveScopedActivity always adds the viewer to actorDids; the filter
    // itself has no self special case.
    const scope = {
      venueDids: new Set<string>(),
      actorDids: new Set([viewer]),
    }
    expect(scopeActivity([going(viewer), going(stranger)], scope)).toEqual([
      going(viewer),
    ])
  })

  it('scopes posted entries by the same graph', () => {
    const scope = {
      venueDids: new Set<string>(),
      actorDids: new Set([friend]),
    }
    const post: ActivityEntry = {
      kind: 'posted',
      uri: makeEvent('a').uri,
      at: '',
      actor: friend,
      rkey: 'p1',
      text: 'come to this',
    }
    const strangerPost: ActivityEntry = { ...post, actor: stranger }
    expect(scopeActivity([post, strangerPost], scope)).toEqual([post])
  })
})
