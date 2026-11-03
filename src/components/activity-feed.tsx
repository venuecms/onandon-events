import { Link } from '@tanstack/react-router'
import { XIcon } from 'lucide-react'
import { EventWhen } from '#/components/event-chrome'
import { SocialActions } from '#/components/social-actions'
import { activityPhrase } from '#/lib/activity/display'
import { activitySubject } from '#/lib/activity/feed'
import { locationLabel } from '#/lib/display'
import type { ActivityItem } from '#/lib/activity/types'

// Activity Feed (desktop For You side column + mobile Activity tab): what
// people are doing — RSVP going/interested, and posts (invites) quoting an
// event — as "<who> is going:" cards over a quoted event card with a social
// action row. One card per event since VEN-1017: everyone going to or
// interested in it is named on that one card, where a card each repeated the
// same event down the column. Event-record news (added/updated/cancelled)
// never reaches this component since VEN-869; the loaders scope items to the
// viewer's followed venues and Bluesky follows.
export function ActivityFeed({
  items,
  signedIn,
  timeZone,
  degraded = false,
  // Nothing to show yet and a read in flight — the For You column fetches its
  // own payload when signed out (VEN-978), so unlike /activity it can render
  // before one exists. Lives here rather than in the column so the header and
  // its ✕ are the same markup in every state, and the reveal doesn't reflow.
  pending = false,
  onClose,
}: {
  items: ActivityItem[]
  signedIn: boolean
  timeZone: string
  degraded?: boolean
  pending?: boolean
  onClose?: () => void
}) {
  return (
    <section aria-label="Activity feed" className="flex flex-col gap-4">
      <div className="flex items-center gap-4 border-b border-border/60 pb-2">
        <h2 className="text-xs font-semibold tracking-[0.12em]">ACTIVITY</h2>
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
      ) : pending ? (
        <PendingBody />
      ) : items.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          <p>No activity yet.</p>
          <p className="mt-1">
            {signedIn
              ? 'When people you follow — or anyone at your followed venues’ events — are going or interested, it shows up here.'
              : 'When people are going to or interested in events, it shows up here.'}
          </p>
        </div>
      ) : (
        <ol className="flex flex-col gap-5">
          {items.map((item) => (
            // The subject is the card's identity in the join that built it
            // (one per event for RSVPs, one per post otherwise), so it is
            // unique here by construction.
            <ActivityFeedItem
              key={activitySubject(item.entry)}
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

// Ahead of the empty state, which would otherwise claim there is no activity
// while the read that would say so is still running. Not aria-hidden: the
// announcing is the caller's stable live region's job, but a reader who missed
// that transient announcement still has to find out why the column holds only
// a heading, and inserted content outside a live region isn't announced — so
// this costs no second reading.
function PendingBody() {
  return <p className="px-1 text-sm text-muted-foreground">Loading activity…</p>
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
  return (
    <li className="flex flex-col gap-2">
      {/* One line per kind on the card: everyone going, then everyone
          interested (VEN-1017). Each carries display names or handles, so
          it is user text too. */}
      {item.lines.map((line, i) => (
        <p key={line.kind} className="text-sm wrap-anywhere">
          {activityPhrase(line, i === item.lines.length - 1)}
        </p>
      ))}
      {/* Someone's own words, so a pasted URL is one unbreakable token — and
          this column is 340px on a desktop, narrower than the phone viewport
          that caught the same thing in VEN-990. */}
      {item.entry.text ? (
        <p className="border-l-2 border-border/60 pl-3 text-sm wrap-anywhere text-muted-foreground">
          {item.entry.text}
        </p>
      ) : null}
      <ActivityEventRef item={item} timeZone={timeZone} />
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
// line — a compact version of the event card anatomy.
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
      className="flex flex-col gap-1 rounded-lg border border-border/60 bg-card p-3 transition hover:border-foreground/25"
    >
      <EventWhen
        startsAt={event.startsAt}
        endsAt={event.endsAt}
        timeZone={timeZone}
        className="text-[11px]"
      />
      {/* Unlike the event cards, these two are not line-clamped — nothing
          else bounds them, so they wrap. */}
      <span className="font-display font-bold leading-snug wrap-anywhere">
        {event.name}
      </span>
      {venue ? (
        <span className="text-sm wrap-anywhere text-muted-foreground">
          {venue}
        </span>
      ) : null}
    </Link>
  )
}
