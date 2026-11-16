import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AtprotoSession, ListedRecord } from '../atproto/session.ts'
import {
  buildBookmarkRecord,
  buildFollowRecord,
  followVenues,
  isEventSaved,
  isVenueFollowed,
  listFollowedDids,
  listSavedBookmarks,
  listSavedUris,
  saveEvent,
  setVenueFollowed,
  unsaveEvent,
} from './curation.ts'
import { BOOKMARK_COLLECTION, FOLLOW_COLLECTION } from './types.ts'
import { resetSubjectsCache } from './viewer-lists.ts'

// listSavedUris and listFollowedDids dedupe concurrent walks process-wide, so
// without this a fake session's pages would answer a later test's walk.
afterEach(() => {
  resetSubjectsCache()
})

const EVENT_URI = 'at://did:plc:venue/community.lexicon.calendar.event/abc123'
const VENUE_DID = 'did:plc:venue'

type Op =
  | { kind: 'create'; collection: string; record: Record<string, unknown> }
  | { kind: 'delete'; collection: string; rkey: string }

// Pages are keyed per collection so bookmark and follow scans don't bleed
// into each other within one fake session.
function fakeSession(
  pagesByCollection: Record<string, ListedRecord[][]> = {},
): AtprotoSession & { ops: Op[] } {
  const ops: Op[] = []
  return {
    did: 'did:plc:viewer',
    ops,
    async createRecord({ collection, record }) {
      ops.push({ kind: 'create', collection, record })
      return {
        uri: `at://did:plc:viewer/${collection}/created1`,
        cid: 'bafynew',
      }
    },
    async putRecord({ collection, rkey }) {
      throw new Error(`unexpected putRecord ${collection}/${rkey}`)
    },
    async deleteRecord({ collection, rkey }) {
      ops.push({ kind: 'delete', collection, rkey })
    },
    async listRecords({ collection, cursor }) {
      const pages = pagesByCollection[collection] ?? []
      const index = cursor ? Number(cursor) : 0
      const records = pages[index] ?? []
      const next = index + 1 < pages.length ? String(index + 1) : undefined
      return { records, cursor: next }
    },
    async uploadBlob({ mimeType }) {
      throw new Error(`unexpected uploadBlob ${mimeType}`)
    },
  }
}

function listed(
  collection: string,
  rkey: string,
  value: Record<string, unknown>,
): ListedRecord {
  return {
    uri: `at://did:plc:viewer/${collection}/${rkey}`,
    cid: `bafy${rkey}`,
    value,
  }
}

function bookmark(rkey: string, subject: string): ListedRecord {
  return listed(BOOKMARK_COLLECTION, rkey, {
    $type: BOOKMARK_COLLECTION,
    subject,
    createdAt: '2026-10-01T00:00:00.000Z',
  })
}

function follow(rkey: string, subject: string): ListedRecord {
  return listed(FOLLOW_COLLECTION, rkey, {
    $type: FOLLOW_COLLECTION,
    subject,
    createdAt: '2026-10-01T00:00:00.000Z',
  })
}

describe('record builders', () => {
  it('builds lexicon-shaped records', () => {
    expect(buildBookmarkRecord(EVENT_URI, '2026-10-03T00:00:00.000Z')).toEqual({
      $type: BOOKMARK_COLLECTION,
      subject: EVENT_URI,
      createdAt: '2026-10-03T00:00:00.000Z',
    })
    expect(buildFollowRecord(VENUE_DID, '2026-10-03T00:00:00.000Z')).toEqual({
      $type: FOLLOW_COLLECTION,
      subject: VENUE_DID,
      createdAt: '2026-10-03T00:00:00.000Z',
    })
  })
})

describe('isEventSaved / isVenueFollowed', () => {
  it('finds a matching bookmark across pages by did and rkey', async () => {
    const session = fakeSession({
      [BOOKMARK_COLLECTION]: [
        [bookmark('r1', 'https://example.com/article')],
        [bookmark('r2', EVENT_URI)],
      ],
    })
    expect(await isEventSaved(session, VENUE_DID, 'abc123')).toBe(true)
    expect(await isEventSaved(session, 'did:plc:other', 'abc123')).toBe(false)
    expect(await isEventSaved(session, VENUE_DID, 'zzz')).toBe(false)
  })

  it('counts a bookmark saved under another collection variant', async () => {
    const session = fakeSession({
      [BOOKMARK_COLLECTION]: [
        [
          bookmark(
            'r1',
            `at://${VENUE_DID}/events.smokesignal.calendar.event/abc123`,
          ),
        ],
      ],
    })
    expect(await isEventSaved(session, VENUE_DID, 'abc123')).toBe(true)
  })

  it('reports an unfollowed venue on an empty repo', async () => {
    const session = fakeSession()
    expect(await isVenueFollowed(session, VENUE_DID)).toBe(false)
  })

  it('skips records with non-string subjects without failing', async () => {
    const session = fakeSession({
      [FOLLOW_COLLECTION]: [
        [
          listed(FOLLOW_COLLECTION, 'bad', { subject: { did: VENUE_DID } }),
          follow('ok', VENUE_DID),
        ],
      ],
    })
    expect(await isVenueFollowed(session, VENUE_DID)).toBe(true)
  })
})

