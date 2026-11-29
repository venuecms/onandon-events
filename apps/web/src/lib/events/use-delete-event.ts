import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { invalidateCuratedFeeds } from '#/lib/curation/queries'
import { markEventDeleted, useEventDeleted } from '#/lib/events/deleted-events'
import { deleteEvent } from '#/lib/events/api'
import { eventDetailQuery } from '#/lib/events/queries'
import { useTranslate } from '#/lib/i18n/context'
import type { PlainMessageKey } from '#/lib/i18n/messages'

// Deliberately not optimistic: a delete has no undo, and a failed delete
// cannot be shown on a card that is already gone.
export type EventDeletion = {
  pending: boolean
  error: string | null
  remove: () => Promise<void>
  forget: () => void
}

/**
 * Invalidations don't refetch: public reads are cached for two minutes in
 * redis and at the edge, so a refetch would bring the event back. The deleted
 * set keeps the card off the page meanwhile.
 */
export function useEventDelete(did: string, rkey: string): EventDeletion {
  const t = useTranslate()
  const queryClient = useQueryClient()
  const [pending, setPending] = useState(false)
  const deleted = useEventDeleted(did, rkey)
  // The key, not the sentence, so a language switch retranslates it.
  const [errorKey, setErrorKey] = useState<PlainMessageKey | null>(null)

  async function remove() {
    // A guard, not `disabled`, which would drop focus under the dialog's focus trap.
    if (pending || deleted) return
    setPending(true)
    setErrorKey(null)
    try {
      await deleteEvent({ did, rkey })
    } catch (error) {
      console.error('deleting an event failed', error)
      setErrorKey('eventMenu.deleteFailed')
      return
    } finally {
      setPending(false)
    }
    // Removed, not invalidated: the record no longer exists.
    queryClient.removeQueries({
      queryKey: eventDetailQuery({ did, rkey }).queryKey,
    })
    void queryClient.invalidateQueries({
      queryKey: ['events'],
      refetchType: 'none',
    })
    invalidateCuratedFeeds(queryClient)
    // Last: the cards must not redraw from entries that still hold the event.
    markEventDeleted(did, rkey)
  }

  return {
    pending,
    error: errorKey === null ? null : t(errorKey),
    remove,
    forget: () => setErrorKey(null),
  }
}
