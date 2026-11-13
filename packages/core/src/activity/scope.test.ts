import { describe, expect, it } from 'vitest'
import { resolveScopedActivity } from './scope.ts'
import type { ScopeDeps } from './scope.ts'
import type { AtprotoSession } from '../atproto/session.ts'
import type { ActivityEntry } from './types.ts'

const VIEWER = 'did:plc:viewer'
const FRIEND = 'did:plc:friend'
const STRANGER = 'did:plc:stranger'
// A second friend, known only from the follow graph (VEN-1086).
const PAL = 'did:plc:pal'

// Only `did` is read by the scope resolution; the walks are injected.
const session = { did: VIEWER } as AtprotoSession

function going(
  actor: string,
  n: number,
  publisher = 'did:plc:venue',
): ActivityEntry {
  return {
    kind: 'going',
    uri: `at://${publisher}/community.lexicon.calendar.event/e${n}`,
    at: new Date(Date.UTC(2026, 9, 1, 0, 0, n)).toISOString(),
    actor,
  }
}

const deps = (overrides: Partial<ScopeDeps> = {}): ScopeDeps => ({
  listFollowedDids: async () => [],
  fetchFollowedAmong: async () => new Set([FRIEND]),
  // Empty by default, so the pre-VEN-1086 cases read as they did.
  loadFollowedPublishers: async () => [],
  ...overrides,
})

describe('resolveScopedActivity', () => {
  it('passes a signed-out viewer through unscoped, cut to the limit', async () => {
    const candidates = [
      going(STRANGER, 3),
      going(FRIEND, 2),
      going(STRANGER, 1),
    ]
    const out = await resolveScopedActivity(null, candidates, 2)
    expect(out).toEqual({
      followedDids: [],
      friendDids: [],
      entries: candidates.slice(0, 2),
      degraded: false,
    })
  })

  it('cuts to the limit after scoping, so a burst cannot starve a follower', async () => {
    // A network-wide stranger burst ahead of the friend's item: a page cut
    // before scoping would never reach it.
    const burst = Array.from({ length: 10 }, (_, i) => going(STRANGER, 20 - i))
    const candidates = [...burst, going(FRIEND, 1)]
    const out = await resolveScopedActivity(session, candidates, 2, deps())
    expect(out.entries).toEqual([going(FRIEND, 1)])
    expect(out.degraded).toBe(false)
  })

  it("keeps the viewer's own actions even with an empty follow graph", async () => {
    const out = await resolveScopedActivity(
      session,
      [going(VIEWER, 2), going(STRANGER, 1)],
      10,
      deps({ fetchFollowedAmong: async () => new Set<string>() }),
    )
    expect(out.entries).toEqual([going(VIEWER, 2)])
  })

  it('asks the Bluesky walk only about actors the venue scope did not keep', async () => {
    // The walk is the feature's whole appview budget: actors already kept by
    // a followed venue's event, or the viewer themself, must not widen it.
    const asked: string[][] = []
    const candidates = [
      going(VIEWER, 4, 'did:plc:other'),
      going(STRANGER, 3), // kept by the followed venue — no follow check
      going(FRIEND, 2, 'did:plc:other'),
      going(STRANGER, 1, 'did:plc:other'),
    ]
    const out = await resolveScopedActivity(
      session,
      candidates,
      10,
      deps({
        listFollowedDids: async () => ['did:plc:venue'],
        fetchFollowedAmong: async (_viewer, dids) => {
          asked.push(dids)
          return new Set([FRIEND])
        },
      }),
    )
    expect(asked).toEqual([[FRIEND, STRANGER]])
    expect(out.entries).toEqual([
      going(VIEWER, 4, 'did:plc:other'),
      going(STRANGER, 3),
      going(FRIEND, 2, 'did:plc:other'),
    ])
  })

  it('returns the venue-follow walk for the caller to compose the feed from', async () => {
    const out = await resolveScopedActivity(
      session,
      [],
      10,
      deps({
        listFollowedDids: async () => ['did:plc:venue'],
      }),
    )
    expect(out.followedDids).toEqual(['did:plc:venue'])
  })

  it('degrades (not narrows) when the Bluesky follow walk fails', async () => {
    const out = await resolveScopedActivity(
      session,
      [going(FRIEND, 1)],
      10,
      deps({
        fetchFollowedAmong: async () => {
          throw new Error('appview down')
        },
        listFollowedDids: async () => ['did:plc:venue'],
      }),
    )
    expect(out).toEqual({
      followedDids: ['did:plc:venue'],
      friendDids: [],
      entries: [],
      degraded: true,
    })
  })

  it('reports the friends it resolved, without the viewer among them', async () => {
    // The feed reads this to say "your friends are going" (VEN-1017), and
    // the viewer is in actorDids only because they follow themself — their
    // own RSVP is not friend activity.
    const out = await resolveScopedActivity(
      session,
      [going(VIEWER, 2, 'did:plc:other'), going(FRIEND, 1, 'did:plc:other')],
      10,
      deps(),
    )
    expect(out.friendDids).toEqual([FRIEND])
  })

  it('reports no friends when the walk found none', async () => {
    const out = await resolveScopedActivity(
      session,
      [going(STRANGER, 1, 'did:plc:other')],
      10,
      deps({ fetchFollowedAmong: async () => new Set<string>() }),
    )
    expect(out.friendDids).toEqual([])
  })

  it('lets a venue-follow walk failure throw through to the caller', async () => {
    await expect(
      resolveScopedActivity(
        session,
        [],
        10,
        deps({
          listFollowedDids: async () => {
            throw new Error('pds down')
          },
        }),
      ),
    ).rejects.toThrow('pds down')
  })
})

