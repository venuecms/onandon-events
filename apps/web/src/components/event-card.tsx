import { memo, useEffect, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ArtistChip, EventWhen, TagChipLink } from '#/components/event-chrome'
import { EventCardMenu } from '#/components/event-card-menu'
import { GenerativeCover } from '#/components/generative-cover'
import { VerifiedTick } from '#/components/verified-tick'
import { eventCoverCandidates, venueLine } from '#/lib/display'
import { useEventDeleted } from '#/lib/events/deleted-events'
import { useTranslate } from '#/lib/i18n/context'
import { COVER_PRINT, EVENT_CARD_BOX, EVENT_CARD_SURFACE } from '#/lib/layout'
import { cn } from '#/lib/utils'
import type { CardEvent } from '#/lib/events/types'

// The portrait ratio is the card, not the photo treatment: a cover fills the box it
// is given rather than deciding how big it is. The imageless card used to take a
// 230px floor instead, which made the grid uneven in two ways (VEN-1010). Nothing
// about the box depends on the record any more, so it is one string built once.
//
// EVENT_CARD_SURFACE is square and ringless: in the Riso-Style frames the cover
// bleeds into the corner of the card and the paper around it is the separation.
//
// `isolate` is what makes the stretched link below work. The cover layers sit at
// `-z-10` so the card's own text paints over them without a z-index of its own — and
// a block that *did* take one would become a stacking context painted above the
// link's `::after`, which is how the bottom strip of every card stopped being
// clickable the first time this was written. Without `isolate` the card is positioned
// but not a stacking context, and those negative layers would fall through it to
// behind the page.
const CARD_BOX = cn(
  'group relative isolate flex flex-col transition',
  EVENT_CARD_SURFACE,
  EVENT_CARD_BOX,
)

// The cover, and the reveal. At rest it is the riso print: desaturated, then let
// through the card's own light surface so it reads as a high-key grey rather than a
// photograph — the inversion VEN-1030 turned on, where the old theme darkened a cover
// so white text could sit on it and this one lightens it so ink can. On hover the
// print lifts off and the photograph is underneath at full colour.
//
// Three ways in. Tailwind v4 compiles `group-hover` inside `@media (hover: hover)` so
// a tapped card does not sit revealed until something else is tapped, which leaves
// touch to `group-active`: colour for as long as the finger is down.
//
// For a keyboard the state is `has-focus-visible`, specifically not `focus-within`,
// which shipped first and was wrong: focus-within also matches a *tapped* control, so
// it reintroduced the stuck card on exactly the devices the media query rules out.
const COVER_PHOTO = cn(
  'absolute inset-0 -z-10 size-full object-cover transition duration-75',
  'grayscale contrast-125 opacity-55',
  'group-hover:grayscale-0 group-hover:contrast-100 group-hover:opacity-100',
  'group-active:grayscale-0 group-active:contrast-100 group-active:opacity-100',
  'group-has-focus-visible:grayscale-0 group-has-focus-visible:contrast-100 group-has-focus-visible:opacity-100',
)

// Everything printed over the cover goes with the filter: unfiltering the
// <img> alone would reveal a grained, washed colour photo, which is not the
// photo.

// The ink half of the duotone, and the reason the at-rest cover is not a
// black-and-white photo (VEN-1038). `grayscale` on its own is neutral, and a neutral
// photograph is the one thing on the card that ignores the theme's ink entirely —
// pick a blue ink and every surface turns faintly blue around a grey rectangle.
//
// Under the <img> rather than over it, at -z-20: the photo sits at `opacity-55`, so an
// ink wash there tints the print without a blend mode. Nothing over the photo can do
// this job — a wash on top tints the revealed colour photograph too.
//
// 12% and not more because the wash also darkens: the at-rest header prints in dark
// ink straight onto the cover below its gradient, and every level taken off the photo
// comes off that contrast. At 12% a mid-grey lands 11 levels darker than it did; at
// 25% it was 24.
//
// No reveal states: the photograph goes opaque on hover and covers this by itself.
const COVER_DUOTONE = 'absolute inset-0 -z-20 bg-foreground/12'

