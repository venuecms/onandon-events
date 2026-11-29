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

// `isolate` makes the card the stacking context for its `-z-10` cover layers.
// Content must take no z-index, or it lids the title link's `::after`.
const CARD_BOX = cn(
  'group relative isolate flex flex-col transition',
  EVENT_CARD_SURFACE,
  EVENT_CARD_BOX,
)

// `has-focus-visible`, not `focus-within`: focus-within also matches a tapped
// control and sticks the reveal on touch devices.
const COVER_PHOTO = cn(
  'absolute inset-0 -z-10 size-full object-cover transition duration-75',
  'grayscale contrast-125 opacity-55',
  'group-hover:grayscale-0 group-hover:contrast-100 group-hover:opacity-100',
  'group-active:grayscale-0 group-active:contrast-100 group-active:opacity-100',
  'group-has-focus-visible:grayscale-0 group-has-focus-visible:contrast-100 group-has-focus-visible:opacity-100',
)

// Under the photo (at opacity-55) so it tints only the print. 12%, because it
// also darkens, and the at-rest header ink prints over it.
const COVER_DUOTONE = 'absolute inset-0 -z-20 bg-foreground/12'

const HEADER_BLOCK = 'flex flex-col gap-1.5 p-4'

const HEADER_INK = cn(
  'transition-colors duration-75',
  'group-hover:text-print-paper group-active:text-print-paper group-has-focus-visible:text-print-paper',
)

export const EventCard = memo(function EventCard({
  event,
  timeZone,
  // `undefined`: no venue page claimed; `null`: claimed under no name.
  claimedName,
  tagFeed,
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
  // Read from the document, not held here, so it survives a remount.
  const deleted = useEventDeleted(event.did, event.rkey)
  // Captured once: a card that mounts already deleted must not pull focus to
  // its placeholder.
  const deletedOnMount = useRef(deleted)
  const owned = viewerDid != null && viewerDid === event.did

  if (deleted) return <DeletedCard announce={!deletedOnMount.current} />

  return (
    // A stretched link rather than a <Link> around the card: the chips are
    // interactive, and a link cannot contain them.
    <article data-slot="event-card" className={CARD_BOX}>
      {cover ? (
        <>
          <div aria-hidden className={COVER_DUOTONE} />
          <img
            src={cover.url}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => setCoverIndex((i) => i + 1)}
            className={COVER_PHOTO}
          />
          {/* 22, matching body::before. */}
          <div
            aria-hidden
            className={cn(COVER_PRINT, 'riso-grain opacity-22')}
          />
          <div
            aria-hidden
            className={cn(
              COVER_PRINT,
              'bg-gradient-to-b from-background/85 via-background/0 to-background/20',
            )}
          />
        </>
      ) : (
        // Fitted to the design's panel grain; theme.test.ts's veiled-contrast
        // test caps it.
        <>
          <GenerativeCover />
          <div
            aria-hidden
            className="riso-grain absolute inset-0 -z-10 opacity-18"
          />
        </>
      )}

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
            // On viewport rather than hover, so the event page is cached before
            // the click.
            preload="viewport"
            // `after:content-['']` is load-bearing: a pseudo-element with no
            // content isn't clickable.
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

      {/* Last, so it paints above the title link's `::after`. */}
      {owned ? (
        <EventCardMenu did={event.did} rkey={event.rkey} name={event.name} />
      ) : null}
    </article>
  )
})

// `announce` takes focus: the dialog lived inside the card this replaces, so
// focus would fall to <body>. It is also what reads the confirmation out.
function DeletedCard({ announce }: { announce: boolean }) {
  const t = useTranslate()
  const box = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!announce) return
    // The dialog can be left mid-write, so focus may already be elsewhere.
    if (document.activeElement !== document.body) return
    box.current?.focus()
  }, [announce])
  return (
    <article
      ref={box}
      data-slot="event-card"
      role="status"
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
