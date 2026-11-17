import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { invalidateCuratedFeeds } from '#/lib/curation/queries'
import { markEventDeleted, useEventDeleted } from '#/lib/events/deleted-events'
import { deleteEvent } from '#/lib/events/functions'
import { eventDetailQuery } from '#/lib/events/queries'
import { useTranslate } from '#/lib/i18n/context'
import type { PlainMessageKey } from '#/lib/i18n/messages'

// Deliberately not optimistic, unlike the save and RSVP controls: those paint
// a flag that the next read repairs, where this one takes a card off the page.
// A delete that failed and a card that is gone cannot both be shown, so the
// card stays until the record is actually gone from the repo — which is the
// one write in the app with no undo, so hoping is also the wrong default.
export type EventDeletion = {
  pending: boolean
  error: string | null
  remove: () => Promise<void>
  /** Drop the last failure, for a surface that is closing on it. */
  forget: () => void
}

/**
 * Delete the viewer's own event, and tell every surface composed from the
 * index that it has lost one.
 *
 * The record being gone is reported to the document (markEventDeleted) rather
 * than to this control's caller, because a card is not the only place that
 * event is drawn and a control is not where a fact about the network belongs.
 *
 * The invalidations deliberately do not refetch. The public feed reads are
 * cached for two minutes in redis and at the edge (see cache.ts), so a read
 * fired on the confirmation would be answered with the event still in it —
 * marking the entries stale instead leaves a later navigation to pay for a
 * read, and the deleted set is what keeps the card off the page meanwhile.
 * Nothing here can purge those caches: no primitive for it exists, which is
 * also why the event's own URL keeps rendering for that window. For You is the
 * exception — composed per viewer and never cached, so invalidateCuratedFeeds'
 * own warm-up read is free to run.
 */
export function useEventDelete(did: string, rkey: string): EventDeletion {
  const t = useTranslate()
  const queryClient = useQueryClient()
  const [pending, setPending] = useState(false)
  const deleted = useEventDeleted(did, rkey)
  // The key, not the sentence, so a language switch retranslates it — see the
  // note in lib/curation/use-save-toggle.ts.
  const [errorKey, setErrorKey] = useState<PlainMessageKey | null>(null)

  async function remove() {
    // Re-entry guard rather than a natively disabled confirm button, which
    // would stop being focusable under the focus trap of the dialog holding
    // it. One record, however many times the button is pressed.
    if (pending || deleted) return
    setPending(true)
    setErrorKey(null)
    try {
      await deleteEvent({ data: { did, rkey } })
    } catch (error) {
      console.error('deleting an event failed', error)
      setErrorKey('eventMenu.deleteFailed')
      return
    } finally {
      setPending(false)
    }
    // The event page's own entry, which a card's preload may already have
    // planted: dropped rather than invalidated, since what it holds is a
    // record that no longer exists.
    queryClient.removeQueries({
      queryKey: eventDetailQuery({ did, rkey }).queryKey,
    })
    void queryClient.invalidateQueries({
      queryKey: ['events'],
      refetchType: 'none',
    })
    invalidateCuratedFeeds(queryClient)
    // Last, after every cache this delete owes: the mark is what redraws the
    // cards, and they must not redraw from entries that still hold the event.
    markEventDeleted(did, rkey)
  }

  return {
    pending,
    error: errorKey === null ? null : t(errorKey),
    remove,
    forget: () => setErrorKey(null),
  }
}
