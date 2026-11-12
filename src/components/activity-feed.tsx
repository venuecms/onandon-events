import { Link } from '@tanstack/react-router'
import { EllipsisIcon } from 'lucide-react'
import { EventWhen } from '#/components/event-chrome'
import { ActivityItemsSkeleton } from '#/components/skeletons'
import { Avatar, AvatarFallback, AvatarImage } from '#/components/ui/avatar'
import { cardFaces, cardPhrase } from '#/lib/activity/display'
import { activitySubject } from '#/lib/activity/feed'
import { locationLabel } from '#/lib/display'
import { useTranslate } from '#/lib/i18n/context'
import {
  ACTIVITY_CARD_SURFACE,
  COLUMN_TITLE,
  COLUMN_TITLE_GAP,
} from '#/lib/layout'
import { cn } from '#/lib/utils'
import type { ActivityItem } from '#/lib/activity/types'

// What people are doing — RSVP going/interested, and posts quoting an event —
// as cards carrying the event's date, title and account, then a face pile and
// "44 going…". Nothing on a card is interactive but the event link. One card
// per event: everyone going to or interested in it is named on that one card,
// where a card each repeated the same event down the column. Event-record news
// never reaches this component; the loaders scope items to the viewer.
export function ActivityFeed({
  items,
  signedIn,
  timeZone,
  degraded = false,
  // Nothing to show yet and a read in flight — the For You column fetches its
  // own payload when signed out, so unlike /activity it can render before one
  // exists. Here rather than in the column, so the header is the same markup in
  // every state.
  pending = false,
}: {
  items: ActivityItem[]
  signedIn: boolean
  timeZone: string
  degraded?: boolean
  pending?: boolean
}) {
  const t = useTranslate()
  return (
    <section
      aria-label={t('activity.feedLabel')}
      className={`flex flex-col ${COLUMN_TITLE_GAP}`}
    >
      {/* No ✕ beside it: dismissing the column wrote a collapsed state to the
          device, and nothing on a page without the column could undo that. */}
      <h2 className={COLUMN_TITLE}>{t('activity.columnTitle')}</h2>

      {degraded ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          <p>{t('activity.loadError')}</p>
          <p className="mt-1">{t('common.refreshToTryAgain')}</p>
        </div>
      ) : pending ? (
        // Ahead of the empty state, which would otherwise claim there is no
        // activity while the read that would say so is still running.
        <ActivityItemsSkeleton />
      ) : items.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          <p>{t('activity.empty')}</p>
          <p className="mt-1">
            {signedIn
              ? t('activity.emptySignedIn')
              : t('activity.emptySignedOut')}
          </p>
        </div>
      ) : (
        <ol className="flex flex-col gap-5">
          {items.map((item) => (
            // The subject is the card's identity in the join that built it, so
            // it is unique here by construction.
            <ActivityFeedItem
              key={activitySubject(item.entry)}
              item={item}
              timeZone={timeZone}
            />
          ))}
        </ol>
      )}
    </section>
  )
}

