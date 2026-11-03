import { memo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ArtistChip, EventWhen, TagChip } from '#/components/event-chrome'
import { eventCoverCandidates, locationLabel } from '#/lib/display'
import { EVENT_CARD_BOX } from '#/lib/layout'
import { cn } from '#/lib/utils'
import type { VenueEvent } from '#/lib/events/types'

// The portrait ratio is the card, not the photo treatment: a cover fills the
// box it is given rather than deciding how big it is. The imageless card used
// to take a 230px floor instead, which made the grid uneven in two ways
// (VEN-1010) — see event-card.test.tsx. Nothing about the box depends on the
// record any more, so it is one string built once rather than a cn() call per
// card per render.
const CARD_BOX = cn(
  'group relative flex flex-col overflow-hidden rounded-lg bg-card ring-1 ring-border transition hover:ring-foreground/25',
  EVENT_CARD_BOX,
)

// Card anatomy per App View v0: uppercase date/time line, bold display
// title, venue line, then artist chips and colored tag chips pinned to the
// bottom. The photo treatment steps through eventCoverCandidates() — the
// record's media[] cover first, then artist images — advancing on load
// errors so a dead blob never leaves an empty photo well.
export const EventCard = memo(function EventCard({
  event,
  timeZone,
}: {
  event: VenueEvent
  timeZone: string
}) {
  const venue = locationLabel(event.locations)
  const artists = event.artists ?? []
  const covers = eventCoverCandidates(event, 'feed_thumbnail')
  const [coverIndex, setCoverIndex] = useState(0)
  const cover = covers.at(coverIndex)

  return (
    <Link
      to="/events/$did/$rkey"
      params={{ did: event.did, rkey: event.rkey }}
      data-slot="event-card"
      className={CARD_BOX}
    >
      {cover ? (
        <>
          <img
            src={cover.url}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => setCoverIndex((i) => i + 1)}
            className="absolute inset-0 size-full object-cover opacity-70 transition group-hover:opacity-80"
          />
          <div
            aria-hidden
            className="absolute inset-0 bg-gradient-to-b from-black/75 via-black/25 to-black/80"
          />
        </>
      ) : (
        <div
          aria-hidden
          className="absolute inset-0 bg-gradient-to-b from-white/[0.04] to-black/40"
        />
      )}

      <div className="relative flex flex-col gap-1.5 p-4">
        <EventWhen
          startsAt={event.startsAt}
          endsAt={event.endsAt}
          timeZone={timeZone}
          className="text-[11px]"
        />
        <h3 className="font-display text-xl font-bold leading-snug line-clamp-3">
          {event.name}
        </h3>
        {venue ? (
          <p className="text-sm text-foreground/75 line-clamp-1">{venue}</p>
        ) : null}
      </div>

      <div className="relative mt-auto flex flex-col gap-1.5 p-4">
        {artists.length ? (
          <div className="flex flex-wrap gap-1">
            {artists.slice(0, 3).map((a) => (
              <ArtistChip key={`${a.name}-${a.order}`} name={a.name} />
            ))}
            {artists.length > 3 ? <ArtistChip name="…" /> : null}
          </div>
        ) : null}
        {event.tags.length ? (
          <div className="flex flex-wrap gap-1">
            {event.tags.slice(0, 4).map((t) => (
              <TagChip key={t} tag={t} />
            ))}
          </div>
        ) : null}
      </div>
    </Link>
  )
})