describe('resolveScopedActivity followed publishers (VEN-1086)', () => {
  it('reports nothing about the publishers read — that is the feed-leg owner’s job', async () => {
    // These DIDs are the feed leg's content and only a decoration here, so the
    // feed reports its own copy (startForYouReads) rather than sharing one
    // verdict with this column.
    const out = await resolveScopedActivity(
      session,
      [],
      10,
      deps({ loadFollowedPublishers: async () => [PAL] }),
    )
    expect(out).not.toHaveProperty('publishersDegraded')
    expect(out.degraded).toBe(false)
  })

  it('recognizes a friend the venue scope kept, when they are also a publisher', async () => {
    // PAL only RSVPs at a venue the viewer follows, so getRelationships was
    // never asked about them (VEN-1026). Being a publisher the viewer follows
    // is what rescues them; a friend who publishes nothing still does not.
    const out = await resolveScopedActivity(
      session,
      [going(PAL, 1)],
      10,
      deps({
        listFollowedDids: async () => ['did:plc:venue'],
        fetchFollowedAmong: async () => new Set<string>(),
        loadFollowedPublishers: async () => [PAL],
      }),
    )
    expect(out.friendDids).toEqual([PAL])
  })

  it('unions both sources rather than replacing one with the other', async () => {
    // Neither source can produce a false friend and both can be short, so the
    // union only ever recognizes more people.
    const out = await resolveScopedActivity(
      session,
      [going(FRIEND, 2, 'did:plc:other'), going(PAL, 1)],
      10,
      deps({
        listFollowedDids: async () => ['did:plc:venue'],
        loadFollowedPublishers: async () => [PAL],
      }),
    )
    expect([...out.friendDids].sort()).toEqual([FRIEND, PAL].sort())
  })

  it('never makes the viewer their own friend from the publishers set', async () => {
    // A viewer who publishes events and follows themself is in the set, and
    // their own RSVP is not friend activity.
    const out = await resolveScopedActivity(
      session,
      [going(VIEWER, 1, 'did:plc:other')],
      10,
      deps({
        fetchFollowedAmong: async () => new Set<string>(),
        loadFollowedPublishers: async () => [VIEWER, PAL],
      }),
    )
    expect(out.friendDids).toEqual([])
  })

  it('does not promote a followed account that is not on the page', async () => {
    // friendDids is "the friends on this page", which name priority and the
    // badge depend on. The feed's own leg reads the full set itself.
    const out = await resolveScopedActivity(
      session,
      [going(STRANGER, 1, 'did:plc:other')],
      10,
      deps({
        fetchFollowedAmong: async () => new Set<string>(),
        loadFollowedPublishers: async () => [PAL],
      }),
    )
    expect(out.friendDids).toEqual([])
  })

  it('loses only its own leg when the publishers read fails', async () => {
    // The column is built from the relationships walk, which succeeded.
    const out = await resolveScopedActivity(
      session,
      [going(FRIEND, 1, 'did:plc:other')],
      10,
      deps({
        loadFollowedPublishers: async () => {
          throw new Error('appview down')
        },
      }),
    )
    expect(out.degraded).toBe(false)
    expect(out.friendDids).toEqual([FRIEND])
    expect(out.entries).toEqual([going(FRIEND, 1, 'did:plc:other')])
  })

  it('reads the publishers for the viewer, beside the venue walk and not behind it', async () => {
    // On a cache miss this is an appview round trip; serializing it after the
    // PDS one would add the two latencies instead of overlapping them.
    const order: string[] = []
    let releaseVenues: () => void = () => {}
    const venuesGate = new Promise<void>((resolve) => {
      releaseVenues = resolve
    })
    const asked: string[] = []
    const scoped = resolveScopedActivity(
      session,
      [],
      10,
      deps({
        listFollowedDids: async () => {
          order.push('venues:start')
          await venuesGate
          order.push('venues:end')
          return []
        },
        loadFollowedPublishers: async (viewerDid: string) => {
          asked.push(viewerDid)
          order.push('publishers')
          return [PAL]
        },
      }),
    )
    // It has to have run while the venue walk was still blocked.
    await Promise.resolve()
    releaseVenues()
    await scoped
    expect(asked).toEqual([VIEWER])
    expect(order).toEqual(['publishers', 'venues:start', 'venues:end'])
  })

  it('does not wait out the publishers read to report a degraded column', async () => {
    // Already `.catch`ed, and a degraded column has nothing left to do with
    // it: blocking on a cold read would delay a discarded result.
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const out = await resolveScopedActivity(
      session,
      [going(FRIEND, 1, 'did:plc:other')],
      10,
      deps({
        fetchFollowedAmong: async () => {
          throw new Error('appview down')
        },
        loadFollowedPublishers: async () => {
          await gate
          return [PAL]
        },
      }),
    )
    expect(out.degraded).toBe(true)
    // Only now, after the answer is already in hand.
    release()
  })

  it('never lets the publishers set decide which entries the column admits', async () => {
    // Admission comes from getRelationships alone: sourcing it from the cached
    // set would let a stale or failed read remove entries while `degraded`
    // stayed false.
    const entries = [going(PAL, 1, 'did:plc:other')]
    const withPublishers = await resolveScopedActivity(
      session,
      entries,
      10,
      deps({
        fetchFollowedAmong: async () => new Set<string>(),
        loadFollowedPublishers: async () => [PAL],
      }),
    )
    const withoutPublishers = await resolveScopedActivity(
      session,
      entries,
      10,
      deps({
        fetchFollowedAmong: async () => new Set<string>(),
        loadFollowedPublishers: async () => {
          throw new Error('appview down')
        },
      }),
    )
    // The same column either way, with the friend named only while the set is
    // there.
    expect(withPublishers.entries).toEqual(withoutPublishers.entries)
    expect(withPublishers.friendDids).toEqual([PAL])
    expect(withoutPublishers.friendDids).toEqual([])
    expect(withoutPublishers.degraded).toBe(false)
  })

  it('answers without the widening when there is no publishers answer', async () => {
    // What /activity passes: the cached set only, which is absent until the For
    // You page has filled it.
    const out = await resolveScopedActivity(
      session,
      [going(PAL, 1, 'did:plc:other')],
      10,
      deps({
        fetchFollowedAmong: async () => new Set<string>(),
        loadFollowedPublishers: async () => null,
      }),
    )
    expect(out.friendDids).toEqual([])
    expect(out.degraded).toBe(false)
  })

  it('does not repeat a friend both sources name', async () => {
    const out = await resolveScopedActivity(
      session,
      [going(FRIEND, 1, 'did:plc:other')],
      10,
      deps({
        loadFollowedPublishers: async () => [FRIEND],
      }),
    )
    expect(out.friendDids).toEqual([FRIEND])
  })
})
