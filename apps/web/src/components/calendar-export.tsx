import { useEffect, useState } from 'react'
import { CalendarPlusIcon } from 'lucide-react'
import { publicApiBaseUrl } from '#/lib/api/base-url'
import { cn } from '#/lib/utils'
import { useTranslate } from '#/lib/i18n/context'

// URLs address the API (`publicApiBaseUrl()`), or the browser's origin when proxied, read after hydration.
// `rss` is For You's alone: that feed also carries followed venues, which the Saved heading does not promise.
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
      {/* The comma lives inside the item: as a flex item of its own it would get a gap on each side. */}
      <span>
        <a href={webcalUrl} className="underline underline-offset-4">
          {t('calendar.ical')}
        </a>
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
            // `type` is the hint a reader extension uses to offer "subscribe".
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
