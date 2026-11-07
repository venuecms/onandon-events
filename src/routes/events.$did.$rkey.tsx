import { useMemo, useRef, useState } from 'react'
import {
  Link,
  createFileRoute,
  notFound,
  rootRouteId,
  useLoaderData,
} from '@tanstack/react-router'
import {
  useInfiniteQuery,
  useQuery,
  useSuspenseQuery,
} from '@tanstack/react-query'
import { ArrowLeft, ExternalLink } from 'lucide-react'
import { ActivityFeed } from '#/components/activity-feed'
import { DiscoveryRail } from '#/components/discovery-rail'
import { EventCard } from '#/components/event-card'
import { TagChipLink } from '#/components/event-chrome'
import { Markdown } from '#/components/markdown'
import { EventDetailSkeleton } from '#/components/skeletons'
import {
  EXTERNAL_LINK_CLASS,
  eventCoverCandidates,
  eventStatusNote,
  formatClock,
  formatDateTitle,
  formatTimeRange,
  groupByWhen,
  venueAccentClass,
} from '#/lib/display'
import { COLUMN_TITLE, LANDING_COLUMNS, LANDING_FEED_GRID } from '#/lib/layout'
import { useViewerTimeZone } from '#/lib/use-viewer-timezone'
import { useMediaQuery } from '#/lib/use-media-query'
import { cn } from '#/lib/utils'
import { RsvpButtons } from '#/components/rsvp-buttons'
import { CurationButtons } from '#/components/curation-buttons'
import { MapLink } from '#/components/map-link'
import { EventLocationMaps } from '#/components/event-location-map'
import { isDid, safeHref } from '#/lib/url'
import { eventVenueLine } from '#/lib/venues/profile'
import { addressLines } from '#/lib/map/links'
import { locatorTargets } from '#/lib/map/locator'
import { accountActivity } from '#/lib/activity/feed'
import { activityQuery } from '#/lib/activity/queries'
import { ACTIVITY_COLUMN_MEDIA } from '#/lib/activity/column'
import { dedupeByUri } from '#/lib/events/page'
import { EventNotFoundError, eventDetailQuery } from '#/lib/events/queries'
import { venueEventsInfiniteQuery } from '#/lib/venues/queries'

export const Route = createFileRoute('/events/$did/$rkey')({
  loader: async ({ params, context }) => {
    const ref = { did: params.did, rkey: params.rkey }
    // Only the public half, and only through the shared query cache, so the
    // router's preload-on-intent and the navigation that follows it are one
    // fetch (see eventDetailQuery). The viewer's own RSVP/curation state is
    // deliberately not awaited here: it reads the viewer's PDS — a third
    // party with nothing to do with this page's content — which used to put
    // a round trip in front of every click on an event card. The controls
    // fetch it themselves after mount (VEN-861).
    //
    // The venue link's label has to describe the DID it points at: since
    // network discovery the publishing repo may be an aggregator carrying many
    // venues' events, where this event's own location names one venue but
    // /venues/$did is the aggregator's page (VEN-844).
    //
    // Primed, not returned: the component reads this out of the query cache,
    // and returning it here would serialize the event into the SSR payload a
    // second time alongside the dehydrated query (same reason the index
    // route's loader returns nothing). A missing event rejects with
    // EventNotFoundError rather than resolving to null, so the 404 is never
    // cached as a successful answer.
    // Still awaited, where the feed routes stopped (VEN-996). This one can
    // answer notFound(), which is a decision about *which* page this is:
    // streaming it would mean committing to the event page, flushing a 200
    // and a frame, and then replacing the lot with a 404. The read it waits
    // for is a point lookup plus one appview round trip, not a feed sweep.
    try {
      await context.queryClient.ensureQueryData(eventDetailQuery(ref))
    } catch (err: unknown) {
      if (err instanceof EventNotFoundError) throw notFound()
      throw err
    }
  },
  component: EventDetail,
  // So the click on a card is acknowledged at once instead of leaving the
  // feed on screen for the length of that lookup.
  pendingComponent: EventDetailSkeleton,
})

