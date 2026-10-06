import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { submitSave } from './functions'
import { invalidateCuratedFeeds } from './queries'

// Shared save-this-event state machine (CurationButtons, SocialActions).
// Controlled: the hook owns only the in-flight bits and reports each
// confirmed value back, because its two callers keep the saved flag in
// different places — the activity feed's own payload state, versus the event
// page's per-viewer query cache (VEN-861).
//
// Deliberately not optimistic: the flag flips only after the server
// confirms, same as RsvpButtons, so a failed PDS write can't leave phantom
// curation state anywhere a save control renders.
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
    try {
      const result = await submitSave({ data: { did, rkey, saved: !saved } })
      onSaved(result.saved)
      // Both feeds are cached now and both are made of the viewer's saves, so
      // a confirmed one has to reach them or the event they just saved would
      // be missing from the feed they open next, and its star would come back
      // un-pressed — the row seeds that from the payload at mount (VEN-860).
      invalidateCuratedFeeds(queryClient)
    } catch {
      setError('Could not update your saved events. Try again.')
    } finally {
      setPending(false)
    }
  }

  return { pending, error, toggle }
}
