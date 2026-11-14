import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applyCommit,
  canJoinReplay,
  computeReplayCursorMs,
  ensureFresh,
  forceReplay,
  ingestThenTrim,
  readTimeUs,
  shouldSkipPostMessage,
} from './jetstream.ts'
import type { CommitWriters, JetstreamMessage } from './jetstream.ts'
import { DEFAULT_EVENT_COLLECTIONS } from './parse.ts'

const DAY = 24 * 60 * 60 * 1000
const NOW = 1_700_000_000_000

const DID = 'did:plc:venue123'
const EVENT_COLLECTION = 'community.lexicon.calendar.event'
const EXTRAS = 'com.venuecms.event.extras'

// Pass the collection set explicitly so the suite does not depend on the
// env-derived module state (JETSTREAM_COLLECTIONS); building it from
// DEFAULT_EVENT_COLLECTIONS keeps the default config under test too.
const COLLECTIONS: ReadonlySet<string> = new Set(DEFAULT_EVENT_COLLECTIONS)

function writers() {
  return {
    upsertEvent: vi.fn<CommitWriters['upsertEvent']>(async () => undefined),
    deleteEvent: vi.fn<CommitWriters['deleteEvent']>(async () => undefined),
    upsertExtras: vi.fn<CommitWriters['upsertExtras']>(async () => undefined),
    deleteExtras: vi.fn<CommitWriters['deleteExtras']>(async () => undefined),
    setVenuePresence: vi.fn<CommitWriters['setVenuePresence']>(
      async () => undefined,
    ),
    deleteVenuePresence: vi.fn<CommitWriters['deleteVenuePresence']>(
      async () => undefined,
    ),
    upsertRsvpActivity: vi.fn<CommitWriters['upsertRsvpActivity']>(
      async () => undefined,
    ),
    deleteRsvpActivity: vi.fn<CommitWriters['deleteRsvpActivity']>(
      async () => undefined,
    ),
    upsertPostActivity: vi.fn<CommitWriters['upsertPostActivity']>(
      async () => undefined,
    ),
    deletePostActivity: vi.fn<CommitWriters['deletePostActivity']>(
      async () => undefined,
    ),
    rememberRepo: vi.fn<CommitWriters['rememberRepo']>(),
  }
}

function commitMsg(
  commit: NonNullable<JetstreamMessage['commit']>,
): JetstreamMessage {
  return { did: DID, time_us: NOW * 1000, kind: 'commit', commit }
}

