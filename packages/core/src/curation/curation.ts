import { isObject } from '../utils.ts'
import { rkeyFromUri } from '../events/backfill.ts'
import { parseAtUri } from '../events/parse.ts'
import type { AtprotoSession } from '../atproto/session.ts'
import { BOOKMARK_COLLECTION, FOLLOW_COLLECTION } from './types.ts'
import type { BookmarkRecord, FollowRecord } from './types.ts'
import { cachedSubjects, invalidateSubjects } from './viewer-lists.ts'

// Same availability trade as the RSVP module: "one record per subject" is an
// application invariant, so finding it means scanning the viewer's collection.
// The page cap bounds a pathological repo; past it an existing record is
// invisible and a toggle may duplicate rather than rewrite.
const PAGE_LIMIT = 100
const MAX_PAGES = 50

// Walk every page of one of the viewer's collections, yielding each record's
// (rkey, subject). Records whose subject isn't a string are skipped — another
// app's shape — but a matching subject always wins regardless of other fields.
//
// Returns whether the walk actually reached the end: false means it stopped at
// the page cap with records still unread, so the caller holds a prefix rather
// than the collection. Every caller that only asks "is X in here" can ignore
// it, which is why it is a return value and not another yielded shape; a
// caller that reports on the collection as a whole must not.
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

// Rkeys of every record whose subject the matcher accepts, collected before
// any mutation so deletes can't invalidate pagination cursors mid-walk.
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

// Bookmarks are matched by the (did, rkey) of their subject, not the exact
// uri: the app addresses an event by (did, rkey) across every ingested
// collection (see lookupEvent), and an exact-uri match would both miss a
// bookmark saved under another collection variant of the same record and tie
// deletability to the JETSTREAM_COLLECTIONS value at unsave time.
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

// Idempotent: creates the bookmark only when no bookmark for the event (by
// did/rkey identity) exists yet, so a double-save can't duplicate.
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
  // In a finally, so a throw mid-write and the already-saved return drop the
  // cached list too: the first may have landed the record anyway, and the
  // second means a cached list that omits it has gone stale.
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

// Deletes every bookmark for the event, including duplicates written by
// concurrent saves. No store lookup is involved, so unsave keeps working
// after the event ages out of the event store.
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
  // The follow branch is the batch of one, so "create only when no record
  // exists" lives in exactly one place.
  if (following) return followVenues(session, [venueDid], now)
  // Every match is deleted: two devices following concurrently each write a
  // record, and an unfollow that removes only one leaves the venue stuck in
  // the feed until the viewer unfollows once per duplicate.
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

// Follow several venues with one collection scan: setVenueFollowed per DID
// would walk the viewer's whole follow collection once per venue,
// concurrently — a starter pack's five follows racing hundreds of redundant
// listRecords calls into the PDS. Idempotent the same way: only DIDs without
// an existing follow record get one created. Hand-rolled over subjectEntries
// rather than listSubjects because the scan can stop at the page where the
// last wanted DID turns out to be already followed.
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
  /** False when the page cap stopped the walk short of the collection's end. */
  complete: boolean
}

// Driven by hand rather than with `for await`, which discards a generator's
// return value — and that value is the whole point here.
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

// The viewer's saved subjects may include bookmarks to non-event URIs written
// by other bookmark clients; callers intersect with the event store, so those
// fall out naturally.
//
// Cached, unlike listSavedBookmarks below: this is the feed's read, called
// several times per page load, and it drops the `complete` flag anyway.
export function listSavedUris(session: AtprotoSession): Promise<string[]> {
  return cachedSubjects(
    session.did,
    BOOKMARK_COLLECTION,
    async () => (await listSubjects(session, BOOKMARK_COLLECTION)).subjects,
  )
}

// The same walk, for the one caller that reports on the collection rather than
// looking things up in it. The Saved page says "every event you've saved" and
// counts the bookmarks it could not resolve, and both claims are false on a
// prefix — past the cap a saved event is missing from the list *and* from the
// count, so the page would be confidently wrong rather than visibly short.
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
