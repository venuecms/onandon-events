import { Link } from '@tanstack/react-router'
import { XIcon } from 'lucide-react'
import { EventWhen, TagChip } from '#/components/event-chrome'
import { useTranslate } from '#/lib/i18n/context'
import type { MapPin } from '#/lib/map/points'

// What a pin opens. A card rather than a maplibre popup: a pin can hold a
// whole venue's programme, so this has to be a scrollable list, and anchoring
// that to a marker would put it half off-screen as often as not. It overlays
// the map at a fixed corner instead, which also means one card at a time by
// construction.
//
// Rows reuse the feed's date line and tag chips (event-chrome) so a map card
// and a feed card can't drift in how they read an event.
export function MapPinCard({
  pin,
  timeZone,
  onClose,
}: {
  pin: MapPin
  timeZone: string
  onClose: () => void
}) {
  const t = useTranslate()
  const venue = pin.events[0].venue
  // Sized off the wrapper, which spans the map: `w-full` capped by a max
  // width, and `max-h-full` rather than a percentage. Percentages need a
  // parent with a definite size to resolve against; without one a percentage
  // max-height is treated as no cap at all, and a venue with 25 events would
  // grow past the map's clipped edge with its list never becoming scrollable.
  return (
    <div
      className="pointer-events-auto flex max-h-full w-full max-w-[22rem] flex-col overflow-hidden rounded-lg bg-card/95 ring-1 ring-border backdrop-blur"
      role="dialog"
      aria-label={venue ?? t('map.eventsAtLocation')}
    >
      <div className="flex items-start gap-2 border-b border-border/60 p-3">
        <div className="min-w-0 flex-1">
          <p className="truncate font-display text-sm font-bold">
            {venue ?? t('map.thisLocationTitle')}
          </p>
          <p className="text-xs text-muted-foreground">
            {t('map.pinEvents', { count: pin.events.length })}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('common.close')}
          className="rounded-full p-1 text-muted-foreground transition hover:bg-secondary hover:text-foreground"
        >
          <XIcon className="size-4" aria-hidden />
        </button>
      </div>
      <ul className="divide-y divide-border/60 overflow-y-auto">
        {pin.events.map((event) => (
          <li key={event.uri}>
            <Link
              to="/events/$did/$rkey"
              params={{ did: event.did, rkey: event.rkey }}
              className="flex flex-col gap-1 p-3 transition hover:bg-secondary/60"
            >
              <EventWhen
                startsAt={event.startsAt}
                endsAt={event.endsAt}
                timeZone={timeZone}
                className="text-[10px]"
              />
              <span className="font-display text-base font-bold leading-snug line-clamp-2">
                {event.name}
              </span>
              {event.tags.length ? (
                <span className="flex flex-wrap gap-1">
                  {event.tags.slice(0, 4).map((tag) => (
                    <TagChip key={tag} tag={tag} />
                  ))}
                </span>
              ) : null}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}