describe('applyCommit', () => {
  it('upserts a parsed community lexicon event on create', async () => {
    const w = writers()
    const p = applyCommit(
      commitMsg({
        operation: 'create',
        collection: EVENT_COLLECTION,
        rkey: 'abc',
        cid: 'cid1',
        record: {
          name: 'Warehouse Night',
          createdAt: '2026-10-01T00:00:00Z',
          startsAt: '2026-10-10T20:00:00Z',
          tags: ['techno'],
        },
      }),
      w,
      COLLECTIONS,
    )
    expect(p).not.toBeNull()
    await p
    expect(w.rememberRepo).toHaveBeenCalledWith(DID)
    expect(w.upsertEvent).toHaveBeenCalledTimes(1)
    const event = w.upsertEvent.mock.calls[0][0]
    expect(event.uri).toBe(`at://${DID}/${EVENT_COLLECTION}/abc`)
    expect(event.name).toBe('Warehouse Night')
    expect(event.tags).toEqual(['techno'])
    expect(event.source).toBe('atproto')
  })

  it('upserts on update', async () => {
    const w = writers()
    await applyCommit(
      commitMsg({
        operation: 'update',
        collection: EVENT_COLLECTION,
        rkey: 'abc',
        record: { name: 'Renamed', createdAt: '2026-10-01T00:00:00Z' },
      }),
      w,
      COLLECTIONS,
    )
    expect(w.upsertEvent).toHaveBeenCalledTimes(1)
    expect(w.upsertEvent.mock.calls[0][0].name).toBe('Renamed')
  })

  it('ingests the secondary smokesignal collection from the default set', async () => {
    const w = writers()
    await applyCommit(
      commitMsg({
        operation: 'create',
        collection: 'events.smokesignal.calendar.event',
        rkey: 'sm1',
        record: { name: 'Smoke Show', createdAt: '2026-10-01T00:00:00Z' },
      }),
      w,
      COLLECTIONS,
    )
    expect(w.upsertEvent).toHaveBeenCalledTimes(1)
    expect(w.upsertEvent.mock.calls[0][0].uri).toBe(
      `at://${DID}/events.smokesignal.calendar.event/sm1`,
    )
  })

  it('deletes an event by its at:// uri', async () => {
    const w = writers()
    await applyCommit(
      commitMsg({
        operation: 'delete',
        collection: EVENT_COLLECTION,
        rkey: 'abc',
      }),
      w,
      COLLECTIONS,
    )
    expect(w.deleteEvent).toHaveBeenCalledWith(
      `at://${DID}/${EVENT_COLLECTION}/abc`,
    )
    expect(w.upsertEvent).not.toHaveBeenCalled()
  })

  it('skips an unparseable event record without writing', async () => {
    const w = writers()
    const p = applyCommit(
      commitMsg({
        operation: 'create',
        collection: EVENT_COLLECTION,
        rkey: 'abc',
        record: { createdAt: '2026-10-01T00:00:00Z' }, // no name
      }),
      w,
      COLLECTIONS,
    )
    expect(p).toBeNull()
    expect(w.upsertEvent).not.toHaveBeenCalled()
    // The repo is still worth remembering for backfill.
    expect(w.rememberRepo).toHaveBeenCalledWith(DID)
  })

  it('upserts extras to the explicit event strong ref’s (did, rkey)', async () => {
    const w = writers()
    await applyCommit(
      commitMsg({
        operation: 'create',
        collection: EXTRAS,
        rkey: 'abc',
        record: {
          event: `at://${DID}/${EVENT_COLLECTION}/other`,
          artists: [
            { name: 'DJ B', order: 1 },
            { name: 'DJ A', order: 0 },
          ],
        },
      }),
      w,
      COLLECTIONS,
    )
    expect(w.upsertExtras).toHaveBeenCalledTimes(1)
    const [target, extras] = w.upsertExtras.mock.calls[0]
    expect(target).toEqual({ did: DID, rkey: 'other' })
    expect(extras.artists.map((a) => a.name)).toEqual(['DJ A', 'DJ B'])
    expect(w.rememberRepo).toHaveBeenCalledWith(DID)
  })

  it('writes one same-rkey home when extras lack an event ref', async () => {
    const w = writers()
    await applyCommit(
      commitMsg({
        operation: 'update',
        collection: EXTRAS,
        rkey: 'abc',
        record: { artists: [{ name: 'Solo' }] },
      }),
      w,
      COLLECTIONS,
    )
    // Extras are keyed by (did, rkey), so the commit needs no idea which
    // collection the target event lives in — no per-collection fan-out.
    expect(w.upsertExtras).toHaveBeenCalledTimes(1)
    expect(w.upsertExtras.mock.calls[0][0]).toEqual({ did: DID, rkey: 'abc' })
  })

  it('carries the sidecar venue name through to the writer', async () => {
    // Live traffic and a replayed walk must agree about what a sidecar means
    // (both go through toExtras), or the venue name on an event would depend
    // on which path ingested it (VEN-1027).
    const w = writers()
    await applyCommit(
      commitMsg({
        operation: 'create',
        collection: EXTRAS,
        rkey: 'abc',
        record: { artists: [], venue: { name: 'FRIM' } },
      }),
      w,
      COLLECTIONS,
    )
    expect(w.upsertExtras).toHaveBeenCalledWith(
      { did: DID, rkey: 'abc' },
      { artists: [], venueName: 'FRIM' },
    )
  })

  it("drops a venue name a sidecar claims over another repo's event", async () => {
    // The commit's own repo is DID; the strong ref points elsewhere, so the
    // lineup still lands (VEN-838's trade) but the attribution does not.
    const w = writers()
    await applyCommit(
      commitMsg({
        operation: 'create',
        collection: EXTRAS,
        rkey: 'abc',
        record: {
          event: 'at://did:plc:victim/community.lexicon.calendar.event/abc',
          artists: [{ name: 'Solo' }],
          venue: { name: 'Not Theirs' },
        },
      }),
      w,
      COLLECTIONS,
    )
    expect(w.upsertExtras).toHaveBeenCalledWith(
      { did: 'did:plc:victim', rkey: 'abc' },
      { artists: [{ name: 'Solo', order: 0 }] },
    )
  })

  it('deletes the one same-rkey home (deletes carry no record)', async () => {
    const w = writers()
    await applyCommit(
      commitMsg({ operation: 'delete', collection: EXTRAS, rkey: 'abc' }),
      w,
      COLLECTIONS,
    )
    expect(w.deleteExtras).toHaveBeenCalledTimes(1)
    expect(w.deleteExtras.mock.calls[0][0]).toEqual({ did: DID, rkey: 'abc' })
    expect(w.deleteEvent).not.toHaveBeenCalled()
  })

  it('ignores non-commit messages', () => {
    const w = writers()
    const p = applyCommit(
      { did: DID, kind: 'identity', time_us: 1 },
      w,
      COLLECTIONS,
    )
    expect(p).toBeNull()
    expect(w.rememberRepo).not.toHaveBeenCalled()
  })

  it('ignores unknown collections entirely', () => {
    const w = writers()
    const p = applyCommit(
      commitMsg({
        operation: 'create',
        collection: 'app.bsky.feed.post',
        rkey: 'abc',
        record: { text: 'hi' },
      }),
      w,
      COLLECTIONS,
    )
    expect(p).toBeNull()
    expect(w.rememberRepo).not.toHaveBeenCalled()
    expect(w.upsertEvent).not.toHaveBeenCalled()
  })

  it('ignores a commit missing did or rkey', () => {
    const w = writers()
    expect(
      applyCommit(
        {
          kind: 'commit',
          commit: { operation: 'create', collection: EVENT_COLLECTION },
        },
        w,
        COLLECTIONS,
      ),
    ).toBeNull()
    expect(w.upsertEvent).not.toHaveBeenCalled()
  })
})

