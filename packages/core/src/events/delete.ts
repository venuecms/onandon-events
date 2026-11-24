import { requireSession } from '../auth/viewer.ts'
import { EventNotOwnedError } from '../errors.ts'
import { atUri, eventCollections } from './parse.ts'
import { deleteEvent as deleteIndexedEvent } from './store.ts'
import type { ReadViewerSession } from '../auth/viewer.ts'
import type { EventRef } from '@onandon-events/contracts'

/**
 * Take the author's own event off the network: the record out of their repo,
 * then the row out of the index.
 *
 * Collection-blind, in both halves. The app addresses an event by (did, rkey)
 * alone — the same rkey under two of the ingested lexicons is two uris and one
 * card (see refKey) — so a delete that named one collection would leave the
 * card up, and the index is not asked which one it was: a row the store does
 * not have is no evidence about the repo, and refusing on that would report a
 * record that is still there as deleted.
 *
 * `com.atproto.repo.deleteRecord` is specified to ensure the record does not
 * exist rather than to require that it did, so the collection the author never
 * wrote costs one no-op write — and a rejection is therefore a write that
 * failed, not a record that was not there. All of them have to land: the one
 * that failed may be the one holding the record, and reporting that as deleted
 * would drop the row while the backfill is still free to put it back.
 *
 * The `com.venuecms.event.extras` sidecar is deliberately left alone. Its own
 * rkey is only the event's when it names no `event` ref (see extrasTarget), so
 * deleting by rkey would miss the records that do and reach records this app
 * never wrote. The overlay it feeds goes with the event's row either way.
 */
export async function deleteOwnEvent(
  getSession: ReadViewerSession,
  ref: EventRef,
): Promise<void> {
  const session = await requireSession(getSession, 'Sign in to delete an event')
  if (session.did !== ref.did) {
    throw new EventNotOwnedError('That event belongs to another account')
  }
  const collections = eventCollections()
  await Promise.all(
    collections.map((collection) =>
      session.deleteRecord({ collection, rkey: ref.rkey }),
    ),
  )
  // The record is gone from the repo from here on, so a failed index write is
  // not a failed delete: the firehose carries this commit and the backfill
  // walks the repo, and either converges the row this missed. Raising here
  // would report a delete that happened as one to try again.
  try {
    await Promise.all(
      collections.map((collection) =>
        deleteIndexedEvent(atUri(ref.did, collection, ref.rkey)),
      ),
    )
  } catch (error) {
    console.error('removing a deleted event from the index failed', error)
  }
}
