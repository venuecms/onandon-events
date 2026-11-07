import { describe, expect, it } from 'vitest'
import {
  ACTIVITY_LIMIT,
  accountActivity,
  activityActorDids,
  activityPostUris,
  activitySubject,
  CARD_NAME_SLOTS,
  cutActivityPage,
  friendActivityUris,
  joinActivity,
  scopeActivity,
} from './feed'
import { MAX_NAMES } from './display'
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

// Profiles for every actor in a set of entries, so a test about *which*
// names a card prints has names to print. A card attaches only actors the
// page resolved — an unresolved DID has no name and is left to the line's
// count — so a fixture with no profiles asserts an empty `actors`.
function resolved(entries: ActivityEntry[]): Map<string, { handle: string }> {
  return new Map(
    entries.map((e) => [e.actor, { handle: `${e.actor.slice(8)}.test` }]),
  )
}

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
      { savedUris: new Set() },
    )
    expect(items.map((i) => i.event.rkey)).toEqual(['b', 'a'])
    expect(items.every((i) => !i.saved)).toBe(true)
  })

  it('drops entries whose event is gone', () => {
    const items = joinActivity(
      [entryFor('a'), entryFor('gone')],
      [makeEvent('a')],
      { savedUris: new Set() },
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
      { savedUris: new Set() },
    )
    expect(items.map((i) => i.entry.kind)).toEqual(['interested', 'going'])
    expect(items.map((i) => i.event.rkey)).toEqual(['a', 'b'])
    // The flip left one line, carrying the newer kind only.
    expect(items[0].lines).toEqual([
      { kind: 'interested', actors: [], total: 1 },
    ])
  })

  it('marks saved events from the viewer set', () => {
    const items = joinActivity(
      [entryFor('a'), entryFor('b')],
      [makeEvent('a'), makeEvent('b')],
      { savedUris: new Set([makeEvent('b').uri]) },
    )
    expect(items.map((i) => i.saved)).toEqual([false, true])
  })

  it('stars a saved event bookmarked under another collection variant', () => {
    // The card's identity is (did, rkey), so its star has to be too: a
    // bookmark naming the smokesignal variant addresses this very event, and
    // a uri comparison would show it unstarred — and the next click on that
    // empty star would un-save it.
    const items = joinActivity([entryFor('a')], [makeEvent('a')], {
      savedUris: new Set([
        'at://did:plc:test/events.smokesignal.calendar.event/a',
      ]),
    })
    expect(items.map((i) => i.saved)).toEqual([true])
  })

  it('resolves an entry naming the other collection variant of its event', () => {
    // The card is keyed collection-blind, so the hydration has to be too: an
    // exact-uri lookup would drop these entries out of a card built from the
    // variant the store holds, leaving its total short and its name slots
    // spent on people nobody fetched.
    const variant: ActivityEntry = {
      ...entryFor('a'),
      uri: 'at://did:plc:test/events.smokesignal.calendar.event/a',
      actor: 'did:plc:second',
    }
    const entries = [entryFor('a'), variant]
    const items = joinActivity(entries, [makeEvent('a')], {
      savedUris: new Set(),
      actorProfiles: resolved(entries),
    })
    expect(items).toHaveLength(1)
    expect(items[0].lines[0].total).toBe(2)
    expect(items[0].lines[0].actors.map((a) => a.did)).toEqual([
      OTHER,
      'did:plc:second',
    ])
  })

  it('carries the name and avatar of a profile, not its description', () => {
    // A page resolves up to ACTIVITY_LIMIT * CARD_NAME_SLOTS identities and
    // prints a name and face from them; shipping the bio would be bytes the
    // landing page downloads and never shows.
    const items = joinActivity([entryFor('a')], [makeEvent('a')], {
      savedUris: new Set(),
      actorProfiles: new Map([
        [
          OTHER,
          {
            handle: 'other.test',
            displayName: 'Other',
            avatar: 'https://cdn.test/a.jpg',
            description: 'a long bio '.repeat(50),
          },
        ],
      ]),
    })
    expect(items[0].lines[0].actors[0].profile).toEqual({
      handle: 'other.test',
      displayName: 'Other',
      avatar: 'https://cdn.test/a.jpg',
    })
  })

  it('reads a profile with no name at all as unresolved', () => {
    // getProfiles can answer with an avatar and nothing printable. That is
    // the same thing as not resolving — null, so nothing downstream can read
    // the field's truthiness as "this actor has a name".
    const items = joinActivity([entryFor('a')], [makeEvent('a')], {
      savedUris: new Set(),
      actorProfiles: new Map([[OTHER, { avatar: 'https://cdn.test/a.jpg' }]]),
    })
    // No row at all, which is what "unresolved" means to a card: the phrase
    // reads "Someone is going to:" off the line's count either way.
    expect(items[0].lines[0]).toEqual({ kind: 'going', actors: [], total: 1 })
  })

  it('ignores bookmark subjects that are not record references', () => {
    const items = joinActivity([entryFor('a')], [makeEvent('a')], {
      savedUris: new Set(['https://example.test/a']),
    })
    expect(items.map((i) => i.saved)).toEqual([false])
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

  it('groups both actors onto one card for one event (VEN-1017)', () => {
    // One card per event, listing everyone — not a card each, which made a
    // popular event repeat down the column with the same quoted event and
    // the same save star N times.
    const items = joinActivity(
      [socialEntry('a'), entryFor('a')],
      [makeEvent('a')],
      { savedUris: new Set() },
    )
    expect(items).toHaveLength(1)
    expect(items[0].lines).toEqual([{ kind: 'going', actors: [], total: 2 }])
  })

  it('splits a grouped card into one line per kind, going first', () => {
    const interested: ActivityEntry = {
      kind: 'interested',
      uri: makeEvent('a').uri,
      at: '2026-10-03T00:00:00.000Z',
      actor: OTHER,
    }
    // Newest-first: the 'interested' entry arrives before the 'going' one,
    // and the lines still read going-then-interested — the stronger signal
    // leads, and the order can't drift with the log.
    const items = joinActivity(
      [interested, socialEntry('a')],
      [makeEvent('a')],
      { savedUris: new Set() },
    )
    expect(items).toHaveLength(1)
    expect(items[0].lines.map((l) => [l.kind, l.total])).toEqual([
      ['going', 1],
      ['interested', 1],
    ])
  })

  it('places a grouped card at its newest entry, and keeps events apart', () => {
    const older: ActivityEntry = {
      kind: 'going',
      uri: makeEvent('b').uri,
      at: '2026-10-01T00:00:00.000Z',
      actor: OTHER,
    }
    const entries = [
      socialEntry('a'),
      older,
      { ...socialEntry('a'), actor: OTHER },
    ]
    const items = joinActivity(entries, [makeEvent('a'), makeEvent('b')], {
      savedUris: new Set(),
      actorProfiles: resolved(entries),
    })
    // Event a leads because its newest entry is newest overall; the second
    // entry for a joins that card rather than minting a third.
    expect(items.map((i) => i.event.rkey)).toEqual(['a', 'b'])
    expect(items[0].lines[0].actors.map((a) => a.did)).toEqual([actor, OTHER])
  })

  it('lists an actor once per card, under their newest kind', () => {
    const items = joinActivity(
      [
        { ...socialEntry('a', '2026-10-03T00:00:00.000Z'), kind: 'interested' },
        socialEntry('a', '2026-10-02T00:00:00.000Z'),
      ],
      [makeEvent('a')],
      { savedUris: new Set() },
    )
    expect(items[0].lines).toEqual([
      { kind: 'interested', actors: [], total: 1 },
    ])
  })

  it('keeps only the newest entry per (event, actor)', () => {
    const items = joinActivity(
      [
        socialEntry('a', '2026-10-03T00:00:00.000Z'),
        socialEntry('a', '2026-10-02T00:00:00.000Z'),
      ],
      [makeEvent('a')],
      { savedUris: new Set() },
    )
    expect(items).toHaveLength(1)
    expect(items[0].entry.at).toBe('2026-10-03T00:00:00.000Z')
  })

  it('attaches a resolved actor, and nothing for an unresolved one', () => {
    const items = joinActivity([socialEntry('a')], [makeEvent('a')], {
      savedUris: new Set(),
      actorProfiles: new Map([[actor, { handle: 'alice.test' }]]),
    })
    expect(items[0].lines[0].actors).toEqual([
      { did: actor, profile: { handle: 'alice.test' } },
    ])
    // Unresolved: no name to print, so the card carries no row for them and
    // the line's count speaks for them instead — the phrase reads the same
    // "Someone is going to:" either way.
    const bare = joinActivity([socialEntry('a')], [makeEvent('a')], {
      savedUris: new Set(),
    })
    expect(bare[0].lines[0]).toEqual({ kind: 'going', actors: [], total: 1 })
  })

  it('collects unique actor dids for profile resolution', () => {
    expect(
      activityActorDids([socialEntry('a'), socialEntry('b'), entryFor('a')]),
    ).toEqual([actor, OTHER])
  })
})

