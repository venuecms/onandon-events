import { Link } from '@tanstack/react-router'
import { VerifiedTick } from '#/components/verified-tick'
import { claimedNameFor, formatTimeRange, venueLine } from '#/lib/display'
import { deletedEventKey, useDeletedEvents } from '#/lib/events/deleted-events'
import { useLocale } from '#/lib/i18n/context'
import { AGENDA_COLUMNS, AGENDA_GAP } from '#/lib/layout'
import type { AgendaDay } from '#/lib/display'
import type { CardEvent } from '#/lib/events/types'

// Deliberately photoless: six covers in a day would make it a card grid again.
export function EventAgenda({
  days,
  timeZone,
  // A DID mapped to `null` claimed under no name, which venueLine will not
  // tick.
  claimedNames,
}: {
  days: AgendaDay[]
  timeZone: string
  claimedNames?: ReadonlyMap<string, string | null>
}) {
  // Dropped, not placeholdered as on the card grid: a row has no slot to keep.
  const deleted = useDeletedEvents()
  const shown =
    deleted.size === 0
      ? days
      : days
          .map((day) => ({
            ...day,
            items: day.items.filter(
              (event) => !deleted.has(deletedEventKey(event.did, event.rkey)),
            ),
          }))
          .filter((day) => day.items.length > 0)
  return (
    <div className={`flex flex-col ${AGENDA_GAP}`}>
      {shown.map((day) => (
        // `key` is the dayKey: two zones can print the same gutter label, and
        // the undated group's key is ''.
        <section
          key={day.key}
          aria-label={day.label}
          className={AGENDA_COLUMNS}
        >
          <h3 className="font-display text-lg font-bold text-muted-foreground">
            {day.label}
          </h3>
          <ul className={`flex flex-col ${AGENDA_GAP}`}>
            {day.items.map((event) => (
              <AgendaRow
                key={event.uri}
                event={event}
                timeZone={timeZone}
                claimedName={claimedNameFor(claimedNames, event.did)}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

function AgendaRow({
  event,
  timeZone,
  claimedName,
}: {
  event: CardEvent
  timeZone: string
  claimedName?: string | null
}) {
  const locale = useLocale()
  const venue = venueLine(event, claimedName)
  const when = formatTimeRange(locale, event.startsAt, event.endsAt, timeZone)
  return (
    <li className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
      <Link
        to="/events/$did/$rkey"
        params={{ did: event.did, rkey: event.rkey }}
        className="font-display text-lg font-bold wrap-anywhere hover:underline"
      >
        {event.name}
      </Link>
      {venue.label ? (
        <span className="inline-flex items-center gap-1 text-base text-muted-foreground wrap-anywhere">
          {venue.label}
          {venue.verified ? <VerifiedTick name={venue.label} /> : null}
        </span>
      ) : null}
      {when ? (
        <span className="text-sm whitespace-nowrap text-muted-foreground">
          {when}
        </span>
      ) : null}
    </li>
  )
}
