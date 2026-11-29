import { isObject } from '../utils.ts'
import { rkeyFromUri } from '../events/backfill.ts'
import { parseAtUri } from '../events/parse.ts'
import type { AtprotoSession } from '../atproto/session.ts'
import { BOOKMARK_COLLECTION, FOLLOW_COLLECTION } from './types.ts'
import type { BookmarkRecord, FollowRecord } from './types.ts'
import { cachedSubjects, invalidateSubjects } from './viewer-lists.ts'

// Bounds a pathological repo; past the cap an existing record is invisible and
// a toggle may duplicate it.
const PAGE_LIMIT = 100
const MAX_PAGES = 50

// Records whose subject isn't a string are skipped. Returns false when the page
// cap stopped the walk: a caller reporting on the whole collection must check.
async function* subjectEntries(
  session: AtprotoSession,
  collection: string,
): AsyncGenerator<{ rkey: string; subject: string }, boolean> {
  let cursor: string | undefined
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await session.listRecords({
      collection,
      limit: PAGE_LIMIT,
      cursor,
    })
    for (const rec of res.records) {
      const subject = isObject(rec.value) ? rec.value.subject : undefined
      if (typeof subject !== 'string') continue
      const rkey = rkeyFromUri(rec.uri)
      if (!rkey) continue
      yield { rkey, subject }
    }
    cursor = res.cursor
    if (!cursor || res.records.length === 0) return true
  }
  return false
}

// Collected before any mutation, so deletes can't invalidate pagination cursors.
async function matchingRkeys(
  session: AtprotoSession,
  collection: string,
  matches: (subject: string) => boolean,
): Promise<string[]> {
  const rkeys: string[] = []
  for await (const entry of subjectEntries(session, collection)) {
    if (matches(entry.subject)) rkeys.push(entry.rkey)
  }
  return rkeys
}

async function deleteAll(
  session: AtprotoSession,
  collection: string,
  rkeys: string[],
): Promise<void> {
  await Promise.all(
    rkeys.map((rkey) => session.deleteRecord({ collection, rkey })),
  )
}

// By the subject's (did, rkey), not the exact uri: a bookmark under another
// collection variant, or a retired collection, must still match.
function bookmarkMatcher(
  did: string,
  rkey: string,
): (subject: string) => boolean {
  return (subject) => {
    const ref = parseAtUri(subject)
    return ref !== null && ref.did === did && ref.rkey === rkey
  }
}

export function buildBookmarkRecord(
  subject: string,
  createdAt: string,
): BookmarkRecord {
  return { $type: BOOKMARK_COLLECTION, subject, createdAt }
}

export function buildFollowRecord(
  subject: string,
  createdAt: string,
): FollowRecord {
  return { $type: FOLLOW_COLLECTION, subject, createdAt }
}

export async function isEventSaved(
  session: AtprotoSession,
  did: string,
  rkey: string,
): Promise<boolean> {
  const rkeys = await matchingRkeys(
    session,
    BOOKMARK_COLLECTION,
    bookmarkMatcher(did, rkey),
  )
  return rkeys.length > 0
}

export async function saveEvent(
  session: AtprotoSession,
  eventUri: string,
  now: Date = new Date(),
): Promise<void> {
  const ref = parseAtUri(eventUri)
  const existing = await matchingRkeys(
    session,
    BOOKMARK_COLLECTION,
    ref ? bookmarkMatcher(ref.did, ref.rkey) : (s) => s === eventUri,
  )
  // In a finally: a throw may have landed the record anyway.
  try {
    if (existing.length > 0) return
    await session.createRecord({
      collection: BOOKMARK_COLLECTION,
      record: buildBookmarkRecord(eventUri, now.toISOString()),
    })
  } finally {
    await invalidateSubjects(session.did, BOOKMARK_COLLECTION)
  }
}

// Deletes duplicates too. No store lookup, so unsave works after the event ages out.
export async function unsaveEvent(
  session: AtprotoSession,
  did: string,
  rkey: string,
): Promise<void> {
  const rkeys = await matchingRkeys(
    session,
    BOOKMARK_COLLECTION,
    bookmarkMatcher(did, rkey),
  )
  try {
    await deleteAll(session, BOOKMARK_COLLECTION, rkeys)
  } finally {
    await invalidateSubjects(session.did, BOOKMARK_COLLECTION)
  }
}

export async function isVenueFollowed(
  session: AtprotoSession,
  venueDid: string,
): Promise<boolean> {
  const rkeys = await matchingRkeys(
    session,
    FOLLOW_COLLECTION,
    (subject) => subject === venueDid,
  )
  return rkeys.length > 0
}

export async function setVenueFollowed(
  session: AtprotoSession,
  venueDid: string,
  following: boolean,
  now: Date = new Date(),
): Promise<void> {
  if (following) return followVenues(session, [venueDid], now)
  // Every match: concurrent devices can each have written a record.
  const existing = await matchingRkeys(
    session,
    FOLLOW_COLLECTION,
    (subject) => subject === venueDid,
  )
  try {
    await deleteAll(session, FOLLOW_COLLECTION, existing)
  } finally {
    await invalidateSubjects(session.did, FOLLOW_COLLECTION)
  }
}

// One collection scan for the batch, stopping early once every DID is resolved.
export async function followVenues(
  session: AtprotoSession,
  venueDids: string[],
  now: Date = new Date(),
): Promise<void> {
  const wanted = new Set(venueDids)
  if (wanted.size === 0) return
  try {
    for await (const entry of subjectEntries(session, FOLLOW_COLLECTION)) {
      wanted.delete(entry.subject)
      if (wanted.size === 0) return
    }
    const createdAt = now.toISOString()
    await Promise.all(
      [...wanted].map((did) =>
        session.createRecord({
          collection: FOLLOW_COLLECTION,
          record: buildFollowRecord(did, createdAt),
        }),
      ),
    )
  } finally {
    await invalidateSubjects(session.did, FOLLOW_COLLECTION)
  }
}

export type SubjectList = {
  subjects: string[]
  complete: boolean
}

// By hand: `for await` discards the generator's return value, which is the point.
async function listSubjects(
  session: AtprotoSession,
  collection: string,
): Promise<SubjectList> {
  const subjects: string[] = []
  const walk = subjectEntries(session, collection)
  let step = await walk.next()
  while (!step.done) {
    subjects.push(step.value.subject)
    step = await walk.next()
  }
  return { subjects, complete: step.value }
}

// May include non-event bookmarks from other clients; callers intersect with the
// store. Cached, unlike listSavedBookmarks.
export function listSavedUris(session: AtprotoSession): Promise<string[]> {
  return cachedSubjects(
    session.did,
    BOOKMARK_COLLECTION,
    async () => (await listSubjects(session, BOOKMARK_COLLECTION)).subjects,
  )
}

// Uncached and keeps `complete`: the Saved page counts the whole collection.
export async function listSavedBookmarks(
  session: AtprotoSession,
): Promise<SubjectList> {
  return listSubjects(session, BOOKMARK_COLLECTION)
}

export function listFollowedDids(session: AtprotoSession): Promise<string[]> {
  return cachedSubjects(
    session.did,
    FOLLOW_COLLECTION,
    async () => (await listSubjects(session, FOLLOW_COLLECTION)).subjects,
  )
}
