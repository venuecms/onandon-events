import { useMemo, useState } from 'react'
import {
  Link,
  createFileRoute,
  notFound,
  rootRouteId,
  useLoaderData,
} from '@tanstack/react-router'
import { useQuery, useSuspenseQuery } from '@tanstack/react-query'
import { ArrowLeft, ExternalLink } from 'lucide-react'
import { ActivityAside } from '#/components/activity-aside'
import { ACCOUNT_ACTIVITY_EMPTY_HINT } from '#/components/activity-feed'
import { DiscoveryRail } from '#/components/discovery-rail'
import { EventCard } from '#/components/event-card'
import { EventWhen, TagChipLink } from '#/components/event-chrome'
import { Markdown } from '#/components/markdown'
import { EventDetailSkeleton } from '#/components/skeletons'
import {
  EXTERNAL_LINK_CLASS,
  eventCoverCandidates,
  eventStatusNote,
  fromTodayOn,
  venueAccentClass,
} from '#/lib/display'
import {
  COLUMN_TITLE,
  EVENT_DETAIL_COLUMN,
  LANDING_COLUMNS,
  LANDING_FEED_GRID,
} from '#/lib/layout'
import { useViewerTimeZone } from '#/lib/use-viewer-timezone'
import { cn } from '#/lib/utils'
import { RsvpButtons } from '#/components/rsvp-buttons'
import { CurationButtons } from '#/components/curation-buttons'
import { MapLink } from '#/components/map-link'
import { EventLocationMaps } from '#/components/event-location-map'
import { isDid, safeHref } from '#/lib/url'
import { eventVenueLine } from '#/lib/venues/profile'
import { addressLines } from '#/lib/map/links'
import { locatorTargets } from '#/lib/map/locator'
import { venueActivityQuery } from '#/lib/activity/queries'
import {
  useActivityColumn,
  useActivityColumnClosed,
} from '#/lib/activity/use-activity-column'
import { moreEventsFrom } from '#/lib/events/page'
import { EventNotFoundError, eventDetailQuery } from '#/lib/events/queries'
import { venueEventsStripQuery } from '#/lib/venues/queries'
import type { CardEvent } from '#/lib/events/types'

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
  // The account reads as a credit under the venue's name and as the heading
  // when it is the only name there is. Guarded on the account itself, not
  // just on the venue above it, so this can never render the string "via
  // null" if the condition the Link is gated on ever moves.
  const accountLine =
    venue.account && venue.name ? `via ${venue.account}` : venue.account
  const statusNote = eventStatusNote(event.status)
  // Same candidate chain as EventCard; step down on load errors so a dead
  // blob falls back to an artist image instead of a broken hero.
  const covers = eventCoverCandidates(event, 'feed_fullsize')
  const [coverIndex, setCoverIndex] = useState(0)
  const cover = covers.at(coverIndex)
  // Once, for both the address lines in the header and the locator maps at
  // the foot of the page (VEN-1012). Deriving them twice would be two
  // traversals of the same fold, and — worse — two chances for the header's
  // lines and the maps below to disagree about which place is which.
  const lines = addressLines(event.locations)
  const locators = locatorTargets(lines)

  return (
    // The landing page's frame rather than a centered article (VEN-1037, per
    // App View v0's event page): the event in the first track, the Activity
    // Feed — scoped to the publishing account — beside it, and the same
    // discovery rail as For You. Below lg this stacks to the mobile flow:
    // event first, the side columns hidden (activity lives in the bottom
    // nav's own tab there, as on the landing page).
    <div className="flex w-full flex-col gap-8 py-4">
      <div className={LANDING_COLUMNS}>
        <article className={EVENT_DETAIL_COLUMN}>
          {/* Inside the article, not above the grid: below lg the article is
              a centered, capped column and a full-width link row would sit
              ~90px left of every other line on the page. */}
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
            <EventWhen
              startsAt={event.startsAt}
              endsAt={event.endsAt}
              timeZone={timeZone}
              className="text-xs"
            />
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
            <div className="flex flex-col gap-1">
              {/* The venue that put the event on, when the publishing account is
              not that venue: a VenueCMS site with no atproto account of its
              own publishes through the shared venuecms.com identity, so the
              account line below reads "VenueCMS" and this is the only thing
              naming the venue (VEN-1027). Plain text, not a link — the only
              page we could link is /venues/$did, which is the *account's*
              page, and labelling it with one of the many venues it carries is
              the mismatch VEN-844 was about. Absent when the account already
              names this venue, so a venue with its own account reads exactly
              as it did before. */}
              {venue.name ? (
                <p
                  className={cn(
                    'font-display text-lg font-semibold wrap-anywhere',
                    venueAccentClass(venue.name),
                  )}
                >
                  {venue.name}
                </p>
              ) : null}
              {/* Linked: the label is the publishing repo's resolved identity, so
              it names whatever /venues/$did is titled after — never this
              event's own location, which may be one of many venues an
              aggregator repo publishes (VEN-844). The place this event names
              still shows in the address lines below either way. Demoted to a
              "via" credit when the venue above has the primary line.
              Unlinked: the venue route 404s DIDs that fail the shared isDid
              charset gate (e.g. percent-encoded did:web), so those render the
              event's own venue or location name as plain text — with no link
              there is no destination to disagree with — instead of a dead
              link. */}
              {isDid(event.did) ? (
                venue.account ? (
                  <Link
                    to="/venues/$did"
                    params={{ did: event.did }}
                    // `self-start` sizes this to its content, and venueTitle
                    // falls back through handle to the bare DID — ~500px of
                    // unbreakable string in a 358px column.
                    className={cn(
                      'self-start wrap-anywhere underline-offset-4 transition hover:underline',
                      venue.name
                        ? 'text-sm text-muted-foreground hover:text-foreground'
                        : cn(
                            'font-display text-lg font-semibold',
                            venueAccentClass(venue.account),
                          ),
                    )}
                  >
                    {accountLine}
                  </Link>
                ) : (
                  <Link
                    to="/venues/$did"
                    params={{ did: event.did }}
                    className="self-start text-sm text-muted-foreground underline-offset-4 transition hover:text-foreground hover:underline"
                  >
                    Venue page
                  </Link>
                )
              ) : !venue.name && locationName ? (
                <p
                  className={cn(
                    'font-display text-lg font-semibold wrap-anywhere',
                    venueAccentClass(locationName),
                  )}
                >
                  {locationName}
                </p>
              ) : null}
              {/* Linked, not plain text (VEN-1005): the address is the one thing
              on this page a viewer has to act on away from it, and it used to
              have to be copied out by hand. MapLink decides the destination —
              the device's own map program on a phone, Google Maps on a
              desktop. addressLines decides *which* lines there are and which
              of them are addresses at all: a record's `locations[]` is a
              union with the `$type` dropped, so its geo half folds into the
              address line it belongs to, and an entry that is nothing but a
              name stays the plain text it always was. */}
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
            {/* Keyed so RSVP/curation state can't leak across param-only
            navigations, where the router reuses the component instance. */}
            <RsvpButtons
              key={event.uri}
              did={event.did}
              rkey={event.rkey}
              viewerDid={viewerDid}
            />
            <CurationButtons
              key={`curation-${event.uri}`}
              did={event.did}
              rkey={event.rkey}
              viewerDid={viewerDid}
            />
          </header>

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

          {event.description ? (
            <Markdown
              source={event.description}
              facets={event.descriptionFacets}
            />
          ) : null}

          {artists.length ? (
            <section className="flex flex-col gap-3 border-t border-border/60 pt-6">
              <h2 className="text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground">
                Lineup
              </h2>
              <div className="flex flex-wrap gap-1.5">
                {artists.map((a) => {
                  const href = safeHref(a.url)
                  // Artist names are free-form too, and these chips are flex
                  // items — same reason TagChip wraps.
                  const chip =
                    'rounded-sm bg-secondary px-2 py-1 text-sm font-medium wrap-anywhere text-secondary-foreground'
                  return href ? (
                    <a
                      key={`${a.name}-${a.order}`}
                      href={href}
                      target="_blank"
                      rel="noreferrer"
                      className={cn(chip, 'transition hover:bg-accent/80')}
                    >
                      {a.name}
                    </a>
                  ) : (
                    <span key={`${a.name}-${a.order}`} className={chip}>
                      {a.name}
                    </span>
                  )
                })}
              </div>
            </section>
          ) : null}

          {event.tags.length ? (
            // Below the artists, per the issue (VEN-1037): the lineup answers
            // "who", the tags answer "what kind", and the frames stack them.
            <section className="flex flex-col gap-3 border-t border-border/60 pt-6">
              <div className="flex flex-wrap gap-1">
                {event.tags.map((t) => (
                  <TagChipLink key={t} tag={t} />
                ))}
              </div>
            </section>
          ) : null}

          {locators.length ? (
            // Where, as a map (VEN-1012). Below the lineup rather than beside the
            // address in the header: the header already answers "where is this"
            // in words, and it also holds the date, the title and the RSVP
            // controls — a map wedged in there pushes all three off a phone's
            // first screen for a picture of a street. Here it is what a reader
            // who has decided they are interested scrolls to, and it is the
            // section that keeps the hero image as the page's LCP element.
            //
            // Only for the places the record gave a coordinate: ~75% of the
            // address-bearing events in the corpus (139 of 185 on the mirror
            // PDS). The rest keep the address link above, which opens a text
            // search in the viewer's map program — a geocoder for them is
            // tracked separately.
            <section className="flex flex-col gap-3 border-t border-border/60 pt-6">
              <h2 className="text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground">
                Where
              </h2>
              <EventLocationMaps targets={locators} />
            </section>
          ) : null}

          {event.uris.length ? (
            <section className="flex flex-col gap-4 border-t border-border/60 pt-6">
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
            </section>
          ) : null}

          {/* Gated on the same charset check the venue route 404s against: a
          non-DID publisher has no venue page to link and the read's validator
          would refuse it anyway. In-article, so the gate costs no layout.
          The label is the publishing account or nothing — never venue.name
          or the location: the repo the strip lists is the account's, and
          titling an aggregator's whole list after one venue it carries is
          the VEN-844 mismatch the header above refuses. */}
          {isDid(event.did) ? (
            <MoreFromAccount
              did={event.did}
              currentRkey={event.rkey}
              label={venue.account}
              timeZone={timeZone}
            />
          ) : null}
        </article>

        {/* The second grid track is always occupied: the grid places children
            by order, so dropping the aside for a non-DID publisher would
            slide the rail into the 300px activity track at xl — that case
            gets the bare aside instead, and never mounts the fetching
            column. Keyed by the account so a param-only navigation to
            another account's event remounts it — the waited latch inside
            must not carry one page's "was waited on" into announcing the
            next one's cached paint. */}
        {isDid(event.did) ? (
          <VenueActivityColumn
            key={`activity-${event.did}`}
            did={event.did}
            viewerDid={viewerDid}
            timeZone={timeZone}
          />
        ) : (
          // The shared shell with nothing in it, not a hand-rolled spacer:
          // one definition of the aside's hidden-below breakpoint, which
          // column.test.ts pins against ACTIVITY_COLUMN_MEDIA.
          <ActivityAside payload={undefined} timeZone={timeZone} />
        )}

        {/* The same follow suggestions as the front page, same logic (VEN-1037):
        the rail fetches for itself, subtracts the viewer's follows from its
        own payload, and hides below xl. No feed here, so no topics prop —
        the cloud is the index's public tags, as on the signed-out landing. */}
        <DiscoveryRail viewerDid={viewerDid} />
      </div>
    </div>
  )
}

