import { Link } from '@tanstack/react-router'
import { VerifiedTick } from '#/components/verified-tick'
import { claimedNameFor, formatTimeRange, venueLine } from '#/lib/display'
import { deletedEventKey, useDeletedEvents } from '#/lib/events/deleted-events'
import { useLocale } from '#/lib/i18n/context'
import { AGENDA_COLUMNS, AGENDA_GAP } from '#/lib/layout'
import type { AgendaDay } from '#/lib/display'
import type { CardEvent } from '#/lib/events/types'

/**
 * The agenda list from the Riso-Style frames (VEN-1032): the day in a left
 * gutter — "Thu 10.9" — and that day's events as rows to its right.
 *
 * A list rather than a grid of cards, and the difference is what it is for.
 * A card grid answers "what is on"; an agenda answers "what is on *when*",
 * which is the question a list of your own events is read with. So it is the
 * Saved page's layout, and what every surface — Saved included — draws when the
 * viewer turns Images off.
 *
 * Deliberately photoless. The frames draw no covers here and the reason
 * holds beyond the frames: a day with six rows in it is six lines of type,
 * and six covers would make it six cards — at which point it is the grid
 * again, with a date beside it.
 */
export function EventAgenda({
  days,
  timeZone,
  // The publishers that claimed a venue page, each with the name it claimed
  // under — the card's `claimedName` for a whole list. Optional for the same
  // reason it is on the card: most surfaces do not know, and a tick nobody
  // can vouch for is worse than none. A DID present with a `null` value is a
  // claim made under no name, which venueLine will not tick.
  claimedNames,
}: {
  days: AgendaDay[]
  timeZone: string
  claimedNames?: ReadonlyMap<string, string | null>
}) {
  // An event this document deleted is a row linking to a page that no longer
  // has anything to show (VEN-1145). Dropped rather than given a placeholder,
  // which is the card grid's answer: there is no slot to keep here, and a
  // whole day can go with its last row. The delete is only ever made from a
  // card, so a row vanishing is always something the viewer just did on the
  // other view of the same list.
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
        // `key` is the dayKey, not the label: two different days in two
        // zones can print the same gutter text, and the undated group's key
        // is the empty string, which no dated group can take.
        <section
          key={day.key}
          aria-label={day.label}
          // The gutter is a fixed track so every day's rows start on the
          // same left edge, which is the whole look. It collapses below sm,
          // where a column that wide out of a 390px screen is most of the
          // title's width. AGENDA_COLUMNS holds the measurement and why.
          className={AGENDA_COLUMNS}
        >
          {/* Left-aligned in its track, which is how the frames set it: the
              dates line up with each other down the page rather than
              against the titles beside them. */}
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
  // The same rule the card applies, from the same place: these two lists
  // show the same events, and two copies of "what names this venue" drifted
  // the first time they were written separately.
  const locale = useLocale()
  const venue = venueLine(event, claimedName)
  // The gutter already carries the day, so the row only adds the time —
  // and only when the record has one. formatTimeRange spells out a date for
  // an end on a later day, which is exactly the case a day-keyed list would
  // otherwise hide.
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