describe('saveEvent', () => {
  it('creates a bookmark when none exists', async () => {
    const session = fakeSession()
    const now = new Date('2026-10-03T12:00:00.000Z')
    await saveEvent(session, EVENT_URI, now)
    expect(session.ops).toEqual([
      {
        kind: 'create',
        collection: BOOKMARK_COLLECTION,
        record: {
          $type: BOOKMARK_COLLECTION,
          subject: EVENT_URI,
          createdAt: '2026-10-03T12:00:00.000Z',
        },
      },
    ])
  })

  it('is idempotent when the bookmark already exists', async () => {
    const session = fakeSession({
      [BOOKMARK_COLLECTION]: [[bookmark('r1', EVENT_URI)]],
    })
    await saveEvent(session, EVENT_URI)
    expect(session.ops).toEqual([])
  })

  it('does not duplicate a bookmark held under another collection variant', async () => {
    const session = fakeSession({
      [BOOKMARK_COLLECTION]: [
        [
          bookmark(
            'r1',
            `at://${VENUE_DID}/events.smokesignal.calendar.event/abc123`,
          ),
        ],
      ],
    })
    await saveEvent(session, EVENT_URI)
    expect(session.ops).toEqual([])
  })
})

describe('setVenueFollowed', () => {
  it('creates and deletes follow records by venue did', async () => {
    const created = fakeSession()
    await setVenueFollowed(created, VENUE_DID, true)
    expect(created.ops[0]?.kind).toBe('create')
    expect(created.ops[0]?.collection).toBe(FOLLOW_COLLECTION)

    const removed = fakeSession({
      [FOLLOW_COLLECTION]: [[follow('f1', VENUE_DID)]],
    })
    await setVenueFollowed(removed, VENUE_DID, false)
    expect(removed.ops).toEqual([
      { kind: 'delete', collection: FOLLOW_COLLECTION, rkey: 'f1' },
    ])
  })

  it('follows a batch with one collection scan, creating only the missing', async () => {
    const session = fakeSession({
      [FOLLOW_COLLECTION]: [
        [follow('f1', 'did:plc:a')],
        [follow('f2', 'did:plc:b')],
      ],
    })
    let scans = 0
    const inner = session.listRecords.bind(session)
    session.listRecords = async (input) => {
      if (!input.cursor) scans += 1
      return inner(input)
    }
    await followVenues(session, ['did:plc:a', 'did:plc:c', 'did:plc:d'])
    expect(scans).toBe(1)
    expect(session.ops.map((op) => op.kind)).toEqual(['create', 'create'])
    expect(
      session.ops.flatMap((op) =>
        op.kind === 'create' ? [op.record.subject] : [],
      ),
    ).toEqual(['did:plc:c', 'did:plc:d'])
  })

  it('follow batch writes nothing when every venue is already followed', async () => {
    const session = fakeSession({
      [FOLLOW_COLLECTION]: [[follow('f1', VENUE_DID)]],
    })
    await followVenues(session, [VENUE_DID])
    await followVenues(session, [])
    expect(session.ops).toEqual([])
  })

  it('unfollow removes every duplicate follow record', async () => {
    // Two devices following concurrently can each write a record; one
    // unfollow must clear them all or the venue sticks in the feed.
    const session = fakeSession({
      [FOLLOW_COLLECTION]: [
        [follow('f1', VENUE_DID), follow('f2', VENUE_DID)],
        [follow('f3', 'did:plc:other')],
      ],
    })
    await setVenueFollowed(session, VENUE_DID, false)
    expect(session.ops).toEqual([
      { kind: 'delete', collection: FOLLOW_COLLECTION, rkey: 'f1' },
      { kind: 'delete', collection: FOLLOW_COLLECTION, rkey: 'f2' },
    ])
  })
})

describe('unsaveEvent', () => {
  it('removes bookmarks for any collection variant without a store lookup', async () => {
    const session = fakeSession({
      [BOOKMARK_COLLECTION]: [
        [bookmark('r1', EVENT_URI), bookmark('r2', 'https://example.com')],
        [
          bookmark(
            'r3',
            'at://did:plc:venue/events.smokesignal.calendar.event/abc123',
          ),
          // Collection no longer in JETSTREAM_COLLECTIONS — must still match,
          // or the bookmark becomes permanently undeletable.
          bookmark('r4', 'at://did:plc:venue/com.example.retired.event/abc123'),
        ],
      ],
    })
    await unsaveEvent(session, VENUE_DID, 'abc123')
    expect(session.ops).toEqual([
      { kind: 'delete', collection: BOOKMARK_COLLECTION, rkey: 'r1' },
      { kind: 'delete', collection: BOOKMARK_COLLECTION, rkey: 'r3' },
      { kind: 'delete', collection: BOOKMARK_COLLECTION, rkey: 'r4' },
    ])
  })

  it('writes nothing when no bookmark matches', async () => {
    const session = fakeSession({
      [BOOKMARK_COLLECTION]: [[bookmark('r1', 'https://example.com')]],
    })
    await unsaveEvent(session, VENUE_DID, 'missing')
    expect(session.ops).toEqual([])
  })
})

