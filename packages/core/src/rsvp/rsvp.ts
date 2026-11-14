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

// One RSVP per viewer per event is an application invariant, not a lexicon
// one, so finding "the" RSVP means scanning the viewer's collection. The cap
// bounds a pathological repo; past it an existing RSVP is invisible, so a set
// may duplicate rather than rewrite — we trade that edge for availability.
const PAGE_LIMIT = 100
const MAX_PAGES = 50

export function rsvpStatusRef(status: RsvpStatus): RsvpStatusRef {
  return `${RSVP_COLLECTION}#${status}`
}

// Liberal parse for records already in a repo: Smoke Signal / atmo.rsvp write
// the fully-qualified token ref (`community.lexicon.calendar.rsvp#going`),
// but accept a bare tail too. Write-path input validation is stricter — see
// toRsvpInput in ./input.ts.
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

// Any record whose subject matches is "the" RSVP, even when its status token
// is unrecognized — skipping those would make set/clear duplicate or miss a
// record another app wrote.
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

// `knownRkey` is the client's view of the viewer's existing RSVP record key
// (from a prior fetchViewerRsvp): a string targets it, `null` asserts none
// exists, `undefined` means unknown and triggers the scan. Stale client
// state degrades safely — a duplicate or missed rewrite in the viewer's own
// repo — which we trade for not rescanning on every submit (VEN-845); the
// read path only ever reports an rkey from a completed scan.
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

// The RSVP subject is a strongRef (uri + cid). Jetstream/backfill events carry
// their cid, but older stored payloads may not; recover it from the owning
// repo via getRecord so the written RSVP stays lexicon-valid.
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
