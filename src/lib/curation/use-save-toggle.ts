import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { track } from '#/lib/analytics/client'
import { submitSave } from './functions'
import { optimisticWrite } from './optimistic'
import { invalidateCuratedFeeds } from './queries'

// Shared save-this-event state machine (CurationButtons, SocialActions).
// Controlled: the hook owns only the in-flight bits and reports each value
// back, because its two callers keep the saved flag in different places —
// the activity feed's own payload state, versus the event page's per-viewer
// query cache (VEN-861).
//
// Optimistic (VEN-1047): the flag flips on the click and rolls back if the
// PDS write fails, through the one optimisticWrite shape every set-control
// shares — so the star can't read as a dead control for a round trip, and a
// failed write still can't leave phantom curation state behind.
export function useSaveToggle(
  did: string,
  rkey: string,
  saved: boolean,
  onSaved: (next: boolean) => void,
) {
  const queryClient = useQueryClient()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function toggle() {
    setPending(true)
    setError(null)
    const result = await optimisticWrite({
      current: saved,
      next: !saved,
      apply: onSaved,
      submit: async () =>
        (await submitSave({ data: { did, rkey, saved: !saved } })).saved,
    })
    if (result.ok) {
      // Both feeds are cached now and both are made of the viewer's saves, so
      // a confirmed one has to reach them or the event they just saved would
      // be missing from the feed they open next, and its star would come back
      // un-pressed — the row seeds that from the payload at mount (VEN-860).
      invalidateCuratedFeeds(queryClient)
      // Both save controls in the app go through this hook, so this is the
      // one place a save is counted. After the server confirms, not on the
      // click: the paint is optimistic but counting intent as action would
      // overstate saves by every failed PDS write.
      //
      // Last, after everything this handler owes the viewer: `track` does not
      // throw, but nothing above should depend on that to have run.
      track('event save toggled', { did, rkey, saved: result.value })
    } else {
      setError('Could not update your saved events. Try again.')
    }
    setPending(false)
  }

  return { pending, error, toggle }
}