// Hoisted for the same reason the landing page hoists its copy: the rail's
// suggestion memo depends on this prop, and an inline `[]` would be a new
// array on every render. The event page has no feed payload to take a follow
// list from; the rail's own payload still carries the account's follows.
const EMPTY_DIDS: readonly string[] = []

function EventDetail() {
  const { did, rkey } = Route.useParams()
  // Who is looking, from the session the root loader already resolved for
  // the header — so the viewer-state query is keyed per viewer and a signed
  // out visitor never pays for it at all.
  const viewerDid = useLoaderData({ from: rootRouteId })?.did ?? null
  // The loader already awaited this query, so it is a cache read, not a fetch.
  const { event, venueLabel } = useSuspenseQuery(
    eventDetailQuery({ did, rkey }),
  ).data
  const timeZone = useViewerTimeZone()
  // Already ordered by toArtists() at ingestion time.
  const artists = event.artists ?? []
  const locationName = event.locations.find((l) => l.name)?.name
  // Which venue put this on, and which account published it — one line each
  // only when they are really two things (VEN-1027).
  const venue = eventVenueLine(event.venueName, venueLabel)
  // The account that published the record, credited as "Event listed by …"
  // per the Event Page frame (VEN-1037). The phrasing already says
  // "publisher, not necessarily this venue", so the old "via" demotion
  // (VEN-1027) collapses into one treatment for both cases.
  const accountLine = venue.account
  const statusNote = eventStatusNote(event.status)
  // Same candidate chain as EventCard; step down on load errors so a dead
  // blob falls back to an artist image instead of a broken hero.
  const covers = eventCoverCandidates(event, 'feed_fullsize')
  const [coverIndex, setCoverIndex] = useState(0)
  const cover = covers.at(coverIndex)
  // Once, for both the address lines in the facts row and the locator maps
  // under it (VEN-1012). Deriving them twice would be two traversals of the
  // same fold, and — worse — two chances for the lines and the maps to
  // disagree about which place is which.
  const lines = addressLines(event.locations)
  const locators = locatorTargets(lines)
  // The heading's when-and-where line, per the frame: "Saturday 4 July 2026
  // 20:00–23:00 Fylkingen Black Box". Mixed case where the cards keep the
  // uppercase editorial line.
  const dateTitle = formatDateTitle(event.startsAt, timeZone)
  const timeRange = formatTimeRange(event.startsAt, event.endsAt, timeZone)
  const startClock = formatClock(event.startsAt, timeZone)
  const endClock = formatClock(event.endsAt, timeZone)
  // What the bottom-left column calls the account. Free-form whichever arm
  // answers, so everything that prints it wraps.
  const accountTitle = venue.account ?? venue.name ?? locationName

  return (
    <article className="flex w-full flex-col gap-10 py-4">
      <div>
        <Link
          to="/events"
          className="inline-flex items-center gap-2 text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground transition hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" aria-hidden />
          All events
        </Link>
      </div>

      <header className="flex flex-col gap-3">
        {/* At 4xl/5xl a single long token overruns a phone fast, and <main>
            now clips rather than scrolls — without this the title would be
            cut off instead of merely ugly. */}
        <h1 className="font-display text-4xl font-bold leading-tight tracking-tight wrap-anywhere sm:text-5xl">
          {event.name}
        </h1>
        {/* eventStatusNote returns the part after the `#`, which for a status
            written without one is the whole string — and the record's status
            is stored verbatim, with no allowlist and no cap. */}
        {statusNote ? (
          <p className="text-sm font-semibold uppercase tracking-[0.08em] wrap-anywhere text-destructive">
            {statusNote}
          </p>
        ) : null}
        {/* When and where, on one bold line under the title per the frame.
            The venue that put the event on when the publishing account is
            not that venue (VEN-1027), else the location's own name — the
            account itself is credited on the "Event listed by" link below,
            so it never repeats here. */}
        {dateTitle || venue.name || locationName ? (
          <p className="flex flex-wrap items-baseline gap-x-4 gap-y-1 font-display text-lg font-bold wrap-anywhere">
            {dateTitle}
            {timeRange ? <span>{timeRange}</span> : null}
            {venue.name ? (
              <span>{venue.name}</span>
            ) : locationName ? (
              <span>{locationName}</span>
            ) : null}
          </p>
        ) : null}
        {/* The frame's control row: RSVP, who listed the event, follow/save.
            Keyed so RSVP/curation state can't leak across param-only
            navigations, where the router reuses the component instance. */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-1">
          <RsvpButtons
            key={event.uri}
            did={event.did}
            rkey={event.rkey}
            viewerDid={viewerDid}
          />
          {/* Linked: the label is the publishing repo's resolved identity, so
              it names whatever /venues/$did is titled after — never this
              event's own location, which may be one of many venues an
              aggregator repo publishes (VEN-844). Unlinked DIDs that fail the
              shared isDid charset gate get nothing: the venue route 404s
              them, and with no link there is no destination to disagree
              with. */}
          {isDid(event.did) ? (
            accountLine ? (
              <Link
                to="/venues/$did"
                params={{ did: event.did }}
                className="text-sm text-muted-foreground wrap-anywhere underline-offset-4 transition hover:text-foreground hover:underline"
              >
                Event listed by {accountLine}
              </Link>
            ) : (
              <Link
                to="/venues/$did"
                params={{ did: event.did }}
                className="text-sm text-muted-foreground underline-offset-4 transition hover:text-foreground hover:underline"
              >
                Venue page
              </Link>
            )
          ) : null}
          <CurationButtons
            key={`curation-${event.uri}`}
            did={event.did}
            rkey={event.rkey}
            viewerDid={viewerDid}
          />
        </div>
      </header>

      {/* The frame's two-column body: description and lineup in a narrow
          left column, the cover with the facts under it taking the width.
          The cover block comes first in the DOM so a phone reads title →
          cover → facts → description, which is the single-column flow the
          mobile design wants; `order` swaps them only once the grid has two
          tracks. */}
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,5fr)] lg:gap-10">
        <div className="flex flex-col gap-6 lg:order-2">
          {cover ? (
            // The photograph, in colour, unprinted. The first pass carried the
            // cards' riso register up here — monochrome and grained — on the
            // reasoning that the largest cover in the app should match the grid
            // it was opened from. That is backwards: the grid's grey *is* a
            // treatment, applied because ink sits on top of a card, and this
            // cover has nothing printed over it. The card now reveals its photo
            // in colour on hover (see COVER_PHOTO), so the page it opens is
            // where that photo was going anyway.
            //
            // Square corners still, which is the theme rather than the
            // treatment, and no wrapper: the grain layer was the only reason
            // this needed one.
            <img
              src={cover.url}
              alt={cover.alt}
              width={cover.width}
              height={cover.height}
              // The hero is the page's LCP element — load it eagerly.
              fetchPriority="high"
              decoding="async"
              onError={() => setCoverIndex((i) => i + 1)}
              className="w-full rounded-none object-cover"
            />
          ) : null}
          {/* The facts row under the cover: where, then when, as the frame's
              annotated columns. Accessibility info has no record field yet,
              so its column is left off. */}
          {locationName || lines.length || startClock ? (
            <div className="grid gap-6 sm:grid-cols-2">
              {locationName || lines.length ? (
                <div className="flex flex-col gap-1">
                  {locationName ? (
                    <p className="text-sm font-bold lowercase wrap-anywhere">
                      {locationName}
                    </p>
                  ) : null}
                  {/* Linked, not plain text (VEN-1005): the address is the
                      one thing on this page a viewer has to act on away from
                      it. MapLink decides the destination — the device's own
                      map program on a phone, Google Maps on a desktop.
                      addressLines decides *which* lines there are and which
                      of them are addresses at all: a record's `locations[]`
                      is a union with the `$type` dropped, so its geo half
                      folds into the address line it belongs to, and an entry
                      that is nothing but a name stays the plain text it
                      always was. */}
                  {lines.map((line) =>
                    line.map ? (
                      <MapLink key={line.label} target={line.map} />
                    ) : (
                      <p
                        key={line.label}
                        className="text-sm wrap-anywhere text-muted-foreground"
                      >
                        {line.label}
                      </p>
                    ),
                  )}
                </div>
              ) : null}
              {startClock ? (
                <div className="flex flex-col gap-1">
                  <p className="text-sm text-muted-foreground">
                    start time:{' '}
                    <span className="font-bold text-foreground">
                      {startClock}
                    </span>
                  </p>
                  {endClock ? (
                    <p className="text-sm text-muted-foreground">
                      end time:{' '}
                      <span className="font-bold text-foreground">
                        {endClock}
                      </span>
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
          {/* Where, as a map (VEN-1012), directly under the address it
              draws. Only for the places the record gave a coordinate; the
              rest keep the address link above, which opens a text search in
              the viewer's map program. */}
          {locators.length ? <EventLocationMaps targets={locators} /> : null}
        </div>

        <div className="flex flex-col gap-6 lg:order-1">
          {event.description ? (
            <Markdown
              source={event.description}
              facets={event.descriptionFacets}
            />
          ) : null}
          {/* The lineup as accent links, not chips, per the frame — and the
              tags right below the artists (VEN-1037). Artist names are
              free-form and these are flex items, so they wrap. */}
          {artists.length ? (
            <section
              aria-label="Lineup"
              className="flex flex-wrap gap-x-4 gap-y-1.5"
            >
              {artists.map((a) => {
                const href = safeHref(a.url)
                const chip = cn(
                  'inline-flex items-baseline gap-1 text-sm font-semibold lowercase wrap-anywhere',
                  venueAccentClass(a.name),
                )
                return href ? (
                  <a
                    key={`${a.name}-${a.order}`}
                    href={href}
                    target="_blank"
                    rel="noreferrer"
                    className={cn(
                      chip,
                      'underline-offset-4 transition hover:underline',
                    )}
                  >
                    <span aria-hidden>↘</span>
                    {a.name}
                  </a>
                ) : (
                  <span key={`${a.name}-${a.order}`} className={chip}>
                    <span aria-hidden>↘</span>
                    {a.name}
                  </span>
                )
              })}
            </section>
          ) : null}
          {event.tags.length ? (
            <div className="flex flex-wrap gap-1">
              {event.tags.map((t) => (
                <TagChipLink key={t} tag={t} />
              ))}
            </div>
          ) : null}
          {event.uris.length ? (
            <div className="flex flex-col gap-1.5">
              {event.uris.map((u) => {
                const href = safeHref(u.uri)
                return href ? (
                  <a
                    key={u.uri}
                    href={href}
                    target="_blank"
                    rel="noreferrer"
                    className={EXTERNAL_LINK_CLASS}
                  >
                    <ExternalLink className="size-4 shrink-0" aria-hidden />
                    {u.name ?? u.uri}
                  </a>
                ) : (
                  <span
                    key={u.uri}
                    className="inline-flex items-center gap-2 wrap-anywhere text-sm text-muted-foreground"
                  >
                    {u.name ?? u.uri}
                  </span>
                )
              })}
            </div>
          ) : null}
        </div>
      </div>

      {/* The landing page's three columns, scoped to this event's account
          (VEN-1037): more of its events bottom-left, the activity feed
          narrowed to it, and the same follow suggestions as the front page —
          same grid, so the three titles sit on one line at every width the
          landing page draws them. Each column fetches for itself after
          mount, like the columns it mirrors, so none of this holds up the
          event above. */}
      <div className={cn(LANDING_COLUMNS, 'border-t border-border/60 pt-8')}>
        {isDid(event.did) ? (
          <MoreEventsFromAccount
            did={event.did}
            title={accountTitle}
            excludeUri={event.uri}
            timeZone={timeZone}
          />
        ) : (
          <div aria-hidden />
        )}
        <AccountActivityColumn
          accountDid={event.did}
          viewerDid={viewerDid}
          timeZone={timeZone}
        />
        <DiscoveryRail viewerDid={viewerDid} followedDids={EMPTY_DIDS} />
      </div>
    </article>
  )
}

// The frames draw two cards; four keeps the column the same height as the
// activity feed beside it without turning this into the venue page.
const MORE_EVENTS_LIMIT = 4

// The account's other events, bottom-left per the frame. The same read the
// venue page makes, through the same cache entry, so opening "All events"
// after this paints from it.
function MoreEventsFromAccount({
  did,
  title,
  excludeUri,
  timeZone,
}: {
  did: string
  title: string | undefined
  excludeUri: string
  timeZone: string
}) {
  const { data } = useInfiniteQuery(venueEventsInfiniteQuery(did))
  const events = useMemo(() => {
    const all = dedupeByUri((data?.pages ?? []).flatMap((p) => p.events))
    // Upcoming only: this column is an invitation, not the archive — the
    // venue page behind the link keeps the archive. The event on the page
    // above is excluded even when it is upcoming itself.
    const groups = groupByWhen(
      all.filter((e) => e.uri !== excludeUri),
      new Date(),
      timeZone,
    )
    return [...groups.today, ...groups.thisWeek, ...groups.later].slice(
      0,
      MORE_EVENTS_LIMIT,
    )
  }, [data, excludeUri, timeZone])
  return (
    <section className="flex flex-col gap-4">
      <h2 className={cn(COLUMN_TITLE, 'wrap-anywhere')}>
        More events from {title ?? 'this account'}
      </h2>
      {/* Nothing under the title while the read is in flight — the note is
          an answer, and painting it before one exists would flash "no other
          events" at every account that has plenty. */}
      {data ? (
        events.length ? (
          <div className={LANDING_FEED_GRID}>
            {events.map((e) => (
              <EventCard key={e.uri} event={e} timeZone={timeZone} />
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            No other upcoming events from this account.
          </p>
        )
      ) : null}
      <Link
        to="/venues/$did"
        params={{ did }}
        className="self-start text-sm font-semibold wrap-anywhere hover:underline"
      >
        All events from {title ?? 'this account'}
      </Link>
    </section>
  )
}

// The activity feed, narrowed to this event's account (VEN-1037): the same
// payload the landing page's column reads, filtered to cards whose event the
// account published, so "what is happening around this venue" and the
// landing feed can never disagree about what an item looks like.
function AccountActivityColumn({
  accountDid,
  viewerDid,
  timeZone,
}: {
  accountDid: string
  viewerDid: string | null
  timeZone: string
}) {
  // Painted only at lg and up, like the landing page's column, and the fetch
  // is gated the same way so a phone never pays the heaviest read in the app
  // for a column CSS hides (see activity/column.ts). `true` when the
  // breakpoint can't be observed, accepting one read for a column the viewer
  // may not see rather than a column that sits empty forever.
  const onScreen = useMediaQuery(ACTIVITY_COLUMN_MEDIA, true)
  // Latched, like the landing page's useOnceOnScreen: `enabled` going
  // false→true refetches a stale entry, and the answers activityQuery
  // refuses to keep are stale on arrival — so without this, dragging a
  // window across the breakpoint re-pays the read on every crossing.
  const everOnScreen = useRef(false)
  if (onScreen === true) everOnScreen.current = true
  const enabled = onScreen !== null && (onScreen || everOnScreen.current)
  const { data, isError, fetchStatus } = useQuery({
    ...activityQuery(viewerDid),
    enabled,
  })
  const items = useMemo(
    () => (data ? accountActivity(data.items, accountDid) : []),
    [data, accountDid],
  )
  // Nothing to show and nothing on its way to change that — see the landing
  // page's PublicActivityColumn for why this reads fetchStatus rather than
  // isFetching. The round trip itself failing degrades in place; the
  // payload's own failures arrive as `degraded` already.
  const settledEmpty = enabled && data === undefined && fetchStatus === 'idle'
  const pending = enabled && data === undefined && !settledEmpty
  const degraded = (data?.degraded ?? false) || (settledEmpty && isError)
  return (
    <aside className="hidden lg:block">
      <ActivityFeed
        items={items}
        signedIn={data?.signedIn ?? viewerDid !== null}
        timeZone={timeZone}
        degraded={degraded}
        pending={pending}
      />
    </aside>
  )
}