const HEADER_BLOCK = 'flex flex-col gap-1.5 p-4'

// The header's ink inverts as the photograph comes in, on the same two states and at
// the same speed. Only on a card with a photo to reveal: a coverless card stays on
// its light surface, where white text would disappear.
const HEADER_INK = cn(
  'transition-colors duration-75',
  'group-hover:text-print-paper group-active:text-print-paper group-has-focus-visible:text-print-paper',
)

// Card anatomy per App View v0: uppercase date/time line, bold display title, venue
// line, then artist chips and coloured tag chips pinned to the bottom. The photo
// treatment steps through eventCoverCandidates() — the record's media[] cover first,
// then artist images — advancing on load errors so a dead blob never leaves an empty
// photo well.
//
// The venue line is a row rather than a caption since VEN-1032, when the frames put a
// verified tick and a FOLLOW pill on it. The pill is gone again (VEN-1055): a card is
// overwhelmingly seen inside For You, which is composed *out of* the viewer's follows,
// so the control was offering to do a thing that was already done. Following is now
// the event page's job, where there is room to say whose repo is being followed.
export const EventCard = memo(function EventCard({
  event,
  timeZone,
  // The publisher's own name out of its presence record — `undefined` when it has not
  // claimed a venue page, `null` when it claimed one under no name. venueLine turns
  // the three cases into a label and a tick.
  claimedName,
  // Which feed a tag chip filters: For You passes its own path, so a chip narrows the
  // feed it was clicked in.
  tagFeed,
  // Who is looking, where the surface drawing the card knows — which is what
  // decides whether this card offers its author the delete menu (VEN-1145).
  // Absent on the surfaces that don't know, and a card that cannot say whose
  // it is offers nothing.
  viewerDid,
}: {
  event: CardEvent
  timeZone: string
  claimedName?: string | null
  tagFeed?: '/' | '/events'
  viewerDid?: string | null
}) {
  const venue = venueLine(event, claimedName)
  const artists = event.artists ?? []
  const covers = eventCoverCandidates(event, 'feed_thumbnail')
  const [coverIndex, setCoverIndex] = useState(0)
  const cover = covers.at(coverIndex)
  // Deleted in this document, by whichever card's menu did it — see
  // deleted-events. Read by every card rather than held by the one that
  // deleted it, so the answer survives a remount (the Images switch redraws
  // these surfaces without any navigation) and reaches the same event's card
  // on the other feeds.
  const deleted = useEventDeleted(event.did, event.rkey)
  // Whether this card is the one the delete happened on. Captured once per
  // instance: a card that *mounts* into an already-deleted event — a
  // navigation back to a feed the server still answers with it, the Images
  // switch — must not pull focus and scroll the page to a placeholder, which
  // is what the card that was just deleted on has to do (see DeletedCard).
  const deletedOnMount = useRef(deleted)
  // The record is in the viewer's own repo, which is the whole of what makes it
  // theirs to delete — the store's `did` is the repo the record was ingested
  // from, and their PDS will write nothing else.
  const owned = viewerDid != null && viewerDid === event.did

  // The card's slot in the grid, kept rather than emptied: a hole where a card
  // was reads as a layout bug, and the author is owed the confirmation.
  if (deleted) return <DeletedCard announce={!deletedOnMount.current} />

  return (
    // An <article> with a stretched link inside it, not a <Link> around everything
    // (VEN-1032). The card carries controls of its own — the FOLLOW pill at the time,
    // the tag chips since — and interactive content inside a link is something the
    // HTML content model forbids and browsers resolve inconsistently. The title's
    // anchor spans the card through an `::after` instead, so the whole box is still
    // one click target while a chip is a sibling that can take its own.
    //
    // Two things come with that: the card's accessible name is now the title alone,
    // which is the better link text anyway, and text on the card is selectable, where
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
        // Lower than the cover's pass: there is no photograph here for the grain to
        // print onto, just the card's own fill, and the page's overlay is already
        // grainy over it.
        //
        // 18, fitted to the design rather than argued down from the look (VEN-1043).
        // A panel in the App View frame carries visibly more grain than the page
        // around it, and the frame exports at 1:1: on its 237 panels the grain lays
        // 10.41 levels of ink against the 6.13 it lays on the 251 page, which is 1.81x
        // the veil once the smaller paper-to-ink range is taken out. 18 against
        // body::before's 22 gives 1.80x.
        //
        // That is a rise from the 6 VEN-1038 left, and the retuned tile pays for it:
        // this is the layer that squeezes the theme's tightest pair, because it veils
        // the card without veiling the text on it. The veiled-contrast test in
        // theme.test.ts, not this comment, is what will stop the next rise.
        <>
          {/* Before the grain, which prints over the drawing the way it
              prints over a photograph. */}
          <GenerativeCover />
          <div
            aria-hidden
            className="riso-grain absolute inset-0 -z-10 opacity-18"
          />
        </>
      )}

      {/* No z-index and no `position` on either content block, deliberately.
          In-flow content already paints above the `-z-10` cover layers, and
          giving a block its own layer would put it above the title link's
          `::after` — which is a sibling of this div, not a descendant, so it
          cannot be lifted back over by any z-index of its own. */}
      <div className={cn(HEADER_BLOCK, cover && HEADER_INK, owned && 'pe-11')}>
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
            // Preload as soon as the card scrolls into view, not on hover (VEN-1047):
            // the event page's public half is then already in the query cache when the
            // click lands. The cost is real — two server-fn round trips per card — but
            // it is paced by scrolling, both responses are server- and CDN-cached, and
            // eventDetailQuery's staleTime answers a repeat preload from the client
            // cache. The activity rail's 80 short rows say no to the same trade.
            preload="viewport"
            // The card's click target. `after:content-['']` is written out even though
            // the before/after variants supply an empty default, because this one is
            // load-bearing — a pseudo-element with no content box is not clickable,
            // and nothing else on the card would say why it stopped working.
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

      {/* Last, so it paints above the title link's `::after` and takes its own
          click — see the note on TRIGGER. */}
      {owned ? (
        <EventCardMenu did={event.did} rkey={event.rkey} name={event.name} />
      ) : null}
    </article>
  )
})