function ActivityFeedItem({
  item,
  timeZone,
}: {
  item: ActivityItem
  timeZone: string
}) {
  const t = useTranslate()
  // Hoisted rather than called in the JSX: layout-overflow.test.ts registers
  // this site by the source text of the expression that renders it, so a call
  // in children position re-breaks that guard every time the signature moves.
  const phrase = cardPhrase(t, item.lines)
  return (
    // The box is shared with the skeleton row standing in for it, so a
    // resolving column cannot snap from one shape to another; `relative
    // isolate` stays here because it is what the grain layer below needs.
    <li className={cn('relative isolate', ACTIVITY_CARD_SURFACE)}>
      {/* 18, matching the App View frame: it prints 1.81x as much ink on a
          panel as on the page around it, and this is the pass that makes up the
          difference over body::before's 22. This layer veils the panel without
          veiling the text on it, so every unit of it spends AA margin. */}
      <div
        aria-hidden
        className="riso-grain absolute inset-0 -z-10 rounded-[2px] opacity-18"
      />
      <ActivityEventRef item={item} timeZone={timeZone} />
      <div className="flex items-center gap-3">
        <FacePile lines={item.lines} />
        {/* Carries a display name or handle on a one-person card, so it is user
            text too. */}
        <p className="min-w-0 flex-1 font-display text-base leading-[normal] font-bold wrap-anywhere">
          {phrase}
        </p>
      </div>
      {/* Someone's own words, so a pasted URL is one unbreakable token — and
          this column is 340px on a desktop, narrower than the phone viewport
          that caught the same thing in VEN-990. */}
      {item.entry.text ? (
        <p className="border-l-2 border-border/60 pl-3 text-sm wrap-anywhere text-muted-foreground">
          {item.entry.text}
        </p>
      ) : null}
    </li>
  )
}

const FACE_OUTLINE = 'size-8 shrink-0 border border-surface'

// Overlapping faces, the first on top, then an ellipsis circle if the card has
// more people than faces. The count beside the pile says how many, so the
// circle is hidden from readers. A face is labelled rather than decorative.
function FacePile({ lines }: { lines: ActivityItem['lines'] }) {
  const { faces, more } = cardFaces(lines)
  return (
    <div className="isolate flex shrink-0 items-center *:not-first:-ml-2">
      {faces.map((face, i) => (
        // A layer per face, descending, so every face overlaps the one to its
        // right — where a single class for "not the first" let the third paint
        // over the second once MAX_NAMES went past two. Inline because the
        // depth is data: Tailwind only emits the `z-*` classes it can read in
        // this file.
        <Avatar
          key={face.did}
          role="img"
          aria-label={face.name}
          title={face.name}
          style={{ zIndex: faces.length - i }}
          className={FACE_OUTLINE}
        >
          <AvatarImage
            src={face.url}
            alt=""
            loading="lazy"
            className="object-cover"
          />
          <AvatarFallback aria-hidden className="text-sm font-bold">
            {face.initial}
          </AvatarFallback>
        </Avatar>
      ))}
      {more ? (
        // The same FACE_OUTLINE ring as a face, so the pile ends on a circle
        // cut from the card the way the others are rather than one that bleeds
        // into it. Its fill is a flat tint of the card's own ink, where a
        // gradient to transparent put the ring around nothing on its right-hand
        // side.
        <div
          aria-hidden
          style={{ zIndex: 0 }}
          className={cn(
            FACE_OUTLINE,
            'relative flex items-center justify-center rounded-full bg-foreground/5',
          )}
        >
          <EllipsisIcon className="size-4 text-muted-foreground" />
        </div>
      ) : null}
    </div>
  )
}

// The event a card is about: date caps line, bold title, account line — the
// three lines of the App View frame, at its own numbers.
function ActivityEventRef({
  item,
  timeZone,
}: {
  item: ActivityItem
  timeZone: string
}) {
  const { event } = item
  const venue = locationLabel(event.locations)
  return (
    <Link
      to="/events/$did/$rkey"
      params={{ did: event.did, rkey: event.rkey }}
      // Deliberately NOT preload="viewport", unlike EventCard: a dozen-plus of
      // this column's 80 short rows are on screen at once, and each preload is
      // the detail loader's two round trips. Intent lands early enough here.
      className="group flex flex-col gap-2 font-display text-base leading-[normal] font-bold"
    >
      <EventWhen
        startsAt={event.startsAt}
        endsAt={event.endsAt}
        timeZone={timeZone}
        className="pb-[2px] text-meta text-foreground/80"
      />
      <span className="wrap-anywhere group-hover:underline">{event.name}</span>
      {venue ? (
        <span className="wrap-anywhere text-muted-foreground">{venue}</span>
      ) : null}
    </Link>
  )
}