describe('computeReplayCursorMs', () => {
  it('starts historyDays back on a cold start', () => {
    expect(computeReplayCursorMs(null, NOW, 7, 30)).toBe(NOW - 7 * DAY)
  })

  it('resumes from the stored cursor when it is recent', () => {
    const stored = NOW - 2 * DAY
    expect(computeReplayCursorMs(stored, NOW, 7, 30)).toBe(stored)
  })

  it('caps a stale stored cursor at maxLookbackDays so backfill stays reachable', () => {
    const stored = NOW - 200 * DAY
    expect(computeReplayCursorMs(stored, NOW, 7, 30)).toBe(NOW - 30 * DAY)
  })

  it('caps a cold start when historyDays exceeds maxLookbackDays', () => {
    expect(computeReplayCursorMs(null, NOW, 180, 30)).toBe(NOW - 30 * DAY)
  })

  it('never returns a cursor in the future', () => {
    expect(computeReplayCursorMs(NOW + 5 * DAY, NOW, 7, 30)).toBe(NOW)
  })
})

describe('applyCommit posts (VEN-867)', () => {
  const POST = 'app.bsky.feed.post'
  const EVENT_URI = `at://${DID}/community.lexicon.calendar.event/ev1`

  function postRecord(embed?: unknown): Record<string, unknown> {
    return {
      $type: POST,
      text: 'come!',
      createdAt: '2026-10-05T10:00:00.000Z',
      ...(embed !== undefined ? { embed } : {}),
    }
  }

  const eventEmbed = {
    $type: 'app.bsky.embed.record',
    record: { uri: EVENT_URI, cid: 'cid-ev' },
  }

  it('upserts post activity for a create quoting an indexed-collection event', async () => {
    const w = writers()
    await applyCommit(
      commitMsg({
        operation: 'create',
        collection: POST,
        rkey: 'p1',
        record: postRecord(eventEmbed),
      }),
      w,
      COLLECTIONS,
    )
    expect(w.upsertPostActivity).toHaveBeenCalledWith({
      actor: DID,
      rkey: 'p1',
      uri: EVENT_URI,
      text: 'come!',
      createdAt: '2026-10-05T10:00:00.000Z',
    })
    // A user posting is not an event repo — it must not enter the backfill
    // rotation.
    expect(w.rememberRepo).not.toHaveBeenCalled()
  })

  it('touches no writer for a create without an event quote', async () => {
    const w = writers()
    const result = applyCommit(
      commitMsg({
        operation: 'create',
        collection: POST,
        rkey: 'p1',
        record: postRecord(),
      }),
      w,
      COLLECTIONS,
    )
    // The socket-side volume filter: the overwhelming majority of posts
    // must cost nothing — not even a delete probe.
    expect(result).toBeNull()
    expect(w.upsertPostActivity).not.toHaveBeenCalled()
    expect(w.deletePostActivity).not.toHaveBeenCalled()
  })

  it('ignores quotes of records outside the event collections', async () => {
    const w = writers()
    const result = applyCommit(
      commitMsg({
        operation: 'create',
        collection: POST,
        rkey: 'p1',
        record: postRecord({
          $type: 'app.bsky.embed.record',
          record: { uri: `at://${DID}/app.bsky.feed.post/x`, cid: 'c' },
        }),
      }),
      w,
      COLLECTIONS,
    )
    expect(result).toBeNull()
    expect(w.upsertPostActivity).not.toHaveBeenCalled()
  })

  it('clears post activity when an update dropped its event quote', async () => {
    const w = writers()
    await applyCommit(
      commitMsg({
        operation: 'update',
        collection: POST,
        rkey: 'p1',
        record: postRecord(),
      }),
      w,
      COLLECTIONS,
    )
    expect(w.deletePostActivity).toHaveBeenCalledWith(DID, 'p1')
  })

  it('clears post activity on delete', async () => {
    const w = writers()
    await applyCommit(
      commitMsg({ operation: 'delete', collection: POST, rkey: 'p1' }),
      w,
      COLLECTIONS,
    )
    expect(w.deletePostActivity).toHaveBeenCalledWith(DID, 'p1')
    expect(w.upsertPostActivity).not.toHaveBeenCalled()
  })
})

