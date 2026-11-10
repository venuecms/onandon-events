import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { track } from '#/lib/analytics/client'
import { submitSave } from './functions'
import { hopefulWrite } from './optimistic'
import { invalidateCuratedFeeds } from './queries'
import { useTranslate } from '#/lib/i18n/context'

// The save-this-event state machine, behind the event page's CurationButtons.
// Controlled: the hook owns only the in-flight bits and reports each confirmed
// value back, rather than holding the flag itself — it lives in the page's
// per-viewer query cache (VEN-861), which outlives this hook and is what the
// rest of the page reads. It had a second caller until VEN-1046, the activity
// card's star, which kept the same flag in its own payload state.
//
// Optimistic through a component-local hope (VEN-1047): `saved` below is
// what the control renders, and it flips on the click — but `onSaved` (and
// with it every shared copy of the flag) still fires only after the server
// confirms, exactly as before. A failed write just drops the hope, so the
// star snaps back without this hook ever asserting a click-time value into
// a cache that a concurrent refetch may have made newer.
export function useSaveToggle(
  did: string,
  rkey: string,
  saved: boolean,
  onSaved: (next: boolean) => void,
) {
  const t = useTranslate()
  const queryClient = useQueryClient()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [hope, setHope] = useState<boolean | null>(null)

  async function toggle() {
    if (pending) return
    setPending(true)
    setError(null)
    try {
      const result = await hopefulWrite({
        next: !saved,
        paint: setHope,
        submit: async () =>
          (await submitSave({ data: { did, rkey, saved: !saved } })).saved,
        confirm: onSaved,
      })
      if (result.ok) {
        // Both feeds are cached now and both are made of the viewer's saves,
        // so a confirmed one has to reach them or the event they just saved
        // would be missing from the feed they open next, and its star would
        // come back un-pressed — the row seeds that from the payload at
        // mount (VEN-860).
        invalidateCuratedFeeds(queryClient)
        // Both save controls in the app go through this hook, so this is the
        // one place a save is counted. After the server confirms, not on the
        // click: the paint is optimistic but counting intent as action would
        // overstate saves by every failed PDS write.
        //
        // Last, after everything this handler owes the viewer: `track` does
        // not throw, but nothing above should depend on that to have run.
        track('event save toggled', { did, rkey, saved: result.value })
      } else {
        setError(t('curation.saveError'))
      }
    } catch {
      // A throwing confirm commit: the write landed but the paint-back
      // didn't. The next read repairs the flag; the line reports the limbo.
      setError(t('curation.saveError'))
    } finally {
      setPending(false)
    }
  }

  return { pending, error, toggle, saved: hope ?? saved }
}
