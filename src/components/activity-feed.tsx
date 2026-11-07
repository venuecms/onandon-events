import { Link } from '@tanstack/react-router'
import { EllipsisIcon, XIcon } from 'lucide-react'
import { EventWhen } from '#/components/event-chrome'
import { Avatar, AvatarFallback, AvatarImage } from '#/components/ui/avatar'
import { cardFaces, cardPhrase } from '#/lib/activity/display'
import { activitySubject } from '#/lib/activity/feed'
import { locationLabel } from '#/lib/display'
import { COLUMN_TITLE } from '#/lib/layout'
import { cn } from '#/lib/utils'
import type { ActivityItem } from '#/lib/activity/types'

// Activity Feed (desktop For You side column + mobile Activity tab): what
// people are doing — RSVP going/interested, and posts (invites) quoting an
// event — as cards carrying the event's date, title and account, then a face
// pile and "44 going…". Nothing on a card is interactive but the event link:
// the like/save/share row this had went out in VEN-1046, so the column reads
// as a list of what's happening rather than a second place to act on it.
// One card per event since VEN-1017: everyone going to or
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
      <div className="flex items-center gap-4">
        <h2 className={COLUMN_TITLE}>Activity Feed</h2>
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
  timeZone,
}: {
  item: ActivityItem
  timeZone: string
}) {
  return (
    <li className="relative isolate flex flex-col gap-4 rounded-[2px] bg-foreground/5 p-4">
      {/* 18, matching the App View frame: it prints 1.81x as much ink on a
          panel as on the page around it, and this is the pass that makes up
          the difference over body::before's 22. Still held by the
          veiled-contrast test as much as by the look — this layer veils the
          panel without veiling the text on it, so every unit of it spends AA
          margin. See the longer note on the matching layer in
          event-card.tsx. */}
      <div
        aria-hidden
        className="riso-grain absolute inset-0 -z-10 rounded-[2px] opacity-18"
      />
      <ActivityEventRef item={item} timeZone={timeZone} />
      <div className="flex items-center gap-3">
        <FacePile lines={item.lines} />
        {/* Carries a display name or handle on a one-person card, so it is
            user text too. */}
        <p className="min-w-0 flex-1 font-display text-base leading-[normal] font-bold wrap-anywhere">
          {cardPhrase(item.lines)}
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
// circle is hidden from readers. A face is labelled rather than decorative,
// since a card with several people no longer prints their names.
function FacePile({ lines }: { lines: ActivityItem['lines'] }) {
  const { faces, more } = cardFaces(lines)
  return (
    <div className="isolate flex shrink-0 items-center *:not-first:-ml-2">
      {faces.map((face, i) => (
        // A layer per face, descending, so every face overlaps the one to its
        // right and the pile reads as one stack — where a single class for
        // "not the first" let the third paint over the second, flipping the
        // overlap mid-pile once MAX_NAMES went past two. Inline because the
        // depth is the pile's length, which is data: Tailwind only emits the
        // `z-*` classes it can read in this file, so a computed one is a
        // class that doesn't exist. `isolate` above keeps all of it off the
        // card's own layers.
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
        // cut from the card the way the others are rather than on one that
        // bleeds into it — the ring is what makes five overlapping discs read
        // as a stack, and the one disc missing it read as a hole. Its fill is
        // a flat tint of the card's own ink, where a gradient to transparent
        // put the ring around nothing on its right-hand side.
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
// three lines of the App View frame (282:5028), at its own numbers.
//
// Those numbers are read off the variables bound to the frame, not off the
// render (VEN-1053). The frame is a 328px card — this column at 1:1, near
// enough the 340px lg track — not the 1.65x blow-up VEN-1046 took it for, so
// its `text-md` means 16px here and not 24. Its block measures 68px: a 12px
// date line with 2px under it, then 8px gaps to a 19px title and a 19px
// account. 19 at 16px and 12 at 10px are both the font's own `normal`
// leading, which is why it is set explicitly — `text-base` would otherwise
// bring Tailwind's 1.5 and run the block 8px long.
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
      // Deliberately NOT preload="viewport", unlike EventCard (VEN-1047):
      // the activity payload runs to ACTIVITY_LIMIT (80) short rows, a
      // dozen-plus of which intersect the viewport at once, and each preload
      // is the detail loader's two server-fn round trips — a landing page
      // would fire them all while its own feed read is still streaming. The
      // rows stay on the router's intent preload, which lands well before
      // the click on a one-line target.
      className="group flex flex-col gap-2 font-display text-base leading-[normal] font-bold"
    >
      {/* `text-meta` is the frame's 10px step, which Tailwind's `text-xs`
          (12px) would quietly set a fifth over. The 2px is the frame's own
          padding under this row, on top of the block's 8px gap. */}
      <EventWhen
        startsAt={event.startsAt}
        endsAt={event.endsAt}
        timeZone={timeZone}
        className="pb-[2px] text-meta text-foreground/80"
      />
      {/* Unlike the event cards, these two are not line-clamped — nothing
          else bounds them, so they wrap. */}
      <span className="wrap-anywhere group-hover:underline">{event.name}</span>
      {venue ? (
        <span className="wrap-anywhere text-muted-foreground">{venue}</span>
      ) : null}
    </Link>
  )
}