// How many of the account's other events the strip shows: two rows of the
// landing feed grid, which is what the left track lays cards out on. The
// fetch is the account's whole default first page (see venueEventsStripQuery),
// so this cap and the twin-dedupe below are client-side slices of it.
const MORE_EVENTS_LIMIT = 4

// Hoisted so the pending render's fallback is not a new array per render.
const NO_EVENTS: CardEvent[] = []

// "More events from this account" (VEN-1037), at the foot of the left column.
// Read after mount rather than awaited by the loader — the event above it is
// the page, and this strip must not hold its first byte. Its own small entry,
// not the venue page's infinite one (see venueEventsStripQuery). A strip that
// cannot be loaded renders as no strip, like the rail beside it: the page is
// complete without it, and the venue page holds the full list either way.
function MoreFromAccount({
  did,
  currentRkey,
  label,
  timeZone,
}: {
  did: string
  currentRkey: string
  label: string | null
  timeZone: string
}) {
  const { data } = useQuery(venueEventsStripQuery(did))
  // One clock per mount, like the feed pages' cursor clock: a fresh Date per
  // render would make the grouping below unmemoizable and could re-bucket an
  // event mid-visit.
  const [now] = useState(() => new Date())
  // From today on, never past days: the venue feed orders upcoming first but
  // runs on into the past, and for an account whose only other indexed
  // events are years old the strip would otherwise present them styled
  // exactly like live ones. fromTodayOn is the same day-keyed, viewer-zone
  // bucketing every feed section uses. An all-past account renders no strip
  // — the header's account link still reaches the history.
  const strip = data?.events ?? NO_EVENTS
  const events = useMemo(
    () =>
      moreEventsFrom(
        fromTodayOn(strip, now, timeZone),
        { did, rkey: currentRkey },
        MORE_EVENTS_LIMIT,
      ),
    [strip, now, timeZone, did, currentRkey],
  )
  if (events.length === 0) return null
  return (
    <section className="flex flex-col gap-4 border-t border-border/60 pt-6">
      {/* The label falls back through handle to a bare DID — an unbreakable
          token that <main> clips rather than scrolls, like every identity
          line in the header above. */}
      <h2 className={cn(COLUMN_TITLE, 'wrap-anywhere')}>
        {label ? `More events from ${label}` : 'More events from this account'}
      </h2>
      <div className={LANDING_FEED_GRID}>
        {events.map((event) => (
          <EventCard key={event.uri} event={event} timeZone={timeZone} />
        ))}
      </div>
      <Link
        to="/venues/$did"
        params={{ did }}
        className="self-start text-sm font-semibold hover:underline"
      >
        See all events from this account
      </Link>
    </section>
  )
}

