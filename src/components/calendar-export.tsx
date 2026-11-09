import { useEffect, useState } from 'react'
import { CalendarPlusIcon } from 'lucide-react'
import { cn } from '#/lib/utils'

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
//
// `compact` is the frames' treatment of the same line (VEN-1032): on a
// section heading it is a quiet right-hand note with no icon and no "these
// events", because the heading it sits beside has already said which events
// those are. The full sentence stays wherever the line has to stand on its
// own.
//
// `rss` adds the third subscription target, /api/feed.xml (VEN-1077), and is
// For You's alone rather than the default: that feed is the For You feed —
// saved events *and* followed venues — so offering it on the Saved page would
// put a link to a wider list under a heading that has just promised the
// narrower one.
export function CalendarExport({
  did,
  compact = false,
  rss = false,
}: {
  did: string
  compact?: boolean
  rss?: boolean
}) {
  const [origin, setOrigin] = useState('')
  useEffect(() => setOrigin(window.location.origin), [])
  if (!origin) return null
  const didParam = encodeURIComponent(did)
  const icsUrl = `${origin}/api/calendar.ics?did=${didParam}`
  const webcalUrl = icsUrl.replace(/^https?:\/\//, 'webcal://')
  const googleUrl = `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcalUrl)}`
  return (
    <p
      className={cn(
        'inline-flex flex-wrap items-center gap-1 text-muted-foreground',
        compact ? 'text-xs' : 'text-sm',
      )}
    >
      {compact ? null : <CalendarPlusIcon className="size-3.5" aria-hidden />}
      {compact ? 'Add to your ' : 'Add these events to your '}
      {/* The comma lives inside the item it follows, not between two of them:
          this line is an inline *flex* row, so a separator of its own would
          be a flex item with a gap on each side — "iCal , Google Calendar". */}
      <span>
        <a href={webcalUrl} className="underline underline-offset-4">
          iCal
        </a>
        {/* The list grows a third item, so iCal and Google Calendar stop
            being a pair: "iCal, Google Calendar or RSS". */}
        {rss ? ',' : null}
      </span>
      {rss ? null : 'or'}
      <a
        href={googleUrl}
        target="_blank"
        rel="noreferrer"
        className="underline underline-offset-4"
      >
        Google Calendar
      </a>
      {rss ? (
        <>
          or
          <a
            href={`${origin}/api/feed.xml?did=${didParam}`}
            // The feed is a document, not a page: a reader takes the URL, and
            // a viewer who clicks it gets raw XML — which must not replace the
            // feed they were reading. `type` is the hint a browser extension
            // reads to offer "subscribe" instead of showing the markup.
            type="application/rss+xml"
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-4"
          >
            {compact ? 'RSS' : 'RSS reader'}
          </a>
        </>
      ) : null}
    </p>
  )
}
