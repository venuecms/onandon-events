import { useEffect, useState } from 'react'
import { CalendarPlusIcon } from 'lucide-react'
import { publicApiBaseUrl } from '#/lib/api/base-url'
import { cn } from '#/lib/utils'
import { useTranslate } from '#/lib/i18n/context'

// Points calendar apps at the public /api/calendar.ics feed: webcal:// opens
// the system subscribe flow, and Google Calendar takes the same URL via its
// add-by-URL cid parameter.
//
// The API serves both documents, so a URL minted here addresses it directly
// rather than this origin — which answers them only as a 308 kept for the
// subscriptions handed out before the move. With the API proxied under this
// hostname `publicApiBaseUrl()` is empty and the URL is this origin again,
// which is why the browser's own origin is still what fills it in: a
// subscription needs an absolute URL, and reading `window` during SSR would
// mismatch hydration.
//
// `compact` is the frames' treatment beside a section heading, which has
// already said which events these are.
//
// `rss` adds /api/feed.xml and is For You's alone rather than the default:
// that feed is saved events *and* followed venues, so offering it on the Saved
// page would link a wider list under a heading promising the narrower one.
export function CalendarExport({
  did,
  compact = false,
  rss = false,
}: {
  did: string
  compact?: boolean
  rss?: boolean
}) {
  const t = useTranslate()
  const [origin, setOrigin] = useState('')
  useEffect(() => setOrigin(window.location.origin), [])
  if (!origin) return null
  const didParam = encodeURIComponent(did)
  const api = publicApiBaseUrl() || origin
  const icsUrl = `${api}/api/calendar.ics?did=${didParam}`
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
      {compact ? t('calendar.addToYour') : t('calendar.addTheseToYour')}
      {/* The comma lives inside the item it follows, not between two of them:
          this line is an inline *flex* row, so a separator of its own would
          be a flex item with a gap on each side — "iCal , Google Calendar". */}
      <span>
        <a href={webcalUrl} className="underline underline-offset-4">
          {t('calendar.ical')}
        </a>
        {/* The list grows a third item, so iCal and Google Calendar stop
            being a pair: "iCal, Google Calendar or RSS". */}
        {rss ? ',' : null}
      </span>
      {rss ? null : t('calendar.or')}
      <a
        href={googleUrl}
        target="_blank"
        rel="noreferrer"
        className="underline underline-offset-4"
      >
        {t('calendar.googleCalendar')}
      </a>
      {rss ? (
        <>
          {t('calendar.or')}
          <a
            href={`${api}/api/feed.xml?did=${didParam}`}
            // The feed is a document, not a page: a reader takes the URL, and
            // a viewer who clicks it gets raw XML — which must not replace the
            // feed they were reading. `type` is the hint a browser extension
            // reads to offer "subscribe" instead of showing the markup.
            type="application/rss+xml"
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-4"
          >
            {compact ? t('calendar.rss') : t('calendar.rssReader')}
          </a>
        </>
      ) : null}
    </p>
  )
}