describe('applyCommit venue presence', () => {
  const PROFILE = 'events.atoll.venue.profile'

  it('mirrors a presence create/update at the self rkey', async () => {
    const w = writers()
    const record = {
      $type: PROFILE,
      name: 'OHM',
      createdAt: '2026-10-01T00:00:00Z',
    }
    await applyCommit(
      commitMsg({
        operation: 'create',
        collection: PROFILE,
        rkey: 'self',
        record,
      }),
      w,
      COLLECTIONS,
    )
    expect(w.rememberRepo).toHaveBeenCalledWith(DID)
    expect(w.setVenuePresence).toHaveBeenCalledWith(DID, JSON.stringify(record))
    expect(w.upsertEvent).not.toHaveBeenCalled()
  })

  it('removes the mirror when the presence record is deleted', async () => {
    const w = writers()
    await applyCommit(
      commitMsg({ operation: 'delete', collection: PROFILE, rkey: 'self' }),
      w,
      COLLECTIONS,
    )
    expect(w.deleteVenuePresence).toHaveBeenCalledWith(DID)
    expect(w.setVenuePresence).not.toHaveBeenCalled()
  })

  it('ignores presence-collection records at other rkeys', async () => {
    const w = writers()
    const p = applyCommit(
      commitMsg({
        operation: 'create',
        collection: PROFILE,
        rkey: 'other',
        record: { name: 'X' },
      }),
      w,
      COLLECTIONS,
    )
    expect(p).toBeNull()
    expect(w.setVenuePresence).not.toHaveBeenCalled()
  })
})

describe('ingestThenTrim (VEN-835)', () => {
  it('sequences the backfill after the replay and the trim after both', async () => {
    // The walk must land last to stay authoritative: a replay cut off by its
    // hard timer writes an older version of any record edited after that
    // cutoff, and the rev-skip would then stamp the repo fully covered, so a
    // stale payload would never heal. The trim must come last of all — it
    // clears the evicted repos' cached revs, and a sweep worker finishing
    // afterwards would re-stamp one from its pre-trim snapshot.
    const order: string[] = []
    let releaseReplay = () => {}
    let releaseBackfill = () => {}
    const replayFn = () =>
      new Promise<void>((resolve) => {
        releaseReplay = () => {
          order.push('replay')
          resolve()
        }
      })
    const backfillFn = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          releaseBackfill = () => {
            order.push('backfill')
            resolve()
          }
        }),
    )
    const trimFn = vi.fn(async () => {
      order.push('trim')
    })
    const postReplayFn = vi.fn(async () => {
      order.push('posts')
    })

    const done = ingestThenTrim(backfillFn, {
      replayFn,
      trimFn,
      postReplayFn,
    })
    await Promise.resolve()
    // Neither the sweep nor the posts leg has started while the replay is
    // still writing.
    expect(backfillFn).not.toHaveBeenCalled()
    expect(postReplayFn).not.toHaveBeenCalled()
    releaseReplay()
    for (let i = 0; i < 8; i++) await Promise.resolve()
    expect(backfillFn).toHaveBeenCalledTimes(1)
    // The posts leg waits for the walk: post upserts are gated on their
    // quoted event existing, and a dropped post has no backfill to
    // recover through.
    expect(postReplayFn).not.toHaveBeenCalled()
    expect(trimFn).not.toHaveBeenCalled()
    releaseBackfill()
    await done
    expect(order).toEqual(['replay', 'backfill', 'posts', 'trim'])
  })

  // Stub every leg: the defaults open real sockets / hit the store.
  const base = {
    replayFn: async () => undefined,
    postReplayFn: async () => undefined,
    trimFn: async () => undefined,
  }

  it('still sweeps and trims when the replay fails', async () => {
    // A dead socket must not cost the cron its listRecords sweep.
    const backfillFn = vi.fn(async () => undefined)
    const trimFn = vi.fn(async () => undefined)
    await expect(
      ingestThenTrim(backfillFn, {
        ...base,
        replayFn: async () => {
          throw new Error('socket refused')
        },
        trimFn,
      }),
    ).resolves.toEqual({ replay: 'socket refused' })
    expect(backfillFn).toHaveBeenCalledTimes(1)
    expect(trimFn).toHaveBeenCalledTimes(1)
  })

  it('still sweeps and trims when the posts leg fails', async () => {
    const backfillFn = vi.fn(async () => undefined)
    const trimFn = vi.fn(async () => undefined)
    await expect(
      ingestThenTrim(backfillFn, {
        ...base,
        postReplayFn: async () => {
          throw new Error('posts socket refused')
        },
        trimFn,
      }),
    ).resolves.toEqual({ postReplay: 'posts socket refused' })
    expect(backfillFn).toHaveBeenCalledTimes(1)
    expect(trimFn).toHaveBeenCalledTimes(1)
  })

  it('still trims when the sweep fails', async () => {
    const trimFn = vi.fn(async () => undefined)
    await expect(
      ingestThenTrim(
        async () => {
          throw new Error('pds down')
        },
        { ...base, trimFn },
      ),
    ).resolves.toEqual({ backfill: 'pds down' })
    expect(trimFn).toHaveBeenCalledTimes(1)
  })

  it('does not reject when the trim fails', async () => {
    await expect(
      ingestThenTrim(async () => undefined, {
        ...base,
        trimFn: async () => {
          throw new Error('store down')
        },
      }),
    ).resolves.toEqual({ trim: 'store down' })
  })
})