// The landing page's activity column, scoped to the publishing account
// (VEN-1037): everything people are doing around this account's events,
// network-wide whoever is looking — the follow-graph scoping stays on For
// You and /activity. Everything shared is shared: the gate/latch/three-state
// machinery and the live-region wording are useActivityColumn, the shell is
// ActivityAside, and the ✕ writes the same persisted preference as the
// landing column's — a viewer who closed activity there has said they don't
// want it, and this page mounting the read anyway would override that on the
// surface that opens most often. `whenUnobservable: true` for the landing
// column's reason: the aside always occupies its grid track, so a viewport
// that can't be observed must not paint a permanently blank gutter — the
// cost of the wrong guess is one hidden read, which closing the column also
// ends.
function VenueActivityColumn({
  did,
  viewerDid,
  timeZone,
}: {
  did: string
  viewerDid: string | null
  timeZone: string
}) {
  const [closed, setClosed] = useActivityColumnClosed()
  const { payload, pending, status } = useActivityColumn({
    query: venueActivityQuery(did, viewerDid),
    closed,
    whenUnobservable: true,
    viewerDid,
  })
  return (
    <ActivityAside
      payload={payload}
      pending={pending}
      status={status}
      timeZone={timeZone}
      closed={closed}
      onClosedChange={setClosed}
      emptyHint={ACCOUNT_ACTIVITY_EMPTY_HINT}
    />
  )
}
