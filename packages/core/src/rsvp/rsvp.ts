import { resolvePds, rkeyFromUri } from '../events/backfill.ts'
import { isObject } from '../utils.ts'
import type { FetchLike } from '../events/backfill.ts'
import type { AtprotoSession, RecordRef } from '../atproto/session.ts'
import { RSVP_COLLECTION, RSVP_STATUSES } from './types.ts'
import type {
  RsvpRecord,
  RsvpStatus,
  RsvpStatusRef,
  ViewerRsvp,
} from './types.ts'

// One RSVP per viewer per event is an app invariant, so finding it means a
// scan. Past the cap an existing RSVP is missed and a set may duplicate.
const PAGE_LIMIT = 100
const MAX_PAGES = 50

export function rsvpStatusRef(status: RsvpStatus): RsvpStatusRef {
  return `${RSVP_COLLECTION}#${status}`
}

// Liberal on read: accepts the fully-qualified token ref or a bare tail.
export function parseRsvpStatus(value: unknown): RsvpStatus | null {
  if (typeof value !== 'string') return null
  const tail = value.split('#').pop()?.trim() ?? ''
  return (RSVP_STATUSES as readonly string[]).includes(tail)
    ? (tail as RsvpStatus)
    : null
}

export function buildRsvpRecord(
  subject: RecordRef,
  status: RsvpStatus,
  createdAt: string,
): RsvpRecord {
  return {
    $type: RSVP_COLLECTION,
    subject,
    status: rsvpStatusRef(status),
    createdAt,
  }
}

// Any matching subject counts, even with an unrecognized status, so set/clear
// never duplicate or miss another app's record.
export async function findViewerRsvp(
  session: AtprotoSession,
  subjectUri: string,
): Promise<ViewerRsvp | null> {
  let cursor: string | undefined
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await session.listRecords({
      collection: RSVP_COLLECTION,
      limit: PAGE_LIMIT,
      cursor,
    })
    for (const rec of res.records) {
      const subject = isObject(rec.value) ? rec.value.subject : undefined
      if (!isObject(subject) || subject.uri !== subjectUri) continue
      const rkey = rkeyFromUri(rec.uri)
      if (!rkey) continue
      return { rkey, status: parseRsvpStatus(rec.value.status) }
    }
    cursor = res.cursor
    if (!cursor || res.records.length === 0) break
  }
  return null
}

// `knownRkey`: a string targets it, `null` asserts none exists, `undefined`
// triggers the scan. Stale client state risks only a duplicate in the viewer's repo.
export async function setRsvp(
  session: AtprotoSession,
  subject: RecordRef,
  status: RsvpStatus,
  now: Date = new Date(),
  knownRkey?: string | null,
): Promise<ViewerRsvp> {
  const record = buildRsvpRecord(subject, status, now.toISOString())
  const existing =
    knownRkey !== undefined
      ? knownRkey === null
        ? null
        : { rkey: knownRkey }
      : await findViewerRsvp(session, subject.uri)
  if (existing) {
    await session.putRecord({
      collection: RSVP_COLLECTION,
      rkey: existing.rkey,
      record,
    })
    return { rkey: existing.rkey, status }
  }
  const ref = await session.createRecord({
    collection: RSVP_COLLECTION,
    record,
  })
  return { rkey: rkeyFromUri(ref.uri), status }
}

export async function clearRsvp(
  session: AtprotoSession,
  subjectUri: string,
  knownRkey?: string | null,
): Promise<boolean> {
  const rkey =
    knownRkey !== undefined
      ? knownRkey
      : ((await findViewerRsvp(session, subjectUri))?.rkey ?? null)
  if (rkey === null) return false
  await session.deleteRecord({
    collection: RSVP_COLLECTION,
    rkey,
  })
  return true
}

// Older stored payloads may lack the cid the strongRef needs; recover it from the PDS.
export async function resolveSubject(
  event: { uri: string; cid?: string; did: string },
  fetchFn: FetchLike = fetch,
): Promise<RecordRef | null> {
  if (event.cid) return { uri: event.uri, cid: event.cid }
  const [, , , collection, rkey] = event.uri.split('/')
  if (!collection || !rkey) return null
  const pds = await resolvePds(event.did, fetchFn)
  if (!pds) return null
  const params = new URLSearchParams({
    repo: event.did,
    collection,
    rkey,
  })
  try {
    const res = await fetchFn(
      `${pds}/xrpc/com.atproto.repo.getRecord?${params.toString()}`,
    )
    if (!res.ok) return null
    const body = await res.json()
    if (isObject(body) && typeof body.cid === 'string') {
      return { uri: event.uri, cid: body.cid }
    }
  } catch {
    /* ignore */
  }
  return null
}