// The box the deleted card leaves behind, in the card's own shape so the row
// it was in keeps its rhythm.
//
// `announce` takes focus, which is not a flourish: the dialog the viewer just
// confirmed in was inside the card this replaces, so Radix has nowhere to
// return focus to and it falls to <body> — the next Tab would restart at the
// top of the page. It is also what reads the confirmation out, where
// `role="status"` alone would not: the live region and its text arrive in the
// same commit, which a screen reader takes as the region's initial content.
//
// Only on the card the delete was made from. A placeholder standing in for an
// event deleted earlier in the session is just a box; taking focus on its
// mount would scroll the page to it on arrival.
function DeletedCard({ announce }: { announce: boolean }) {
  const t = useTranslate()
  const box = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!announce) return
    // Only when nothing holds focus, which is the case this is for: the dialog
    // that was confirmed in lived inside the card this replaces, so Radix has
    // nothing to return focus to and it lands on <body>. The dialog can also
    // be left while the write runs (see EventCardMenu) — and then the viewer
    // is somewhere else on the page, where their focus belongs.
    if (document.activeElement !== document.body) return
    box.current?.focus()
  }, [announce])
  return (
    <article
      ref={box}
      data-slot="event-card"
      role="status"
      // Focusable, not in the tab order: this is a sentence, and a card that
      // stopped existing must not become a tab stop for everyone after it.
      tabIndex={-1}
      className={cn(
        CARD_BOX,
        'items-center justify-center p-4 outline-none',
        'focus-visible:ring-[3px] focus-visible:ring-ring/50',
      )}
    >
      <p className="text-sm text-muted-foreground">{t('eventMenu.deleted')}</p>
    </article>
  )
}
