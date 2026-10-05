import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { XIcon } from 'lucide-react'
import { EventWhen } from '#/components/event-chrome'
import { SocialActions } from '#/components/social-actions'
import { activityPhrase } from '#/lib/activity/display'
import { ACTIVITY_CATEGORY } from '#/lib/activity/types'
import { locationLabel } from '#/lib/display'
import { cn } from '#/lib/utils'
import type { ActivityItem } from '#/lib/activity/types'

const TABS = [
  { key: 'events', label: 'EVENTS' },
  { key: 'all', label: 'ALL' },
] as const

type TabKey = (typeof TABS)[number]['key']

// Activity Feed per App View v0 (desktop For You middle column + mobile
// Activity tab): EVENTS | ALL tabs, items of "<actor> added:" over a quoted
// event card, cancellation/sold-out sentences, and a social action row per
// item. EVENTS shows event-derived items only; ALL additionally admits the
// social kinds — RSVP going/interested, and posts (invites) quoting an
// event, which carry their text and a live action row.
export function ActivityFeed({
  items,
  signedIn,
  timeZone,
  degraded = false,
  onClose,
}: {
  items: ActivityItem[]
  signedIn: boolean
  timeZone: string
  degraded?: boolean
  onClose?: () => void
}) {
  const [tab, setTab] = useState<TabKey>('events')
  const visible =
    tab === 'all'
      ? items
      : items.filter((i) => ACTIVITY_CATEGORY[i.entry.kind] === 'event')

  return (
    <section aria-label="Activity feed" className="flex flex-col gap-4">
      <div className="flex items-center gap-4 border-b border-border/60 pb-2">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={cn(
              'text-xs font-semibold tracking-[0.12em] transition',
              tab === t.key
                ? 'text-foreground underline decoration-2 underline-offset-8'
                : 'text-muted-foreground hover:text-foreground',
            )}
            aria-pressed={tab === t.key}
          >
            {t.label}
          </button>
        ))}
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            className="ml-auto text-muted-foreground transition hover:text-foreground"
            aria-label="Hide activity feed"
          >
            <XIcon className="size-4" aria-hidden />
          </button>
        ) : null}
      </div>

      {degraded ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          <p>Activity couldn’t be loaded right now.</p>
          <p className="mt-1">Refresh to try again.</p>
        </div>
      ) : visible.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          <p>No activity yet.</p>
          <p className="mt-1">
            New and updated events across the network show up here.
          </p>
        </div>
      ) : (
        <ol className="flex flex-col gap-5">
          {visible.map((item) => (
            <ActivityFeedItem
              key={`${item.entry.kind}:${item.entry.uri}:${item.entry.actor ?? ''}:${item.entry.rkey ?? ''}`}
              item={item}
              signedIn={signedIn}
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
  signedIn,
  timeZone,
}: {
  item: ActivityItem
  signedIn: boolean
  timeZone: string
}) {
  const phrase = activityPhrase(item.entry.kind, item.event, item.actor)
  return (
    <li className="flex flex-col gap-2">
      <p
        className={cn(
          'text-sm',
          item.entry.kind === 'cancelled' && 'text-destructive',
        )}
      >
        {phrase.headline}
      </p>
      {item.entry.text ? (
        <p className="border-l-2 border-border/60 pl-3 text-sm text-muted-foreground">
          {item.entry.text}
        </p>
      ) : null}
      <ActivityEventRef
        item={item}
        timeZone={timeZone}
        showVenue={!phrase.namesEvent}
      />
      <SocialActions
        did={item.event.did}
        rkey={item.event.rkey}
        signedIn={signedIn}
        initialSaved={item.saved}
        post={item.post}
      />
    </li>
  )
}

// The quoted event card under a headline: date caps line, bold title, venue
// line — a compact version of the event card anatomy. The venue line drops
// out when the headline already names it.
function ActivityEventRef({
  item,
  timeZone,
  showVenue,
}: {
  item: ActivityItem
  timeZone: string
  showVenue: boolean
}) {
  const { event } = item
  const venue = locationLabel(event.locations)
  return (
    <Link
      to="/events/$did/$rkey"
      params={{ did: event.did, rkey: event.rkey }}
      className={cn(
        'flex flex-col gap-1 rounded-lg border border-border/60 bg-card p-3 transition hover:border-foreground/25',
        item.entry.kind === 'cancelled' && 'opacity-70',
      )}
    >
      <EventWhen
        startsAt={event.startsAt}
        endsAt={event.endsAt}
        timeZone={timeZone}
        className="text-[11px]"
      />
      <span
        className={cn(
          'font-display font-bold leading-snug',
          item.entry.kind === 'cancelled' && 'line-through',
        )}
      >
        {event.name}
      </span>
      {showVenue && venue ? (
        <span className="text-sm text-muted-foreground">{venue}</span>
      ) : null}
    </Link>
  )
}
