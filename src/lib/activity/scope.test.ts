import { describe, expect, it } from 'vitest'
import { resolveScopedActivity } from './scope'
import type { ScopeDeps } from './scope'
import type { AtprotoSession } from '#/lib/auth/session'
import type { ActivityEntry } from './types'

const VIEWER = 'did:plc:viewer'
const FRIEND = 'did:plc:friend'
const STRANGER = 'did:plc:stranger'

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
