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

// One card per event; nothing on it is interactive but the event link.
export function ActivityFeed({
  items,
  signedIn,
  timeZone,
  degraded = false,
  // Here rather than in the column, so the header is the same markup in every state.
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
      <h2 className={COLUMN_TITLE}>{t('activity.columnTitle')}</h2>

      {degraded ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          <p>{t('activity.loadError')}</p>
          <p className="mt-1">{t('common.refreshToTryAgain')}</p>
        </div>
      ) : pending ? (
        // Ahead of the empty state, which would claim no activity while the read runs.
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
  // Hoisted: layout-overflow.test.ts registers this site by the expression's source text.
  const phrase = cardPhrase(t, item.lines)
  return (
    // Shares its box with the skeleton row; `relative isolate` is what the grain layer needs.
    <li className={cn('relative isolate', ACTIVITY_CARD_SURFACE)}>
      {/* 18, per the App View frame. It veils the panel but not its text, so every unit spends AA margin. */}
      <div
        aria-hidden
        className="riso-grain absolute inset-0 -z-10 rounded-[2px] opacity-18"
      />
      <ActivityEventRef item={item} timeZone={timeZone} />
      <div className="flex items-center gap-3">
        <FacePile lines={item.lines} />
        {/* User text on a one-person card. */}
        <p className="min-w-0 flex-1 font-display text-base leading-[normal] font-bold wrap-anywhere">
          {phrase}
        </p>
      </div>
      {/* Someone's own words: a pasted URL is one unbreakable token. */}
      {item.entry.text ? (
        <p className="border-l-2 border-border/60 pl-3 text-sm wrap-anywhere text-muted-foreground">
          {item.entry.text}
        </p>
      ) : null}
    </li>
  )
}

const FACE_OUTLINE = 'size-8 shrink-0 border border-surface'

// The count beside the pile says how many, so the ellipsis is hidden from readers.
function FacePile({ lines }: { lines: ActivityItem['lines'] }) {
  const { faces, more } = cardFaces(lines)
  return (
    <div className="isolate flex shrink-0 items-center *:not-first:-ml-2">
      {faces.map((face, i) => (
        // A descending layer per face so each overlaps the one to its right; inline because Tailwind only emits
        // `z-*` classes it can read.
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
        // The same ring as a face, so the pile ends on a circle cut from the card.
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
      // Not preload="viewport": a dozen rows are on screen at once and each preload costs two round trips.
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
