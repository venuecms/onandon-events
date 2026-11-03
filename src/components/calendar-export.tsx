import { useEffect, useState } from 'react'
import { CalendarPlusIcon } from 'lucide-react'

// "Add these events to your iCal or Google Calendar" (Saved view, App View
// v0). Both links point calendar apps at the public /api/calendar.ics feed:
// webcal:// opens the system calendar's subscribe flow, and Google Calendar
// takes the same URL via its add-by-URL cid parameter.
//
// Shared by For You and the Saved page (VEN-1000). The feed itself is the
// viewer's saved events — selectSavedEvents over their bookmark collection —
// so the Saved page is the one where "these events" is exactly what the
// subscription contains.
//
// Origin comes from the browser after mount: the subscription URL has to match
// whatever host the viewer is on, and reading window during SSR would mismatch
// hydration.
export function CalendarExport({ did }: { did: string }) {
  const [origin, setOrigin] = useState('')
  useEffect(() => setOrigin(window.location.origin), [])
  if (!origin) return null
  const icsUrl = `${origin}/api/calendar.ics?did=${encodeURIComponent(did)}`
  const webcalUrl = icsUrl.replace(/^https?:\/\//, 'webcal://')
  const googleUrl = `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcalUrl)}`
  return (
    <p className="inline-flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
      <CalendarPlusIcon className="size-3.5" aria-hidden />
      Add these events to your{' '}
      <a href={webcalUrl} className="underline underline-offset-4">
        iCal
      </a>{' '}
      or{' '}
      <a
        href={googleUrl}
        target="_blank"
        rel="noreferrer"
        className="underline underline-offset-4"
      >
        Google Calendar
      </a>
    </p>
  )
}
