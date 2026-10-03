import { describe, expect, it, vi } from 'vitest'
import { applyCommit, computeReplayCursorMs } from './jetstream'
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

  it('falls back to same-rkey correlation when extras lack an event ref', async () => {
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
    expect(w.upsertExtras.mock.calls[0][0]).toBe(
      `at://${DID}/${EVENT_COLLECTION}/abc`,
    )
  })

  it('deletes extras via same-rkey correlation (deletes carry no record)', async () => {
    const w = writers()
    await applyCommit(
      commitMsg({ operation: 'delete', collection: EXTRAS, rkey: 'abc' }),
      w,
      COLLECTIONS,
    )
    expect(w.deleteExtras).toHaveBeenCalledWith(
      `at://${DID}/${EVENT_COLLECTION}/abc`,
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