describe('listSavedBookmarks', () => {
  it('reports a walk that reached the end of the collection', async () => {
    const session = fakeSession({
      [BOOKMARK_COLLECTION]: [[bookmark('r1', EVENT_URI)]],
    })
    expect(await listSavedBookmarks(session)).toEqual({
      subjects: [EVENT_URI],
      complete: true,
    })
  })

  it('reports a walk that stopped at the page cap', async () => {
    // The Saved page says "every event you've saved" and counts the bookmarks
    // it could not resolve. Past the cap both claims are about a prefix, and
    // an event missing from the list is missing from the count too — so the
    // page would be confidently wrong rather than visibly short.
    const pages = Array.from({ length: 60 }, (_, i) => [
      bookmark(
        `r${i}`,
        `at://did:plc:venue/community.lexicon.calendar.event/e${i}`,
      ),
    ])
    const { subjects, complete } = await listSavedBookmarks(
      fakeSession({ [BOOKMARK_COLLECTION]: pages }),
    )
    expect(complete).toBe(false)
    // Exactly the cap's worth, not the whole collection.
    expect(subjects).toHaveLength(50)
  })

  it('is complete for a viewer with no bookmarks at all', async () => {
    // An empty first page ends the walk, and "nothing saved" has to be
    // distinguishable from "could not read it all".
    expect(await listSavedBookmarks(fakeSession())).toEqual({
      subjects: [],
      complete: true,
    })
  })
})

describe('listSavedUris / listFollowedDids', () => {
  it('returns every string subject across pages, event or not', async () => {
    const session = fakeSession({
      [BOOKMARK_COLLECTION]: [
        [bookmark('r1', EVENT_URI), bookmark('r2', 'https://example.com')],
        [bookmark('r3', 'at://did:plc:other/collection/z')],
      ],
      [FOLLOW_COLLECTION]: [[follow('f1', VENUE_DID)]],
    })
    expect(await listSavedUris(session)).toEqual([
      EVENT_URI,
      'https://example.com',
      'at://did:plc:other/collection/z',
    ])
    expect(await listFollowedDids(session)).toEqual([VENUE_DID])
  })

  // The page-load case: the three feed server fns each ask for both
  // collections at once. With no redis configured here this is the in-flight
  // map alone — a stored answer would cover the sequential reads too.
  it('walks the collection once for reads fired together', async () => {
    const session = fakeSession({
      [BOOKMARK_COLLECTION]: [[bookmark('r1', EVENT_URI)]],
      [FOLLOW_COLLECTION]: [[follow('f1', VENUE_DID)]],
    })
    const listRecords = vi.spyOn(session, 'listRecords')

    await Promise.all([
      listSavedUris(session),
      listSavedUris(session),
      listSavedUris(session),
      listFollowedDids(session),
      listFollowedDids(session),
    ])

    // One per collection, not one per call.
    expect(listRecords).toHaveBeenCalledTimes(2)
  })

  it('re-walks after a save, so the viewer never reads back a stale list', async () => {
    const session = fakeSession({
      [BOOKMARK_COLLECTION]: [[bookmark('r1', 'at://did:plc:other/c/z')]],
    })
    expect(await listSavedUris(session)).toEqual(['at://did:plc:other/c/z'])

    await saveEvent(session, EVENT_URI)
    const listRecords = vi.spyOn(session, 'listRecords')
    await listSavedUris(session)

    expect(listRecords).toHaveBeenCalled()
  })

  it('re-walks after an unsave', async () => {
    const session = fakeSession({
      [BOOKMARK_COLLECTION]: [[bookmark('r1', EVENT_URI)]],
    })
    await listSavedUris(session)

    await unsaveEvent(session, 'did:plc:venue', 'abc123')
    const listRecords = vi.spyOn(session, 'listRecords')
    await listSavedUris(session)

    expect(listRecords).toHaveBeenCalled()
  })

  it('re-walks after a follow and after an unfollow', async () => {
    const session = fakeSession({
      [FOLLOW_COLLECTION]: [[follow('f1', 'did:plc:already')]],
    })
    await listFollowedDids(session)

    await setVenueFollowed(session, VENUE_DID, true)
    const afterFollow = vi.spyOn(session, 'listRecords')
    await listFollowedDids(session)
    expect(afterFollow).toHaveBeenCalled()
    afterFollow.mockRestore()

    await setVenueFollowed(session, 'did:plc:already', false)
    const afterUnfollow = vi.spyOn(session, 'listRecords')
    await listFollowedDids(session)
    expect(afterUnfollow).toHaveBeenCalled()
  })

  it('re-walks after a starter pack follow', async () => {
    const session = fakeSession({ [FOLLOW_COLLECTION]: [[]] })
    await listFollowedDids(session)

    await followVenues(session, [VENUE_DID, 'did:plc:second'])
    const listRecords = vi.spyOn(session, 'listRecords')
    await listFollowedDids(session)

    expect(listRecords).toHaveBeenCalled()
  })
})