describe('joinActivity name slots (VEN-1017)', () => {
  function going(actor: string, rkey: string): ActivityEntry {
    return {
      kind: 'going',
      uri: makeEvent(rkey).uri,
      at: '2026-10-01T00:00:00.000Z',
      actor,
    }
  }

  // What production does: resolve exactly the actors the plan asked about,
  // then join against that. A test that handed joinActivity profiles the
  // fetch never requested would prove nothing about what a card can print.
  function join(
    entries: ActivityEntry[],
    priority: Parameters<typeof activityActorDids>[1] = {},
  ) {
    const asked = activityActorDids(entries, priority)
    return {
      asked,
      items: joinActivity(entries, [makeEvent('a')], {
        savedUris: new Set(),
        priority,
        actorProfiles: new Map(
          asked.map((did) => [did, { handle: `${did}.test` }]),
        ),
      }),
    }
  }

  it('counts every person on a card but names only a few', () => {
    // The whole point of separating total from actors: an event 12 people are
    // going to reports 12 while carrying a handful of identities, so the page
    // neither fetches nor serializes 12 ActorProfiles to show two faces.
    const hot = Array.from({ length: 12 }, (_, i) =>
      going(`did:plc:a${i}`, 'a'),
    )
    const { asked, items } = join(hot)
    expect(items).toHaveLength(1)
    const [line] = items[0].lines
    expect(line.total).toBe(12)
    // Asked about one more than it can print, so an unresolvable DID costs
    // the card nothing; attaches only the names it will actually render.
    expect(asked).toHaveLength(CARD_NAME_SLOTS)
    expect(line.actors.map((a) => a.did)).toEqual(['did:plc:a0', 'did:plc:a1'])
  })

  it('spends one card’s slots across its lines, not per line', () => {
    // Slots are a per-card budget because the resolve budget is: four going
    // and four interested would be eight profiles for one card.
    const entries = [
      ...Array.from({ length: 3 }, (_, i) => going(`did:plc:g${i}`, 'a')),
      ...Array.from({ length: 3 }, (_, i) => ({
        ...going(`did:plc:i${i}`, 'a'),
        kind: 'interested' as const,
      })),
    ]
    const { asked, items } = join(entries)
    expect(asked).toHaveLength(CARD_NAME_SLOTS)
    // ...and every person is still counted, on the right line.
    expect(items[0].lines.map((l) => [l.kind, l.total])).toEqual([
      ['going', 3],
      ['interested', 3],
    ])
  })

  it('never attaches an actor the profile fetch did not ask about', () => {
    // planActivityCards is the single allocator, so a card cannot hold
    // someone nobody fetched a name for — that actor would render as an
    // unresolved row beside people who resolved fine.
    const entries = [
      ...Array.from({ length: 9 }, (_, i) => going(`did:plc:a${i}`, 'a')),
      ...Array.from({ length: 2 }, (_, i) => going(`did:plc:b${i}`, 'b')),
      going('did:plc:c0', 'c'),
    ]
    const asked = new Set(activityActorDids(entries))
    const items = joinActivity(
      entries,
      [makeEvent('a'), makeEvent('b'), makeEvent('c')],
      {
        savedUris: new Set(),
        actorProfiles: new Map(
          [...asked].map((did) => [did, { handle: `${did}.test` }]),
        ),
      },
    )
    const attached = items.flatMap((i) =>
      i.lines.flatMap((l) => l.actors.map((a) => a.did)),
    )
    expect(attached.length).toBeGreaterThan(0)
    for (const did of attached) expect(asked.has(did)).toBe(true)
  })

  it('gives a friend a name slot ahead of strangers who RSVPed later', () => {
    // On an event a followed venue published, scopeActivity admits strangers
    // too — so allocating slots by recency alone let five of them push the
    // viewer's friend into "and 3 others", on a feature built to surface
    // exactly that friend.
    const FRIEND = 'did:plc:friend'
    const entries = [
      ...Array.from({ length: 5 }, (_, i) => going(`did:plc:s${i}`, 'a')),
      going(FRIEND, 'a'),
    ]
    const { asked, items } = join(entries, { friendDids: new Set([FRIEND]) })
    expect(items[0].lines[0].actors[0].did).toBe(FRIEND)
    expect(items[0].lines[0].total).toBe(6)
    expect(asked).toContain(FRIEND)
  })

  it('keeps the viewer’s own name ahead of even their friends', () => {
    // Before grouping, the viewer's own RSVP was a card with their name on
    // it. A card holding four friends would push them out of the last slot
    // if they merely ranked alongside them.
    const VIEWER = 'did:plc:viewer'
    const friendDids = new Set(
      Array.from({ length: 4 }, (_, i) => `did:plc:f${i}`),
    )
    const entries = [
      ...[...friendDids].map((did) => going(did, 'a')),
      going(VIEWER, 'a'),
    ]
    const { asked, items } = join(entries, { viewerDid: VIEWER, friendDids })
    expect(items[0].lines[0].actors[0].did).toBe(VIEWER)
    expect(asked).toContain(VIEWER)
  })

  it('names friends on a second line over strangers on the first', () => {
    // Splitting the remainder by line position let four strangers going take
    // slots ahead of three friends interested — counting a friend rather than
    // naming them. Every line still gets one, so the going line keeps a name.
    const friendDids = new Set(['did:plc:f0', 'did:plc:f1', 'did:plc:f2'])
    const entries = [
      ...Array.from({ length: 4 }, (_, i) => going(`did:plc:s${i}`, 'a')),
      ...[...friendDids].map((did) => ({
        ...going(did, 'a'),
        kind: 'interested' as const,
      })),
    ]
    const { items } = join(entries, { friendDids })
    const [goingLine, interestedLine] = items[0].lines
    // One name on the going line, so it isn't nameless; the other three slots
    // went to the friends.
    expect(goingLine.actors).toHaveLength(1)
    expect(goingLine.total).toBe(4)
    expect(interestedLine.actors.map((a) => a.did)).toEqual(
      [...friendDids].slice(0, 2),
    )
  })

  it('does not yet rank a friend kept only by a followed venue', () => {
    // Pins a known upstream gap rather than a wanted behaviour:
    // resolveScopedActivity resolves friend-ness only for actors the venue
    // leg didn't already admit, so on a followed venue's event friendDids
    // comes back empty and this ordering has nothing to act on. Closing it
    // means asking getRelationships about every actor in the log on every
    // signed-in page view — the budget VEN-869 deliberately didn't spend.
    const FRIEND = 'did:plc:friend'
    const entries = [
      ...Array.from({ length: 4 }, (_, i) => going(`did:plc:s${i}`, 'a')),
      going(FRIEND, 'a'),
    ]
    // What production can supply for a venue-kept card: no friends at all.
    const { items } = join(entries, { friendDids: new Set() })
    expect(items[0].lines[0].actors.map((a) => a.did)).not.toContain(FRIEND)
    expect(items[0].lines[0].total).toBe(5)
  })

  it('leaves log order alone when none of the card’s people are friends', () => {
    const entries = Array.from({ length: 3 }, (_, i) =>
      going(`did:plc:s${i}`, 'a'),
    )
    const { items } = join(entries)
    expect(items[0].lines[0].actors.map((a) => a.did)).toEqual([
      'did:plc:s0',
      'did:plc:s1',
    ])
  })

  it('gives every line a name before any line gets a second', () => {
    // Four going and one interested used to spend all four slots on the
    // going line, leaving "Someone is interested in:" over an actor whose
    // name was there to print — indistinguishable from an appview failure.
    const entries = [
      ...Array.from({ length: 4 }, (_, i) => going(`did:plc:g${i}`, 'a')),
      { ...going('did:plc:i0', 'a'), kind: 'interested' as const },
    ]
    const { items } = join(entries)
    const [goingLine, interestedLine] = items[0].lines
    expect(goingLine.total).toBe(4)
    expect(interestedLine.actors.map((a) => a.did)).toEqual(['did:plc:i0'])
  })

  it('leaves an unresolvable did to the count instead of a nameless row', () => {
    // The page asks about CARD_NAME_SLOTS so one failure still leaves
    // MAX_NAMES to print, and the card attaches no row for the one that
    // didn't resolve — the line's total already speaks for them.
    const entries = Array.from({ length: 6 }, (_, i) =>
      going(`did:plc:g${i}`, 'a'),
    )
    const asked = activityActorDids(entries)
    const items = joinActivity(entries, [makeEvent('a')], {
      savedUris: new Set(),
      // The first of the four resolves to nothing printable.
      actorProfiles: new Map(
        asked.slice(1).map((did) => [did, { handle: `${did}.test` }]),
      ),
    })
    expect(items[0].lines[0].actors.map((a) => a.did)).toEqual(asked.slice(1))
    expect(items[0].lines[0].actors).toHaveLength(MAX_NAMES)
    expect(items[0].lines[0].total).toBe(6)
  })

  it('stops resolving names at an explicit page-wide maximum', () => {
    const entries = Array.from({ length: 10 }, (_, i) =>
      going(`did:plc:a${i}`, `e${i}`),
    )
    expect(activityActorDids(entries, {}, 3)).toEqual([
      'did:plc:a0',
      'did:plc:a1',
      'did:plc:a2',
    ])
  })

  it('names every card on a full page, never running the budget dry', () => {
    // The ceiling defaults to a full page of full cards for this reason: a
    // page of 80 two-person cards wants 160 names, and a budget of
    // ACTIVITY_LIMIT would have left the back half of the column rendering
    // "2 people are going to:" where every row used to carry a name.
    const entries = Array.from({ length: ACTIVITY_LIMIT }, (_, i) => [
      going(`did:plc:x${i}`, `e${i}`),
      going(`did:plc:y${i}`, `e${i}`),
    ]).flat()
    const asked = activityActorDids(cutActivityPage(entries, ACTIVITY_LIMIT))
    expect(asked).toHaveLength(ACTIVITY_LIMIT * 2)
    const items = joinActivity(
      entries,
      Array.from({ length: ACTIVITY_LIMIT }, (_, i) => makeEvent(`e${i}`)),
      {
        savedUris: new Set(),
        actorProfiles: new Map(
          asked.map((did) => [did, { handle: `${did}.test` }]),
        ),
      },
    )
    expect(items).toHaveLength(ACTIVITY_LIMIT)
    // Every card named both of its people, so none renders nameless.
    for (const item of items) {
      for (const line of item.lines) {
        expect(line.actors).toHaveLength(2)
      }
    }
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
    const items = joinActivity([postedEntry('a'), rsvp], [makeEvent('a')], {
      savedUris: new Set(),
    })
    expect(items.map((i) => i.entry.kind)).toEqual(['posted', 'going'])
  })

  it('keeps two actors’ posts about one event as their own cards', () => {
    // Posts do not group the way RSVPs do (VEN-1017): each carries its own
    // words and its own like/repost row, which one shared card could only
    // render by nesting a card inside a card.
    const entries = [
      postedEntry('a'),
      { ...postedEntry('a'), actor: OTHER, rkey: 'p9' },
    ]
    const items = joinActivity(entries, [makeEvent('a')], {
      savedUris: new Set(),
      actorProfiles: resolved(entries),
    })
    expect(items).toHaveLength(2)
    expect(items.map((i) => i.lines[0].actors[0].did)).toEqual([actor, OTHER])
    expect(items.map((i) => i.post?.rkey)).toEqual(['p1', 'p9'])
  })

  it('keeps a grouped RSVP card and the post cards for one event apart', () => {
    const items = joinActivity(
      [
        postedEntry('a'),
        { kind: 'going', uri: makeEvent('a').uri, at: '', actor: OTHER },
        { kind: 'interested', uri: makeEvent('a').uri, at: '', actor: 'did:x' },
      ],
      [makeEvent('a')],
      { savedUris: new Set() },
    )
    expect(items).toHaveLength(2)
    expect(items[0].post?.rkey).toBe('p1')
    expect(items[1].lines.map((l) => l.kind)).toEqual(['going', 'interested'])
  })

  it('gives every card a distinct subject, grouped or not', () => {
    // The subject is the component's React key, so two cards sharing one
    // would make React drop a card from the column.
    const subjects = [
      postedEntry('a'),
      { ...postedEntry('a'), actor: OTHER, rkey: 'p9' },
      { kind: 'going' as const, uri: makeEvent('a').uri, at: '', actor },
      { kind: 'interested' as const, uri: makeEvent('a').uri, at: '', actor },
    ].map(activitySubject)
    expect(new Set(subjects).size).toBe(3)
    // Both RSVP kinds land on one card; the two posts stay apart.
    expect(subjects[2]).toBe(subjects[3])
  })

  it('keeps only the newest post per (event, actor)', () => {
    const items = joinActivity(
      [
        postedEntry('a', 'p2', '2026-10-03T00:00:00.000Z'),
        postedEntry('a', 'p1', '2026-10-02T00:00:00.000Z'),
      ],
      [makeEvent('a')],
      { savedUris: new Set() },
    )
    expect(items).toHaveLength(1)
    expect(items[0].entry.rkey).toBe('p2')
  })

  it('attaches the quoting post with its appview stats', () => {
    const items = joinActivity([postedEntry('a')], [makeEvent('a')], {
      savedUris: new Set(),
      postStats: new Map([
        [postUri, { cid: 'c1', likeCount: 2, replyCount: 1 }],
      ]),
    })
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
    const items = joinActivity([postedEntry('a')], [makeEvent('a')], {
      savedUris: new Set(),
    })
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

  it('asks about one post per card, not an actor’s superseded ones', () => {
    // cutActivityPage stopped cutting by entry, so a page can hold an actor's
    // older posts about the same event. joinActivity renders only the newest,
    // so counting the rest would spend appview requests on stats no card
    // shows. Newest-first, so the newest leads.
    expect(
      activityPostUris([
        postedEntry('a', 'p2', '2026-10-03T00:00:00.000Z'),
        postedEntry('a', 'p1', '2026-10-02T00:00:00.000Z'),
      ]),
    ).toEqual([`at://${actor}/app.bsky.feed.post/p2`])
  })

  it('still asks about two actors’ posts on one event', () => {
    const mine = postedEntry('a')
    const theirs: ActivityEntry = { ...mine, actor: OTHER, rkey: 'p9' }
    expect(activityPostUris([mine, theirs])).toEqual([
      postUri,
      `at://${OTHER}/app.bsky.feed.post/p9`,
    ])
  })
})

describe('cutActivityPage (VEN-1017)', () => {
  function going(actor: string, rkey: string): ActivityEntry {
    return {
      kind: 'going',
      uri: makeEvent(rkey).uri,
      at: '2026-10-01T00:00:00.000Z',
      actor,
    }
  }

  it('counts cards, not entries, so one hot event cannot empty the page', () => {
    // Twelve people going to one event used to consume a 10-entry page and
    // leave the column one card long. The cut now spends its budget on
    // distinct cards.
    const burst = Array.from({ length: 12 }, (_, i) =>
      going(`did:plc:a${i}`, 'hot'),
    )
    const out = cutActivityPage([...burst, going(OTHER, 'other')], 2)
    expect(out).toHaveLength(13)
    expect(new Set(out.map((e) => e.uri)).size).toBe(2)
  })

  it('stops opening cards at the limit, keeping the newest', () => {
    const entries = ['a', 'b', 'c'].map((rkey) => going(OTHER, rkey))
    expect(cutActivityPage(entries, 2).map((e) => e.uri)).toEqual([
      makeEvent('a').uri,
      makeEvent('b').uri,
    ])
  })

  it('never starves the card budget, however hot one event is', () => {
    // The regression a shared actor ceiling caused: one event with as many
    // distinct actors as the page budget used to block every other card.
    const hot = Array.from({ length: 5 }, (_, i) => going(`did:plc:a${i}`, 'a'))
    const rest = ['b', 'c', 'd'].map((rkey) => going(`did:plc:z${rkey}`, rkey))
    const out = cutActivityPage([...hot, ...rest], 5)
    expect(new Set(out.map((e) => e.uri)).size).toBe(4)
    // ...and the hot card still carries every one of its people, so its
    // count is exact.
    expect(out.filter((e) => e.uri === makeEvent('a').uri)).toHaveLength(5)
  })

  it('treats one event under two collection variants as one card', () => {
    const variant: ActivityEntry = {
      ...going(OTHER, 'a'),
      uri: 'at://did:plc:test/events.smokesignal.calendar.event/a',
    }
    const out = cutActivityPage([going(OTHER, 'a'), variant], 1)
    expect(out).toHaveLength(2)
  })

  it('passes a page already inside both bounds through unchanged', () => {
    const entries = [going(OTHER, 'a'), going('did:plc:a1', 'b')]
    expect(cutActivityPage(entries, 80)).toEqual(entries)
  })
})

describe('friendActivityUris (VEN-1017)', () => {
  const FRIEND = 'did:plc:friend'
  const VIEWER = 'did:plc:viewer'

  function entry(
    kind: ActivityEntry['kind'],
    actor: string,
    rkey: string,
  ): ActivityEntry {
    return {
      kind,
      uri: makeEvent(rkey).uri,
      at: '2026-10-01T00:00:00.000Z',
      actor,
      ...(kind === 'posted' ? { rkey: 'p1', text: 'come!' } : {}),
    }
  }

  it('returns the events friends acted on, and nobody else’s', () => {
    expect(
      friendActivityUris(
        [entry('going', FRIEND, 'a'), entry('going', OTHER, 'b')],
        [FRIEND],
      ),
    ).toEqual([makeEvent('a').uri])
  })

  it('counts interest and posts, not just going', () => {
    expect(
      friendActivityUris(
        [entry('interested', FRIEND, 'a'), entry('posted', FRIEND, 'b')],
        [FRIEND],
      ),
    ).toEqual([makeEvent('a').uri, makeEvent('b').uri])
  })

  it('dedupes an event several friends acted on', () => {
    expect(
      friendActivityUris(
        [
          entry('going', FRIEND, 'a'),
          entry('interested', OTHER, 'a'),
          entry('posted', FRIEND, 'a'),
        ],
        [FRIEND, OTHER],
      ),
    ).toEqual([makeEvent('a').uri])
  })

  it('leaves the viewer’s own activity out, even in the entries', () => {
    // friendDids never carries the viewer (resolveScopedActivity reads it
    // before the self-follow), so their own RSVP contributes no feed card
    // claiming a friend is going.
    expect(friendActivityUris([entry('going', VIEWER, 'a')], [FRIEND])).toEqual(
      [],
    )
  })

  it('is empty with no friends, so the feed adds nothing', () => {
    expect(friendActivityUris([entry('going', FRIEND, 'a')], [])).toEqual([])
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

describe('accountActivity (VEN-1037)', () => {
  // The event page's activity column: the same joined cards the landing
  // page shows, narrowed to the one account whose page this is.
  function eventAt(did: string, rkey: string): VenueEvent {
    return {
      ...makeEvent(rkey),
      uri: `at://${did}/community.lexicon.calendar.event/${rkey}`,
      did,
    }
  }

  function itemsFor(events: VenueEvent[]) {
    const entries = events.map((e) => ({
      kind: 'going' as const,
      uri: e.uri,
      at: '2026-10-01T00:00:00.000Z',
      actor: OTHER,
    }))
    return joinActivity(entries, events, {
      savedUris: new Set(),
      priority: {},
      actorProfiles: new Map(),
    })
  }

  it('keeps only cards whose event the account published', () => {
    const fylkingen = 'did:plc:fylkingen'
    const items = itemsFor([
      eventAt(fylkingen, 'a'),
      eventAt('did:plc:elsewhere', 'b'),
      eventAt(fylkingen, 'c'),
    ])
    const scoped = accountActivity(items, fylkingen)
    expect(scoped.map((i) => i.event.rkey)).toEqual(['a', 'c'])
  })

  it('returns nothing when the account has no activity', () => {
    const items = itemsFor([eventAt('did:plc:elsewhere', 'b')])
    expect(accountActivity(items, 'did:plc:fylkingen')).toEqual([])
  })
})
