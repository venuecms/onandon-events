import { resolvePds, rkeyFromUri } from '#/lib/events/backfill'
import { isObject } from '#/lib/utils'
import type { FetchLike } from '#/lib/events/backfill'
import type { AtprotoSession, RecordRef } from '#/lib/auth/session'
import { RSVP_COLLECTION, RSVP_STATUSES } from './types'
import type { RsvpRecord, RsvpStatus, RsvpStatusRef, ViewerRsvp } from './types'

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

export async function setRsvp(
  session: AtprotoSession,
  subject: RecordRef,
  status: RsvpStatus,
  now: Date = new Date(),
): Promise<ViewerRsvp> {
  const record = buildRsvpRecord(subject, status, now.toISOString())
  const existing = await findViewerRsvp(session, subject.uri)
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
): Promise<boolean> {
  const existing = await findViewerRsvp(session, subjectUri)
  if (!existing) return false
  await session.deleteRecord({
    collection: RSVP_COLLECTION,
    rkey: existing.rkey,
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
