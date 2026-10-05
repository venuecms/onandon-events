import { describe, expect, it, vi } from 'vitest'
import {
  applyCommit,
  canJoinReplay,
  computeReplayCursorMs,
  ensureFresh,
  ingestThenTrim,
} from './jetstream'
import type { CommitWriters, JetstreamMessage } from './jetstream'
import { DEFAULT_EVENT_COLLECTIONS } from './parse'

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

  it('upserts extras to the explicit event strong ref', async () => {
    const w = writers()
    const target = `at://${DID}/${EVENT_COLLECTION}/other`
    await applyCommit(
      commitMsg({
        operation: 'create',
        collection: EXTRAS,
        rkey: 'abc',
        record: {
          event: target,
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
    const [uri, artists] = w.upsertExtras.mock.calls[0]
    expect(uri).toBe(target)
    expect(artists.map((a) => a.name)).toEqual(['DJ A', 'DJ B'])
    expect(w.rememberRepo).toHaveBeenCalledWith(DID)
  })

  it('falls back to one same-rkey candidate per configured collection when extras lack an event ref', async () => {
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
    // The commit can't say which collection the target event lives in, so
    // every configured collection gets the write; only the candidate that
    // joins to a real event ever surfaces at read time.
    expect(w.upsertExtras.mock.calls.map((c) => c[0]).sort()).toEqual(
      [...COLLECTIONS].map((c) => `at://${DID}/${c}/abc`).sort(),
    )
  })

  it('deletes extras for every same-rkey candidate (deletes carry no record)', async () => {
    const w = writers()
    await applyCommit(
      commitMsg({ operation: 'delete', collection: EXTRAS, rkey: 'abc' }),
      w,
      COLLECTIONS,
    )
    expect(w.deleteExtras.mock.calls.map((c) => c[0]).sort()).toEqual(
      [...COLLECTIONS].map((c) => `at://${DID}/${c}/abc`).sort(),
    )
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

    const done = ingestThenTrim(backfillFn, replayFn, trimFn)
    await Promise.resolve()
    // The sweep has not even started while the replay is still writing.
    expect(backfillFn).not.toHaveBeenCalled()
    releaseReplay()
    await Promise.resolve()
    await Promise.resolve()
    expect(backfillFn).toHaveBeenCalledTimes(1)
    expect(trimFn).not.toHaveBeenCalled()
    releaseBackfill()
    await done
    expect(order).toEqual(['replay', 'backfill', 'trim'])
  })

  it('still sweeps and trims when the replay fails', async () => {
    // A dead socket must not cost the cron its listRecords sweep.
    const backfillFn = vi.fn(async () => undefined)
    const trimFn = vi.fn(async () => undefined)
    await expect(
      ingestThenTrim(
        backfillFn,
        async () => {
          throw new Error('socket refused')
        },
        trimFn,
      ),
    ).resolves.toEqual({ replay: 'socket refused' })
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
        async () => undefined,
        trimFn,
      ),
    ).resolves.toEqual({ backfill: 'pds down' })
    expect(trimFn).toHaveBeenCalledTimes(1)
  })

  it('does not reject when the trim fails', async () => {
    await expect(
      ingestThenTrim(
        async () => undefined,
        async () => undefined,
        async () => {
          throw new Error('store down')
        },
      ),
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
