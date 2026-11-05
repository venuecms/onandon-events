import { memo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ArtistChip, EventWhen, TagChipLink } from '#/components/event-chrome'
import { FollowPill } from '#/components/venue-actions'
import { VerifiedTick } from '#/components/verified-tick'
import { eventCoverCandidates, venueLine } from '#/lib/display'
import { EVENT_CARD_BOX, EVENT_CARD_SURFACE } from '#/lib/layout'
import { cn } from '#/lib/utils'
import type { CardEvent } from '#/lib/events/types'

// The portrait ratio is the card, not the photo treatment: a cover fills the
// box it is given rather than deciding how big it is. The imageless card used
// to take a 230px floor instead, which made the grid uneven in two ways
// (VEN-1010) — see event-card.test.tsx. Nothing about the box depends on the
// record any more, so it is one string built once rather than a cn() call per
// card per render.
//
// EVENT_CARD_SURFACE is square and ringless: in the Riso-Style frames the
// cover bleeds into the corner of the card and the card has no outline of
// its own — the paper around it is the separation.
//
// `isolate` is what makes the stretched link below work. The cover layers sit
// at `-z-10` so the card's own text paints over them without needing a
// z-index of its own — and a block that *did* take one would become a
// stacking context painted above the link's `::after`, which is how the
// bottom strip of every card stopped being clickable the first time this was
// written. Without `isolate` the card is positioned but not a stacking
// context, and those negative layers would fall through it to behind the
// page.
const CARD_BOX = cn(
  'group relative isolate flex flex-col transition',
  EVENT_CARD_SURFACE,
  EVENT_CARD_BOX,
)

// The cover, and the reveal. At rest it is the riso print: desaturated, then
// let through the card's own light surface so it reads as a high-key grey
// rather than a photograph — the inversion VEN-1030 turned on, where the old
// theme darkened a cover so white text could sit on it and this one lightens
// it so ink can. On hover the print lifts off and the photograph is
// underneath at full colour, which is what the frames' flat greys cannot show
// and what the issue asked for.
//
// Two ways in, and touch is not one of them. A reveal needs a state the
// viewer can leave again, and touch has none: Tailwind v4 compiles
// `group-hover` inside `@media (hover: hover)` precisely so a tapped card
// does not sit revealed until something else is tapped. So a phone's route
// to the photograph is to open the event, where the cover is now in colour
// outright — that is the touch answer, not an omission to be patched here.
//
// For a keyboard the state does exist, and `has-focus-visible` is it.
// Specifically not `focus-within`, which shipped first and was wrong:
// focus-within also matches a *tapped* FOLLOW pill, so it reintroduced the
// stuck card on exactly the devices the media query rules out.
// `:focus-visible` is the browser's own answer to "did they get here by
// keyboard", and neither a tap nor a click on a button matches it.
const COVER_PHOTO = cn(
  'absolute inset-0 -z-10 size-full object-cover transition duration-75',
  'grayscale contrast-125 opacity-55',
  'group-hover:grayscale-0 group-hover:contrast-100 group-hover:opacity-100',
  'group-has-focus-visible:grayscale-0 group-has-focus-visible:contrast-100 group-has-focus-visible:opacity-100',
)

// Everything printed over the cover goes with the filter. Unfiltering the
// <img> alone would reveal a grained, washed colour photo, which is not the
// photo — see event-card.test.tsx, which holds the two layers to this.
const COVER_PRINT = cn(
  'absolute inset-0 -z-10 transition-opacity duration-75',
  'group-hover:opacity-0 group-has-focus-visible:opacity-0',
)

const HEADER_BLOCK = 'flex flex-col gap-1.5 p-4'

// The header's ink inverts as the photograph comes in, on the same two states
// and at the same speed. It goes on the block for the title, which inherits
// its colour, and again on the two lines that set their own.
//
// Only on a card with a photo to reveal: a coverless card stays on its light
// surface, where white text would disappear.
const HEADER_INK = cn(
  'transition-colors duration-75',
  'group-hover:text-white group-has-focus-visible:text-white',
)

// The outline of a FOLLOW pill on that same photograph. A filled "following"
// pill does not take this: it carries its own background, so it is readable
// as it is. `hover:` is here too, or hovering the pill itself would put the
// dark outline back.
const FOLLOW_PILL_INK = cn(
  'hover:border-white',
  'group-hover:border-white group-has-focus-visible:border-white',
)

