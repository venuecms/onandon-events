import { requireSession } from '../auth/viewer.ts'
import { EventNotOwnedError } from '../errors.ts'
import { atUri, eventCollections } from './parse.ts'
import { deleteEvent as deleteIndexedEvent } from './store.ts'
import type { ReadViewerSession } from '../auth/viewer.ts'
import type { EventRef } from '@onandon/events-contracts'

/**
 * Collection-blind: the same rkey under any ingested lexicon is one card. Every
 * write must land — deleteRecord is a no-op on a missing record, so a rejection
 * is a real failure. The extras sidecar is left alone: its rkey need not match.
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
  // The record is gone, so an index failure is not a failed delete: ingest
  // converges the row.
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
