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
// Three ways in. Tailwind v4 compiles `group-hover` inside `@media (hover:
// hover)` so a tapped card does not sit revealed until something else is
// tapped, which leaves touch to `group-active`: colour for as long as the finger
// is down, and it can leave again by itself.
//
// For a keyboard the state is `has-focus-visible`.
// Specifically not `focus-within`, which shipped first and was wrong:
// focus-within also matches a *tapped* FOLLOW pill, so it reintroduced the
// stuck card on exactly the devices the media query rules out.
// `:focus-visible` is the browser's own answer to "did they get here by
// keyboard", and neither a tap nor a click on a button matches it.
const COVER_PHOTO = cn(
  'absolute inset-0 -z-10 size-full object-cover transition duration-75',
  'grayscale contrast-125 opacity-55',
  'group-hover:grayscale-0 group-hover:contrast-100 group-hover:opacity-100',
  'group-active:grayscale-0 group-active:contrast-100 group-active:opacity-100',
  'group-has-focus-visible:grayscale-0 group-has-focus-visible:contrast-100 group-has-focus-visible:opacity-100',
)

// Everything printed over the cover goes with the filter. Unfiltering the
// <img> alone would reveal a grained, washed colour photo, which is not the
// photo — see event-card.test.tsx, which holds the two layers to this.
const COVER_PRINT = cn(
  'absolute inset-0 -z-10 transition-opacity duration-75',
  'group-hover:opacity-0 group-active:opacity-0 group-has-focus-visible:opacity-0',
)

// The ink half of the duotone, and the reason the at-rest cover is not a
// black-and-white photo (VEN-1038). `grayscale` on its own is neutral, and a
// neutral photograph is the one thing on the card that ignores the theme's
// ink entirely — pick a blue ink and every surface turns faintly blue around
// a grey rectangle.
//
// Under the <img> rather than over it, at -z-20: the photo sits at
// `opacity-55`, so whatever is behind it is half of what you see, and an ink
// wash there tints the print without a blend mode. (`isolate` on the card
// means a negative z-index still paints above the card's own background, so
// this lands between the two.) Nothing over the photo can do this job — a
// wash on top tints the revealed colour photograph too, and the grain is
// speckle rather than tone.
//
// 12% and not more because the wash also darkens: the at-rest header prints
// in dark ink straight onto the cover below its gradient, and every level
// taken off the photo comes off that contrast. At 12% a mid-grey lands 11
// levels darker than it did; at 25% it was 24, which is enough to matter.
//
// No reveal states: the photograph goes opaque on hover and covers this by
// itself, so a transition here would only cost a second animated layer.
const COVER_DUOTONE = 'absolute inset-0 -z-20 bg-foreground/12'

const HEADER_BLOCK = 'flex flex-col gap-1.5 p-4'

// The header's ink inverts as the photograph comes in, on the same two states
// and at the same speed. It goes on the block for the title, which inherits
// its colour, and again on the two lines that set their own.
//
// Only on a card with a photo to reveal: a coverless card stays on its light
// surface, where white text would disappear.
const HEADER_INK = cn(
  'transition-colors duration-75',
  'group-hover:text-print-paper group-active:text-print-paper group-has-focus-visible:text-print-paper',
)

// The outline of a FOLLOW pill on that same photograph. A filled "following"
// pill does not take this: it carries its own background, so it is readable
// as it is. `hover:` is here too, or hovering the pill itself would put the
// dark outline back.
const FOLLOW_PILL_INK = cn(
  'hover:border-print-paper',
  'group-hover:border-print-paper group-active:border-print-paper group-has-focus-visible:border-print-paper',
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
          {/* The ink the print is pulled in — see COVER_DUOTONE. Behind the
              photo, so it has to be written before it is read. */}
          <div aria-hidden className={COVER_DUOTONE} />
          {/* The print at rest, the photograph on hover — see COVER_PHOTO. */}
          <img
            src={cover.url}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => setCoverIndex((i) => i + 1)}
            className={COVER_PHOTO}
          />
          {/* 22, matching body::before. A cover is a photograph, and the
              design prints the same grain over its photographs as over the
              paper — so this pass and the page's land roughly twice the page
              grain on a cover, which is what the frames show. Unlike the
              coverless panel below, nothing here is held down by AA: the
              text over a cover sits on HEADER_INK and its own wash, not on
              --muted-foreground. */}
          <div
            aria-hidden
            className={cn(COVER_PRINT, 'riso-grain opacity-22')}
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
        // Lower than the cover's pass: there is no photograph here for the
        // grain to print onto, just the card's own fill, and the page's
        // overlay is already grainy over it.
        //
        // 18, and fitted to the design rather than argued down from the look
        // (VEN-1043). A panel in the App View frame carries visibly more
        // grain than the page around it, and the frame exports at 1:1, so
        // the gap is measurable: on its 237 panels the grain lays 10.41
        // levels of ink against the 6.13 it lays on the 251 page, which is
        // 1.81x the veil once the smaller paper-to-ink range is taken out.
        // The page's pass alone gives a panel 1.00x, and 18 against
        // body::before's 22 gives 1.80x.
        //
        // That is a rise from the 6 VEN-1038 left, and it is the retuned tile
        // that pays for it: this is the layer that squeezes the theme's
        // tightest pair, because it veils the card without veiling the text
        // on it — it sits behind the content, where the page's layer sits
        // over everything — so every unit of it costs --muted-foreground on
        // --card. The tile now spends a quarter of the deviation it did on
        // the same veil, which is where the margin came from. The number
        // that governs it is still the veiled-contrast test in
        // theme.test.ts, and that test, not this comment, is what will stop
        // the next rise.
        <div
          aria-hidden
          className="riso-grain absolute inset-0 -z-10 opacity-18"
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
            // Preload as soon as the card scrolls into view, not on hover
            // (VEN-1047): the event page's public half is then already in
            // the query cache when the click lands, so opening a visible
            // card paints instantly. The cost is real — the detail loader is
            // fetchEvent then fetchVenueLabel, two server-fn round trips per
            // card — but it is paced by scrolling (a grid shows a handful of
            // cards at once), both responses are server- and CDN-cached, and
            // eventDetailQuery's staleTime answers a repeat preload from the
            // client cache. The activity rail's 80 short rows say no to the
            // same trade (see activity-feed.tsx).
            preload="viewport"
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
