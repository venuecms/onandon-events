import { rkeyFromUri } from '#/lib/events/backfill'
import { isObject } from '#/lib/utils'
import type { AtprotoSession, RecordRef } from '#/lib/auth/session'

// Finding "the" like/repost for a subject means scanning the viewer's
// collection, same application invariant (and same availability trade) as
// the RSVP scan: past the cap an existing record is invisible and a toggle
// may duplicate instead of removing. listRecords returns descending rkey
// order by default (newest first — the reference PDS orders `rkey DESC`
// unless `reverse` is set), and a reaction made through this app is recent
// by construction, so the cap bites only on repos with thousands of
// reactions since the one being toggled. The knownRkey threading keeps
// this to the first unknown-state click per post per session.
const PAGE_LIMIT = 100
const MAX_PAGES = 50

export async function findSubjectRecord(
  session: AtprotoSession,
  collection: string,
  subjectUri: string,
): Promise<string | null> {
  let cursor: string | undefined
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await session.listRecords({
      collection,
      limit: PAGE_LIMIT,
      cursor,
    })
    for (const rec of res.records) {
      const subject = isObject(rec.value) ? rec.value.subject : undefined
      if (!isObject(subject) || subject.uri !== subjectUri) continue
      const rkey = rkeyFromUri(rec.uri)
      if (rkey) return rkey
    }
    cursor = res.cursor
    if (!cursor || res.records.length === 0) break
  }
  return null
}

// The toggle's outcome: whether the reaction is on after the write, and
// the record key the client should thread back into the next toggle
// (string = the created record, null = none exists now; rkey stays null
// on a create whose response rkey couldn't be read, which the client must
// treat as unknown so the next toggle rescans instead of duplicating).
export type ToggledReaction = { on: boolean; rkey: string | null }

// Toggle the viewer's like/repost of a post: delete the existing record if
// one is known or found, create it otherwise. The client renders from the
// result, not from a prediction — the feed never knew the viewer's prior
// state (counts come from the public appview, which carries no viewer
// facet), so the first toggle of a post liked elsewhere removes that like.
// `knownRkey` short-circuits the scan exactly like the RSVP path's
// (VEN-845): string targets, null asserts none, undefined scans.
export async function toggleSubjectRecord(
  session: AtprotoSession,
  collection: string,
  subject: RecordRef,
  now: Date = new Date(),
  knownRkey?: string | null,
): Promise<ToggledReaction> {
  const existing =
    knownRkey !== undefined
      ? knownRkey
      : await findSubjectRecord(session, collection, subject.uri)
  if (existing) {
    await session.deleteRecord({ collection, rkey: existing })
    return { on: false, rkey: null }
  }
  const ref = await session.createRecord({
    collection,
    record: {
      $type: collection,
      subject,
      createdAt: now.toISOString(),
    },
  })
  return { on: true, rkey: rkeyFromUri(ref.uri) || null }
}