// Card anatomy per App View v0: uppercase date/time line, bold display
// title, venue line, then artist chips and colored tag chips pinned to the
// bottom. The photo treatment steps through eventCoverCandidates() — the
// record's media[] cover first, then artist images — advancing on load
// errors so a dead blob never leaves an empty photo well.
//
// The venue line is a row rather than a caption since VEN-1032: the frames
// put a verified tick and a FOLLOW pill on it. Both are opt-in, and both
// are passed as primitives rather than as one `venue` object — this
// component is memoised, and an object literal built per card per render is
// exactly what would stop that working.
export const EventCard = memo(function EventCard({
  event,
  timeZone,
  // The publisher's own name out of its presence record — `undefined` when
  // it has not claimed a venue page, `null` when it claimed one under no
  // name. venueLine turns the three cases into a label and a tick.
  claimedName,
  // Whether the viewer follows the publisher — and `undefined` for "this
  // surface doesn't know", which is every surface except For You: signed
  // out, and on pages whose payload carries no follow list, there is no
  // pill rather than a pill that cannot say which way round it is.
  venueFollowing,
  // Stable across renders, for the memo's sake; the DID comes back as an
  // argument so one callback serves a whole feed.
  onVenueFollowingChange,
  // Which feed a tag chip filters: For You passes its own path, so a chip
  // narrows the feed it was clicked in.
  tagFeed,
}: {
  event: CardEvent
  timeZone: string
  claimedName?: string | null
  venueFollowing?: boolean
  onVenueFollowingChange?: (did: string, following: boolean) => void
  tagFeed?: '/' | '/events'
}) {
  const venue = venueLine(event, claimedName)
  const artists = event.artists ?? []
  const covers = eventCoverCandidates(event, 'feed_thumbnail')
  const [coverIndex, setCoverIndex] = useState(0)
  const cover = covers.at(coverIndex)

  return (
    // An <article> with a stretched link inside it, not a <Link> around
    // everything (VEN-1032). The frames put a FOLLOW button on the card, and
    // a <button> inside an <a> is interactive content inside a link — which
    // the HTML content model forbids and browsers resolve inconsistently.
    // The title's anchor spans the card through an `::after` instead, so the
    // whole box is still one click target while the pill is a sibling that
    // can take its own.
    //
    // Two things come with that and are worth naming. The card's accessible
    // name is now the title alone rather than every word on it, which is the
    // better link text anyway; and text on the card is selectable, where
    // dragging across a link used to drag the link.
    <article data-slot="event-card" className={CARD_BOX}>
      {cover ? (
        <>
          {/* The print at rest, the photograph on hover — see COVER_PHOTO. */}
          <img
            src={cover.url}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => setCoverIndex((i) => i + 1)}
            className={COVER_PHOTO}
          />
          <div
            aria-hidden
            className={cn(COVER_PRINT, 'riso-grain opacity-40')}
          />
          {/* Legibility wash under the header block only — the frames keep the
              middle of the photo clear and let the chips carry their own
              backgrounds at the foot. HEADER_INK inverts as this fades. */}
          <div
            aria-hidden
            className={cn(
              COVER_PRINT,
              'bg-gradient-to-b from-background/85 via-background/0 to-background/20',
            )}
          />
        </>
      ) : (
        <div
          aria-hidden
          className="riso-grain absolute inset-0 -z-10 opacity-40"
        />
      )}

      {/* No z-index and no `position` on either content block, deliberately.
          In-flow content already paints above the `-z-10` cover layers, and
          giving a block its own layer would put it above the title link's
          `::after` — which is a sibling of this div, not a descendant, so it
          cannot be lifted back over by any z-index of its own. */}
      <div className={cn(HEADER_BLOCK, cover && HEADER_INK)}>
        <EventWhen
          startsAt={event.startsAt}
          endsAt={event.endsAt}
          timeZone={timeZone}
          className={cn('text-[11px]', cover && HEADER_INK)}
        />
        <h3 className="font-display text-xl font-bold leading-snug line-clamp-3">
          <Link
            to="/events/$did/$rkey"
            params={{ did: event.did, rkey: event.rkey }}
            // The card's click target. `after:content-['']` is written out
            // even though the before/after variants supply an empty default,
            // because this one is load-bearing — a pseudo-element with no
            // content box is not clickable, and nothing else on the card
            // would say why it stopped working.
            className="after:absolute after:inset-0 after:content-['']"
          >
            {event.name}
          </Link>
        </h3>
        {venue.label ? (
          <div className="flex items-center gap-1.5">
            <p
              className={cn(
                'text-sm font-semibold text-foreground/75 line-clamp-1',
                cover && HEADER_INK,
              )}
            >
              {venue.label}
            </p>
            {venue.verified ? <VerifiedTick name={venue.label} /> : null}
            {venueFollowing !== undefined && onVenueFollowingChange ? (
              <FollowPill
                did={event.did}
                // The line beside it, only when that line *is* the
                // publisher's own claimed name — the same gate the tick
                // uses, and for the same reason: this follows `event.did`,
                // and on an aggregator-published event the line names one
                // of its venues rather than the repo. Naming the event
                // instead is true in every case and still tells one row
                // from another.
                subject={
                  venue.verified
                    ? venue.label
                    : `the publisher of “${event.name}”`
                }
                following={venueFollowing}
                onFollowingChange={onVenueFollowingChange}
                className={
                  cover && !venueFollowing ? FOLLOW_PILL_INK : undefined
                }
              />
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="mt-auto flex flex-col gap-1.5 p-4">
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
              <TagChipLink key={t} tag={t} to={tagFeed} />
            ))}
          </div>
        ) : null}
      </div>
    </article>
  )
})
