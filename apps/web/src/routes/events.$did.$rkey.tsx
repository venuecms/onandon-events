import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { LoadedCoverSize } from '#/lib/display'
import {
  Link,
  createFileRoute,
  notFound,
  rootRouteId,
  useLoaderData,
} from '@tanstack/react-router'
import { useQuery, useSuspenseQuery } from '@tanstack/react-query'
import { ArrowLeft, ExternalLink } from 'lucide-react'
import { ActivityAside } from '#/components/activity-column'
import { DiscoveryRail } from '#/components/discovery-rail'
import { EventAgenda } from '#/components/event-agenda'
import { EventCard } from '#/components/event-card'
import { AnnotationArrow, TagChipLink } from '#/components/event-chrome'
import { EventDescription } from '#/components/event-description'
import { EventDetailSkeleton } from '#/components/skeletons'
import {
  EXTERNAL_LINK_CLASS,
  agendaDays,
  EXTERNAL_LINK_ICON_CLASS,
  coverSizeOnLoad,
  coverWithLoadedSize,
  descriptionClip,
  eventCoverCandidates,
  eventStatusNote,
  formatClock,
  formatDateTitle,
  formatEndTime,
  formatTimeRange,
  upcomingEvents,
} from '#/lib/display'
import { useFeedView } from '#/lib/curation/feed-view'
import { useLocale, useTranslate } from '#/lib/i18n/context'
import {
  COLUMN_TITLE,
  EVENT_DETAIL_COLUMNS,
  LANDING_COLUMNS,
  LANDING_FEED_GRID,
  eventDetailCells,
} from '#/lib/layout'
import { useViewerTimeZone } from '#/lib/use-viewer-timezone'
import { cn } from '#/lib/utils'
import { RsvpMenu } from '#/components/rsvp-menu'
import { CurationButtons } from '#/components/curation-buttons'
import { MapLink, MapPlaceLink } from '#/components/map-link'
import { PublisherCredit } from '#/components/publisher-credit'
import { isDid, safeHref } from '#/lib/url'
import { eventVenueLine } from '#/lib/venues/profile'
import { addressLines, headingPlace } from '#/lib/map/links'
import { accountActivityQuery } from '#/lib/activity/queries'
import { useActivityColumn } from '#/lib/activity/use-activity-column'
import { EventNotFoundError, eventDetailQuery } from '#/lib/events/queries'
import { eventShareCard, shareCardTags } from '#/lib/share-card'
import { venueEventsPreviewQuery } from '#/lib/venues/queries'

export const Route = createFileRoute('/events/$did/$rkey')({
  loader: async ({ params, context }) => {
    const ref = { did: params.did, rkey: params.rkey }
    // Only the public half, and only through the shared query cache, so the
    // router's preload-on-intent and the navigation that follows it are one
    // fetch. Primed, not returned, but still awaited where the feed routes
    // stopped: this one can answer notFound(), and a missing event rejects
    // rather than resolving to null, so a 404 is never cached as a successful
    // answer.
    try {
      await context.queryClient.ensureQueryData(eventDetailQuery(ref))
    } catch (err: unknown) {
      if (err instanceof EventNotFoundError) throw notFound()
      throw err
    }
  },
  // Off the cache the loader above just filled: `head` is resolved after it,
  // and hydration rehydrates the dehydrated queries before it projects the
  // head. A miss is still reachable — this runs for a match that answered
  // notFound() — and means no tags, which leaves the site's card standing.
  head: ({ params, match }) => {
    const detail = match.context.queryClient.getQueryData(
      eventDetailQuery({ did: params.did, rkey: params.rkey }).queryKey,
    )
    return { meta: detail ? shareCardTags(eventShareCard(detail.event)) : [] }
  },
  component: EventDetail,
  pendingComponent: EventDetailSkeleton,
})

