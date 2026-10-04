import { useState } from 'react'
import { submitSave } from './functions'

// Shared save-this-event state machine (CurationButtons, SocialActions).
// Deliberately not optimistic: state flips only after the server confirms,
// same as RsvpButtons, so a failed PDS write can't leave phantom curation
// state anywhere a save control renders.
export function useSaveToggle(
  did: string,
  rkey: string,
  initialSaved: boolean,
) {
  const [saved, setSaved] = useState(initialSaved)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function toggle() {
    setPending(true)
    setError(null)
    try {
      const result = await submitSave({ data: { did, rkey, saved: !saved } })
      setSaved(result.saved)
    } catch {
      setError('Could not update your saved events. Try again.')
    } finally {
      setPending(false)
    }
  }

  return { saved, pending, error, toggle }
}
