import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { track } from '#/lib/analytics/client'
import { submitSave } from './api'
import { hopefulWrite } from './optimistic'
import { invalidateCuratedFeeds } from './queries'
import { useTranslate } from '#/lib/i18n/context'
import type { PlainMessageKey } from '#/lib/i18n/messages'

// Controlled: the saved flag lives in the page's query cache; `onSaved` fires
// only after the server confirms, while `saved` paints optimistically.
export function useSaveToggle(
  did: string,
  rkey: string,
  saved: boolean,
  onSaved: (next: boolean) => void,
) {
  const t = useTranslate()
  const queryClient = useQueryClient()
  const [pending, setPending] = useState(false)
  // The key, not the sentence: translated text in state would freeze the language.
  const [errorKey, setErrorKey] = useState<PlainMessageKey | null>(null)
  const [hope, setHope] = useState<boolean | null>(null)

  async function toggle() {
    if (pending) return
    setPending(true)
    setErrorKey(null)
    try {
      const result = await hopefulWrite({
        next: !saved,
        paint: setHope,
        submit: async () =>
          (await submitSave({ did, rkey, saved: !saved })).saved,
        confirm: onSaved,
      })
      if (result.ok) {
        // Both feeds are built from the viewer's saves.
        invalidateCuratedFeeds(queryClient)
        // Counted after confirmation, not on click, and last: nothing above may
        // depend on `track` not throwing.
        track('event save toggled', { did, rkey, saved: result.value })
      } else {
        setErrorKey('curation.saveError')
      }
    } catch {
      // The write landed but the paint-back threw; the next read repairs the flag.
      setErrorKey('curation.saveError')
    } finally {
      setPending(false)
    }
  }

  return {
    pending,
    error: errorKey === null ? null : t(errorKey),
    toggle,
    saved: hope ?? saved,
  }
}