function EventDetail() {
  const t = useTranslate()
  const locale = useLocale()
  const { did, rkey } = Route.useParams()
  // From the session the root loader already resolved, so the viewer-state
  // query is keyed per viewer and a signed-out visitor never pays for it at
  // all.
  const viewerDid = useLoaderData({ from: rootRouteId })?.did ?? null
  // The loader already awaited this query, so it is a cache read, not a fetch.
  const { event, venueLabel } = useSuspenseQuery(
    eventDetailQuery({ did, rkey }),
  ).data
  const timeZone = useViewerTimeZone()
  // Already ordered by toArtists() at ingestion time.
  const artists = event.artists ?? []
  // Named separately only when they are really two things.
  const venue = eventVenueLine(event.venueName, venueLabel)
  const statusNote = eventStatusNote(locale, event.status)
  // Step down on load errors so a dead blob falls back to an artist image.
  // Memoized for its identity: the hero's measurement effect re-runs on it.
  const covers = useMemo(
    () => eventCoverCandidates(event, 'feed_fullsize'),
    [event],
  )
  // Tagged with the event it belongs to: this component instance survives
  // param-only navigations, so event B must not start at the index A's dead
  // blob pushed it to, or open already expanded because A's description was.
  const [body, setBody] = useState<{
    uri: string
    coverIndex: number
    coverSize: LoadedCoverSize | null
    expanded: boolean
    fits: boolean
  }>({
    uri: event.uri,
    coverIndex: 0,
    coverSize: null,
    expanded: false,
    fits: false,
  })
  if (body.uri !== event.uri) {
    setBody({
      uri: event.uri,
      coverIndex: 0,
      coverSize: null,
      expanded: false,
      fits: false,
    })
  }
  // One object for the element and for the cap, so the two cannot disagree
  // about which image is on screen.
  const cover = coverWithLoadedSize(
    covers.at(body.coverIndex),
    body.coverIndex,
    body.coverSize,
  )
  const coverEl = useRef<HTMLImageElement | null>(null)
  // Guarded on the index it was decided about: two callers can report the same
  // failure — React's onError and the mount check below — and an unguarded
  // increment would let them skip the candidate behind it.
  const stepDownCover = useCallback((index: number) => {
    setBody((b) =>
      b.coverIndex === index
        ? // `fits` goes with it: that verdict was measured against the cover this one
          // replaces. `coverSize` needs no clearing — it carries the index it was read off.
          { ...b, coverIndex: index + 1, fits: false }
        : b,
    )
  }, [])
  // The one measurement path: what a cover that declared no dimensions turns
  // out to be. coverSizeOnLoad answers null when there is nothing to record, so
  // both callers can fire for one load without a second render. `fits` is
  // deliberately left alone here, unlike on a step down the chain: releasing it
  // would reshape the body, re-measure, find it still fits and reshape back —
  // two layout jumps and a fade flash at LCP for prose nothing cuts.
  const measureCover = useCallback(
    (image: HTMLImageElement, index: number) => {
      setBody((b) => {
        // The index the load was answering, not whichever one the state has
        // reached since. This instance keeps its one <img> across param-only
        // navigations, so without the guard a load queued for event A could
        // record A's pixels against B's candidate.
        if (b.coverIndex !== index) return b
        const size = coverSizeOnLoad({
          cover: covers.at(index),
          index,
          image,
          loaded: b.coverSize,
        })
        return size ? { ...b, coverSize: size } : b
      })
    },
    [covers],
  )
  // Asked in one place so a load reaching the element before React was
  // listening and one reaching it after cannot be read two different ways.
  const onCoverSettled = useCallback(
    (image: HTMLImageElement, index: number) => {
      // `complete` goes false the moment `src` changes, so this is what stops a
      // load queued against the previous candidate being read as a verdict
      // about this one.
      if (!image.complete) return
      // No pixels is no hero, and the chain steps past it exactly as it does on
      // an error. A vector with no intrinsic size reports 0 per spec where
      // Blink reports its 300×150 default, so one rule has to produce whichever
      // — rather than the page behaving differently by which side of hydration
      // the load fell.
      if (!image.naturalWidth || !image.naturalHeight) {
        stepDownCover(index)
        return
      }
      measureCover(image, index)
    },
    [measureCover, stepDownCover],
  )
  // And what it did before React was listening: an eager image in the server's
  // own markup routinely settles before hydration, and React replays no such
  // event.
  useEffect(() => {
    const image = coverEl.current
    if (image?.complete) onCoverSettled(image, body.coverIndex)
  }, [onCoverSettled, body.coverIndex])
  const lines = addressLines(event.locations)
  // Mixed case, where the cards keep the uppercase editorial line.
  const dateTitle = formatDateTitle(locale, event.startsAt, timeZone)
  const timeRange = formatTimeRange(
    locale,
    event.startsAt,
    event.endsAt,
    timeZone,
  )
  const startClock = formatClock(locale, event.startsAt, timeZone)
  // Not a bare clock: a multi-day event's end line spells its date out, the
  // same safeguard the heading's range applies (see formatEndTime).
  const endTime = formatEndTime(locale, event.startsAt, event.endsAt, timeZone)
  // The location this record names, and the map it opens; the credit row below
  // answers who listed it. Deliberately without the sameVenue collapse this
  // line used to run its name through: the two lines no longer name the same
  // thing, and collapsing would withhold both from every venue whose account
  // shares its name.
  const place = headingPlace(lines, event.venueName)

  // Trimmed, because Markdown draws no container for whitespace-only prose: a
  // cell held open for it is an empty grid track with the body's row gap above
  // it.
  const description = event.description?.trim() ? event.description : null
  // Decided here and not inside the component that draws the prose, because the
  // body's layout turns on the answer too — and only for a cap actually holding
  // something back, since a portrait poster's row is most of a screen tall. One
  // thing releases it, and it is not a measurement: a step down the candidate
  // chain.
  const clip = descriptionClip({
    hasDescription: description !== null,
    cover,
    expanded: body.expanded,
    fits: body.fits,
  })
  const hasFacts = Boolean(lines.length || startClock || endTime)
  // The row cap alone, not any cap: it is the one that takes the prose out of
  // flow, so it is the one the rest of the body has to make room for.
  const cells = eventDetailCells(clip === 'cover')
  // Stable, so the effect that calls it does not re-run on every render.
  const onMeasured = useCallback((overflowing: boolean) => {
    setBody((b) => (b.fits === !overflowing ? b : { ...b, fits: !overflowing }))
  }, [])

  return (
    <article className="flex w-full flex-col gap-10 py-4">
      <div>
        {/* For You, not the All Events listing: the landing page is where an
            event is opened from. Labelled plainly "Events", for what is on the
            other side rather than the feed that serves it. */}
        <Link
          to="/"
          className="inline-flex items-center gap-2 text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground transition hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" aria-hidden />
          {t('event.breadcrumb')}
        </Link>
      </div>

      {/* gap-4 and the control row's pt-3: the frame puts clear air between the
          title block, the when-and-where line and the control row. */}
      <header className="flex flex-col gap-4">
        {/* At 4xl/5xl a single long token overruns a phone fast, and <main>
            clips rather than scrolls. */}
        <h1 className="font-display text-4xl font-bold leading-tight tracking-tight wrap-anywhere sm:text-5xl">
          {event.name}
        </h1>
        {/* eventStatusNote returns the part after the `#`; the record's status
            is stored verbatim, with no allowlist and no cap. */}
        {statusNote ? (
          <p className="text-sm font-semibold uppercase tracking-[0.08em] wrap-anywhere text-destructive">
            {statusNote}
          </p>
        ) : null}
        {/* text-lg on purpose: the theme pins it at the design's 24px, so the
            stock text-xl would render this line *smaller*. timeRange shares
            dateTitle's gate — both read startsAt through one parse. */}
        {dateTitle || place ? (
          <p className="flex flex-wrap items-baseline gap-x-6 gap-y-1 font-display text-lg font-bold wrap-anywhere">
            {dateTitle ? (
              <>
                <span>{dateTitle}</span>
                <span>{timeRange}</span>
              </>
            ) : null}
            {/* The same destination the address block's [ map ] link opens,
                from the name a reader's eye lands on first. */}
            {place ? (
              <MapPlaceLink name={place.name} target={place.map} />
            ) : null}
          </p>
        ) : null}
        {/* Keyed so RSVP/curation state cannot leak across param-only
            navigations, where the router reuses the component instance. */}
        <div className="flex flex-wrap items-center gap-x-8 gap-y-3 pt-3">
          <RsvpMenu
            key={event.uri}
            did={event.did}
            rkey={event.rkey}
            viewerDid={viewerDid}
          />
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            {/* Every decision in the sentence is PublisherCredit's: a route
                behind a loader and a suspending query cannot be rendered in a
                test. */}
            <PublisherCredit did={event.did} venue={venue} />
            <CurationButtons
              key={`curation-${event.uri}`}
              did={event.did}
              rkey={event.rkey}
              viewerDid={viewerDid}
            />
          </div>
        </div>
      </header>

      {/* Under the cap the cover and the prose share the grid's first row —
          which is what caps one to the other, with nothing measured — and the
          facts drop to the second. The DOM stays in the stacked mobile reading
          order at every width. */}
      <div className={EVENT_DETAIL_COLUMNS}>
        {/* One element either way: switching structures here would unmount the
            hero and re-fetch it on the press of Read more. */}
        <div className={cells.media}>
          {cover ? (
            // In colour, unprinted: the grid's grey is a treatment applied
            // because ink sits on top of a card, and nothing is printed over
            // this cover. No wrapper: it is the one thing in flow in the grid's
            // first row, which is how it comes to size the description beside
            // it.
            <img
              src={cover.url}
              alt={cover.alt}
              width={cover.width}
              height={cover.height}
              // The hero is the page's LCP element — load it eagerly.
              fetchPriority="high"
              decoding="async"
              ref={coverEl}
              onLoad={(e) => onCoverSettled(e.currentTarget, body.coverIndex)}
              onError={() => stepDownCover(body.coverIndex)}
              className={cn('w-full rounded-none object-cover', cells.cover)}
            />
          ) : null}
          {/* The where column is the frame's stacked block, with a [ map ] link
              out at the bottom. addressLines decides which places there are: a
              record's `locations[]` is a union with the `$type` dropped, so its
              geo half folds into the address it belongs to. */}
          {hasFacts ? (
            <div className={cn('grid gap-6 sm:grid-cols-2', cells.facts)}>
              {lines.length ? (
                <div className="flex flex-col gap-4">
                  {lines.map((line) => (
                    <FactsColumn key={line.label}>
                      {line.name ? (
                        <p className="font-bold wrap-anywhere">{line.name}</p>
                      ) : null}
                      {/* Indexed keys: two rows can legitimately read the same
                          — street and locality both "Berlin". */}
                      {line.rows.map((row, i) => (
                        <p
                          key={i}
                          className="wrap-anywhere text-muted-foreground"
                        >
                          {row}
                        </p>
                      ))}
                      {line.map ? <MapLink target={line.map} /> : null}
                    </FactsColumn>
                  ))}
                </div>
              ) : null}
              {startClock || endTime ? (
                <FactsColumn>
                  {startClock ? (
                    <p className="text-muted-foreground">
                      {t('event.startTime')}{' '}
                      <span className="font-bold text-foreground">
                        {startClock}
                      </span>
                    </p>
                  ) : null}
                  {endTime ? (
                    <p className="text-muted-foreground">
                      {t('event.endTime')}{' '}
                      <span className="font-bold text-foreground">
                        {endTime}
                      </span>
                    </p>
                  ) : null}
                </FactsColumn>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* `contents` under the cap, so the two take rows of their own opposite
            the cover and the facts. */}
        <div className={cells.narrow}>
          {/* The cell stretches to the row the cover sizes, and the prose
              inside it is what gets clipped. Where the cover cannot carry the
              cap the component uses a fixed height instead. The expanded state
              is the route's, because taking the cap off relays the whole body
              out. */}
          {description !== null ? (
            <div className={cells.prose}>
              <EventDescription
                key={event.uri}
                source={description}
                facets={event.descriptionFacets}
                clip={clip}
                onExpand={() => setBody((b) => ({ ...b, expanded: true }))}
                onMeasured={onMeasured}
              />
            </div>
          ) : null}

          {/* Dropped entirely when the record carries none of the three, so
              under the cap an empty cell cannot open the second row. */}
          {artists.length || event.tags.length || event.uris.length ? (
            <div className={cn('flex flex-col gap-6', cells.aside)}>
              {/* The name prints in the ink and the ↘ in the red highlight:
                  colouring both with venueAccentClass read as a stray colour
                  where the frame shows an ink name with a red arrow. */}
              {artists.length ? (
                <section
                  aria-label={t('event.lineup')}
                  className="flex flex-wrap gap-x-4 gap-y-1.5"
                >
                  {artists.map((a) => {
                    const href = safeHref(a.url)
                    const chip =
                      'inline-flex items-baseline gap-1 text-sm font-semibold lowercase wrap-anywhere'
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
                        <AnnotationArrow />
                        {a.name}
                      </a>
                    ) : (
                      <span key={`${a.name}-${a.order}`} className={chip}>
                        <AnnotationArrow />
                        {a.name}
                      </span>
                    )
                  })}
                </section>
              ) : null}
              {event.tags.length ? (
                <div className="flex flex-wrap gap-1">
                  {event.tags.map((tag) => (
                    <TagChipLink key={tag} tag={tag} />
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
                        <ExternalLink
                          className={EXTERNAL_LINK_ICON_CLASS}
                          aria-hidden
                        />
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
          ) : null}
        </div>
      </div>

      {/* Same grid as the landing page, so the three titles sit on one line at
          every width. Each column fetches for itself after mount, so none of
          this holds up the event above. */}
      <div className={cn(LANDING_COLUMNS, 'border-t border-border/60 pt-8')}>
        {isDid(event.did) ? (
          <MoreEventsFromAccount
            did={event.did}
            // The account's resolved label only, never the venue the sidecar
            // names: this column lists the whole publishing repo, and an
            // aggregator carries many venues.
            title={venue.account ?? undefined}
            excludeUri={event.uri}
            timeZone={timeZone}
            viewerDid={viewerDid}
          />
        ) : (
          <div aria-hidden />
        )}
        <AccountActivityColumn
          accountDid={event.did}
          viewerDid={viewerDid}
          timeZone={timeZone}
        />
        {/* No feed payload on this page, so the rail's follow-list prop falls
            back to its own hoisted empty default. */}
        <DiscoveryRail viewerDid={viewerDid} />
      </div>
    </article>
  )
}

// One spelling, so the arrow's weight and the gap ladder cannot drift between
// the where and when columns.
function FactsColumn({ children }: { children: ReactNode }) {
  return (
    // items-baseline seats the icon's box on the first text line the way the
    // glyph sat.
    <div className="flex items-baseline gap-2 text-sm">
      <AnnotationArrow />
      <div className="flex flex-col gap-1">{children}</div>
    </div>
  )
}

// Four keeps the column the same height as the activity feed beside it without
// turning this into the venue page.
const MORE_EVENTS_LIMIT = 4
// The page is upcoming-first, so a small page covers everything the column can
// show; 12 leaves room for the event above and a few just-past stragglers.
const MORE_EVENTS_PAGE = 12

// A teaser, not the archive, which stays on the venue page behind the link.
function MoreEventsFromAccount({
  did,
  title,
  excludeUri,
  timeZone,
  viewerDid,
}: {
  did: string
  title: string | undefined
  excludeUri: string
  timeZone: string
  viewerDid: string | null
}) {
  const t = useTranslate()
  const { data, isError } = useQuery(
    venueEventsPreviewQuery(did, MORE_EVENTS_PAGE),
  )
  const { view } = useFeedView()
  const locale = useLocale()
  const { events, days } = useMemo(() => {
    const now = new Date()
    const upcoming = upcomingEvents(
      (data?.events ?? []).filter((e) => e.uri !== excludeUri),
      now,
      timeZone,
    ).slice(0, MORE_EVENTS_LIMIT)
    return {
      events: upcoming,
      days: agendaDays(locale, upcoming, timeZone, now),
    }
  }, [data, excludeUri, timeZone, locale])
  const name = title ?? t('event.thisAccount')
  // Hoisted out of the JSX: both of these carry `name`, an account title with
  // no length cap, and layout-overflow.test.ts registers such a site by the
  // source text of the expression rendering it — a `t(...)` call in children
  // position would re-break that guard on every signature change.
  const heading = t('event.moreEventsFrom', { name })
  const allEventsLabel = t('event.allEventsFrom', { name })
  return (
    <section className="flex flex-col gap-4">
      <h2 className={cn(COLUMN_TITLE, 'wrap-anywhere')}>{heading}</h2>
      {/* Nothing under the title while the read is in flight: painting the note
          before an answer exists would flash "no other events" at an account
          that has plenty. */}
      {data ? (
        events.length ? (
          view === 'list' ? (
            <EventAgenda days={days} timeZone={timeZone} />
          ) : (
            <div className={LANDING_FEED_GRID}>
              {events.map((e) => (
                <EventCard
                  key={e.uri}
                  event={e}
                  timeZone={timeZone}
                  viewerDid={viewerDid}
                />
              ))}
            </div>
          )
        ) : (
          <p className="text-sm text-muted-foreground">
            {t('event.moreFromAccount')}
          </p>
        )
      ) : isError ? (
        <p className="text-sm text-muted-foreground">{t('event.loadError')}</p>
      ) : null}
      <Link
        to="/venues/$did"
        params={{ did }}
        className="self-start text-sm font-semibold wrap-anywhere hover:underline"
      >
        {allEventsLabel}
      </Link>
    </section>
  )
}

// Through the server-scoped read: a viewer-scoped payload filtered down to one
// venue would show a signed-in viewer less than a signed-out one.
function AccountActivityColumn({
  accountDid,
  viewerDid,
  timeZone,
}: {
  accountDid: string
  viewerDid: string | null
  timeZone: string
}) {
  const column = useActivityColumn(accountActivityQuery(accountDid, viewerDid))
  return (
    <ActivityAside
      payload={column.payload}
      pending={column.pending}
      status={column.status}
      timeZone={timeZone}
    />
  )
}