describe('ensureFresh (VEN-835)', () => {
  function deps(overrides: Parameters<typeof ensureFresh>[0] = {}) {
    const setMetaFn = vi.fn(async () => undefined)
    const backfillFn = vi.fn(async (_batchSize?: number) => undefined)
    return {
      setMetaFn,
      backfillFn,
      base: {
        getMetaFn: async () => null,
        countEventsFn: async () => 0,
        leaseHeldFn: async () => false,
        setMetaFn,
        backfillFn,
        nowMs: NOW,
        // One memo per deps() call, through the same seam as the other
        // effects: the default is per-process module state, and inheriting
        // another test's verdict would make the suite order-dependent.
        memo: { freshUntilMs: 0 },
        ...overrides,
      },
    }
  }

  it('does nothing while the stored refresh stamp is fresh', async () => {
    const d = deps({ getMetaFn: async () => String(NOW - 1_000) })
    await ensureFresh(d.base)
    expect(d.setMetaFn).not.toHaveBeenCalled()
    expect(d.backfillFn).not.toHaveBeenCalled()
  })

  it('memoizes a fresh verdict for the rest of the proved window', async () => {
    // VEN-1047: the stamp read led every SSR read path serially; within the
    // window one read proved, re-reading can only answer fresh again.
    const getMetaFn = vi.fn(async () => String(NOW - 1_000))
    const d = deps({ getMetaFn })
    await ensureFresh(d.base)
    await ensureFresh(d.base)
    await ensureFresh({ ...d.base, nowMs: NOW + 30_000 })
    expect(getMetaFn).toHaveBeenCalledTimes(1)
    // Past what the stamp proved (stamped NOW-1s, 60s window), the verdict
    // expires and the stamp is read again.
    await ensureFresh({ ...d.base, nowMs: NOW + 60_000 })
    expect(getMetaFn).toHaveBeenCalledTimes(2)
  })

  it('does not memoize a failed stamp read', async () => {
    // A throwing read reports to its own caller (below) and must not plant
    // a verdict; the next caller re-asks the store.
    const getMetaFn = vi.fn(async (): Promise<string | null> => {
      throw new Error('store down')
    })
    const d = deps({ getMetaFn })
    await expect(ensureFresh(d.base)).rejects.toThrow('store down')
    await expect(ensureFresh(d.base)).rejects.toThrow('store down')
    expect(getMetaFn).toHaveBeenCalledTimes(2)
  })

  it('a stale verdict is not memoized while the store stays warm', async () => {
    // Warm-but-stale returns without stamping (the cron owns that sweep), so
    // nothing is proved and every call keeps consulting the store — the
    // behavior VEN-835 pinned, unchanged by the memo.
    const getMetaFn = vi.fn(async () => null)
    const d = deps({ getMetaFn, countEventsFn: async () => 5 })
    await ensureFresh(d.base)
    await ensureFresh(d.base)
    expect(getMetaFn).toHaveBeenCalledTimes(2)
  })

  it('the cold sweep stamp memoizes like a read-back of itself', async () => {
    // The stamp written before the sweep is the rate limit on re-paying the
    // budget; the memo mirrors it so the next render in this process skips
    // straight past the read.
    const getMetaFn = vi.fn(async () => null)
    const d = deps({ getMetaFn })
    await ensureFresh(d.base)
    expect(d.backfillFn).toHaveBeenCalledTimes(1)
    await ensureFresh(d.base)
    expect(getMetaFn).toHaveBeenCalledTimes(1)
    expect(d.backfillFn).toHaveBeenCalledTimes(1)
  })

  it('a failed stamp write does not memoize — the next render retries', async () => {
    // The stamp is the cross-instance rate limit; when it never landed,
    // other instances will re-enter the cold path, and this process must not
    // be the one place that stops re-reading. The re-read is also what makes
    // a failed-and-abandoned sweep recoverable on a single instance.
    const getMetaFn = vi.fn(async () => null)
    const d = deps({ getMetaFn })
    d.setMetaFn.mockImplementation(async () => {
      throw new Error('store down')
    })
    await ensureFresh(d.base)
    await ensureFresh(d.base)
    expect(getMetaFn).toHaveBeenCalledTimes(2)
  })

  it('clamps a clock-skewed stamp so the memo window stays bounded', async () => {
    // A stamp from a machine ahead of this one must not extend the memoized
    // window by the skew: the verdict holds for at most REFRESH_MS from the
    // local clock.
    const getMetaFn = vi.fn(async () => String(NOW + 50_000))
    const d = deps({ getMetaFn })
    await ensureFresh(d.base)
    await ensureFresh({ ...d.base, nowMs: NOW + 59_000 })
    expect(getMetaFn).toHaveBeenCalledTimes(1)
    await ensureFresh({ ...d.base, nowMs: NOW + 60_000 })
    expect(getMetaFn).toHaveBeenCalledTimes(2)
  })

  it('never starts a replay from a page render', async () => {
    // A page function gets ~15s; only /api/cron/replay has the 300s needed
    // for a ~55s replay. Starting one here would die mid-socket having made
    // partial out-of-order writes that the rev-skip then pins.
    const d = deps()
    await ensureFresh(d.base)
    // The only work is the bounded, batch-capped walk.
    expect(d.backfillFn).toHaveBeenCalledTimes(1)
    expect(d.backfillFn.mock.calls[0][0]).toBeTypeOf('number')
  })

  it('never blocks a warm render on the sweep budget', async () => {
    // The sweep blocks the render, so a warm-but-stale store must not pay it:
    // that would put the budget on the TTFB of every SSR path that outlived
    // the refresh window, for repos the cron is already sweeping.
    const d = deps({ countEventsFn: async () => 5 })
    await ensureFresh(d.base)
    expect(d.backfillFn).not.toHaveBeenCalled()
    expect(d.setMetaFn).not.toHaveBeenCalled()
  })

  it('skips the sweep while the cron holds the ingest lease', async () => {
    // A walk landing inside the cron's replay window gets overwritten by that
    // replay's older record versions.
    const d = deps({ leaseHeldFn: async () => true })
    await ensureFresh(d.base)
    expect(d.backfillFn).not.toHaveBeenCalled()
    expect(d.setMetaFn).not.toHaveBeenCalled()
  })

  it('skips the sweep when the lease probe fails, rather than racing blind', async () => {
    const d = deps({
      leaseHeldFn: async () => {
        throw new Error('store down')
      },
    })
    await ensureFresh(d.base)
    expect(d.backfillFn).not.toHaveBeenCalled()
  })

  it('reports a refresh failure to its own caller, every time', async () => {
    // One render reaches this from more than one server fn (VEN-862), which
    // invites collapsing concurrent callers onto a shared promise. It is not
    // collapsed: the sweep is already single-flighted by runBackfill, and a
    // shared promise would hand one caller's failure to another — which is
    // how fetchForYou decides `degraded`. Each caller gets its own answer.
    const boom = new Error('store down')
    const d = deps({
      getMetaFn: async () => {
        throw boom
      },
    })
    await expect(ensureFresh(d.base)).rejects.toThrow(boom)
    await expect(ensureFresh(d.base)).rejects.toThrow(boom)
  })

  it('stamps before sweeping so a cut-off sweep is not re-paid immediately', async () => {
    const order: string[] = []
    const d = deps()
    d.setMetaFn.mockImplementation(async () => {
      order.push('stamp')
    })
    d.backfillFn.mockImplementation(async () => {
      order.push('sweep')
    })
    await ensureFresh(d.base)
    expect(order).toEqual(['stamp', 'sweep'])
    expect(d.setMetaFn).toHaveBeenCalledWith('lastRefreshedAt', String(NOW))
  })

  it('returns once the budget expires even if the sweep is still running', async () => {
    // awaitWithBudget abandons a slow sweep so the view still renders.
    const d = deps({ backfillFn: () => new Promise<void>(() => {}) })
    vi.useFakeTimers()
    try {
      const done = ensureFresh(d.base)
      await vi.advanceTimersByTimeAsync(10_000)
      await expect(done).resolves.toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('canJoinReplay (VEN-835)', () => {
  const STALE = 110_000

  it('joins a replay that is still within its own hard cap', () => {
    expect(canJoinReplay(NOW - 10_000, NOW, STALE)).toBe(true)
  })

  it('abandons a replay promise left behind by a frozen invocation', () => {
    // The guard lives on globalThis, so a serverless function frozen
    // mid-replay hands the next invocation a promise that never settles —
    // and the trim and the cron response both await it.
    expect(canJoinReplay(NOW - STALE, NOW, STALE)).toBe(false)
    expect(canJoinReplay(NOW - 10 * STALE, NOW, STALE)).toBe(false)
  })

  it('starts a replay when there is none in flight', () => {
    expect(canJoinReplay(null, NOW, STALE)).toBe(false)
  })
})

describe('applyCommit rsvp dispatch', () => {
  const RSVP = 'community.lexicon.calendar.rsvp'
  const SUBJECT = `at://did:plc:venue/${EVENT_COLLECTION}/evt1`

  function rsvpRecord(status: string, subjectUri: string = SUBJECT) {
    return {
      $type: RSVP,
      subject: { uri: subjectUri, cid: 'cid-subj' },
      status,
      createdAt: '2026-10-02T00:00:00Z',
    }
  }

  it('routes a create to upsertRsvpActivity with the parsed payload', async () => {
    const w = writers()
    const p = applyCommit(
      commitMsg({
        operation: 'create',
        collection: RSVP,
        rkey: 'r1',
        record: rsvpRecord(`${RSVP}#going`),
      }),
      w,
      COLLECTIONS,
    )
    expect(p).not.toBeNull()
    await p
    expect(w.upsertRsvpActivity).toHaveBeenCalledWith({
      actor: DID,
      rkey: 'r1',
      uri: SUBJECT,
      status: 'going',
      createdAt: '2026-10-02T00:00:00Z',
    })
    // The actor is a user, not an event repo — it must not enter discovery.
    expect(w.rememberRepo).not.toHaveBeenCalled()
  })

  it('accepts a bare status token', async () => {
    const w = writers()
    await applyCommit(
      commitMsg({
        operation: 'update',
        collection: RSVP,
        rkey: 'r1',
        record: rsvpRecord('interested'),
      }),
      w,
      COLLECTIONS,
    )
    expect(w.upsertRsvpActivity).toHaveBeenCalledTimes(1)
    expect(w.upsertRsvpActivity.mock.calls[0][0].status).toBe('interested')
  })

  it('clears instead of upserting when the subject is not an event record', async () => {
    const w = writers()
    await applyCommit(
      commitMsg({
        operation: 'update',
        collection: RSVP,
        rkey: 'r1',
        record: rsvpRecord(
          `${RSVP}#going`,
          'at://did:plc:x/app.bsky.feed.post/abc',
        ),
      }),
      w,
      COLLECTIONS,
    )
    expect(w.upsertRsvpActivity).not.toHaveBeenCalled()
    // The record is the actor's latest intent; whatever its old version
    // put in the log must not linger as a stale "going" item.
    expect(w.deleteRsvpActivity).toHaveBeenCalledWith(DID, 'r1')
  })

  it('clears instead of upserting on an unknown status token', async () => {
    const w = writers()
    await applyCommit(
      commitMsg({
        operation: 'create',
        collection: RSVP,
        rkey: 'r1',
        record: rsvpRecord('maybe'),
      }),
      w,
      COLLECTIONS,
    )
    expect(w.upsertRsvpActivity).not.toHaveBeenCalled()
    expect(w.deleteRsvpActivity).toHaveBeenCalledWith(DID, 'r1')
  })

  it('routes a delete to deleteRsvpActivity', async () => {
    const w = writers()
    await applyCommit(
      commitMsg({ operation: 'delete', collection: RSVP, rkey: 'r1' }),
      w,
      COLLECTIONS,
    )
    expect(w.deleteRsvpActivity).toHaveBeenCalledWith(DID, 'r1')
  })
})

describe('posts socket parse filter (VEN-867 review)', () => {
  // Realistic compact frames, as jetstream emits them.
  const frame = (commit: Record<string, unknown>) =>
    JSON.stringify({ did: DID, time_us: 123, kind: 'commit', commit })

  it('keeps creates whose embed quotes an event collection', () => {
    const quoting = frame({
      operation: 'create',
      collection: 'app.bsky.feed.post',
      rkey: 'p1',
      record: {
        text: 'come!',
        embed: {
          $type: 'app.bsky.embed.record',
          record: { uri: `at://${DID}/${EVENT_COLLECTION}/r`, cid: 'c' },
        },
      },
    })
    expect(shouldSkipPostMessage(quoting, COLLECTIONS)).toBe(false)
  })

  it('skips the ordinary create bulk — no embed, or a non-event quote', () => {
    expect(
      shouldSkipPostMessage(
        frame({ operation: 'create', record: { text: 'hi' } }),
        COLLECTIONS,
      ),
    ).toBe(true)
    expect(
      shouldSkipPostMessage(
        frame({
          operation: 'create',
          record: {
            embed: {
              $type: 'app.bsky.embed.record',
              record: { uri: `at://${DID}/app.bsky.feed.post/x`, cid: 'c' },
            },
          },
        }),
        COLLECTIONS,
      ),
    ).toBe(true)
  })

  it('never skips deletes, updates, or unrecognized operations', () => {
    // Deletes carry no body to inspect; updates must reach the clearing
    // path even when the new record no longer mentions an event; anything
    // unrecognized parses so wire drift fails open.
    expect(
      shouldSkipPostMessage(
        frame({ operation: 'delete', rkey: 'p1' }),
        COLLECTIONS,
      ),
    ).toBe(false)
    expect(
      shouldSkipPostMessage(
        frame({ operation: 'update', record: { text: 'edited away' } }),
        COLLECTIONS,
      ),
    ).toBe(false)
    expect(shouldSkipPostMessage('{"kind":"identity"}', COLLECTIONS)).toBe(
      false,
    )
  })

  it('reads time_us from skipped raw messages for the cursor', () => {
    expect(readTimeUs('{"did":"x","time_us":1700000000000123}')).toBe(
      1700000000000123,
    )
    expect(readTimeUs('{"did":"x"}')).toBe(0)
  })
})

describe('forceReplay write-probe preflight', () => {
  // These run against the memory store (no REDIS_URL in tests); reset it so
  // one test's lease or meta writes can't leak into the next.
  beforeEach(() => {
    const g = globalThis as Record<string, unknown>
    delete g['__venue_events_memory_store__']
  })

  it('stands down fast and loud when the store refuses writes', async () => {
    // Production regression (redis at maxmemory): every write fails, so every
    // ingest leg is doomed — but the pipeline used to grind on until the
    // platform killed it at maxDuration, losing the status JSON that is the
    // cron log's only failure signal. The probe fails the run immediately
    // with the store error in the report, after giving the trim — deletes
    // are the one command class an OOM redis still accepts — one shot at
    // freeing memory.
    const setMetaFn = vi.fn(async () => {
      throw new Error("OOM command not allowed when used memory > 'maxmemory'")
    })
    const trimFn = vi.fn(async () => {})
    const replayFn = vi.fn(async () => {})
    const backfillFn = vi.fn(async () => {})
    const result = await forceReplay({
      setMetaFn,
      trimFn,
      replayFn,
      backfillFn,
    })
    expect(result.ok).toBe(false)
    expect(result.failed?.store).toContain('OOM')
    expect(trimFn).toHaveBeenCalledTimes(1)
    expect(replayFn).not.toHaveBeenCalled()
    expect(backfillFn).not.toHaveBeenCalled()
  })

  it('runs the pipeline when the preflight trim unblocks the store', async () => {
    let metaWrites = 0
    const setMetaFn = vi.fn(async () => {
      if (metaWrites++ === 0) throw new Error('OOM command not allowed')
    })
    const trimFn = vi.fn(async () => {})
    const replayFn = vi.fn(async () => {})
    const postReplayFn = vi.fn(async () => {})
    const backfillFn = vi.fn(
      async (_batchSize?: number, _deadlineMs?: number) => {},
    )
    const result = await forceReplay({
      setMetaFn,
      trimFn,
      replayFn,
      postReplayFn,
      backfillFn,
    })
    expect(result.ok).toBe(true)
    expect(replayFn).toHaveBeenCalledTimes(1)
    // Preflight trim plus the pipeline's own trim leg.
    expect(trimFn).toHaveBeenCalledTimes(2)
    // The sweep rides a wall-clock deadline (uncapped batch) so the run
    // always returns its status report before the platform's maxDuration.
    expect(backfillFn).toHaveBeenCalledTimes(1)
    expect(backfillFn.mock.calls[0][0]).toBeUndefined()
    expect(backfillFn.mock.calls[0][1]).toBeTypeOf('number')
    // A store thrashing at its maxmemory boundary heals every tick and would
    // otherwise never surface: the original refusal rides the ok report.
    expect(result.healed).toContain('OOM')
  })
})
