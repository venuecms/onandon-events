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
import { PREVIEW_PAGE_SIZE } from '#/lib/events/page'
import { eventShareCard, shareCardTags } from '#/lib/share-card'
import { venueEventsPreviewQuery } from '#/lib/venues/queries'

export const Route = createFileRoute('/events/$did/$rkey')({
  loader: async ({ params, context }) => {
    const ref = { did: params.did, rkey: params.rkey }
    // Still awaited, unlike the feed routes: a missing event rejects (notFound),
    // so a 404 is never cached as a successful answer.
    try {
      await context.queryClient.ensureQueryData(eventDetailQuery(ref))
    } catch (err: unknown) {
      if (err instanceof EventNotFoundError) throw notFound()
      throw err
    }
  },
  // Reads the cache the loader filled; a miss (after notFound) leaves the site's card.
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
  const viewerDid = useLoaderData({ from: rootRouteId })?.did ?? null
  const { event, venueLabel } = useSuspenseQuery(
    eventDetailQuery({ did, rkey }),
  ).data
  const timeZone = useViewerTimeZone()
  const artists = event.artists ?? []
  const venue = eventVenueLine(event.venueName, venueLabel)
  const statusNote = eventStatusNote(locale, event.status)
  // Memoized for identity: the hero's measurement effect re-runs on it.
  const covers = useMemo(
    () => eventCoverCandidates(event, 'feed_fullsize'),
    [event],
  )
  // Tagged with its event: this instance survives param-only navigations.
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
  const cover = coverWithLoadedSize(
    covers.at(body.coverIndex),
    body.coverIndex,
    body.coverSize,
  )
  const coverEl = useRef<HTMLImageElement | null>(null)
  // Guarded on the index: onError and the mount check can report the same failure.
  const stepDownCover = useCallback((index: number) => {
    setBody((b) =>
      b.coverIndex === index
        ? // `fits` was measured against the cover this one replaces.
          { ...b, coverIndex: index + 1, fits: false }
        : b,
    )
  }, [])
  // `fits` is left alone, unlike on a step down: releasing it would reshape,
  // re-measure and reshape back at LCP.
  const measureCover = useCallback(
    (image: HTMLImageElement, index: number) => {
      setBody((b) => {
        // The instance keeps its <img> across param-only navigations, so a queued
        // load for event A must not be recorded against B's candidate.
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
  const onCoverSettled = useCallback(
    (image: HTMLImageElement, index: number) => {
      // `complete` goes false when `src` changes, filtering loads for the previous candidate.
      if (!image.complete) return
      // Zero size steps past like an error; vectors report 0 per spec but 300×150 in Blink.
      if (!image.naturalWidth || !image.naturalHeight) {
        stepDownCover(index)
        return
      }
      measureCover(image, index)
    },
    [measureCover, stepDownCover],
  )
  // An eager SSR image often settles before hydration, and React replays no event.
  useEffect(() => {
    const image = coverEl.current
    if (image?.complete) onCoverSettled(image, body.coverIndex)
  }, [onCoverSettled, body.coverIndex])
  const lines = addressLines(event.locations)
  const dateTitle = formatDateTitle(locale, event.startsAt, timeZone)
  const timeRange = formatTimeRange(
    locale,
    event.startsAt,
    event.endsAt,
    timeZone,
  )
  const startClock = formatClock(locale, event.startsAt, timeZone)
  const endTime = formatEndTime(locale, event.startsAt, event.endsAt, timeZone)
  // No sameVenue collapse: this line and the credit row name different things.
  const place = headingPlace(lines, event.venueName)

  // Trimmed: whitespace-only prose would hold open an empty grid track.
  const description = event.description?.trim() ? event.description : null
  // Decided here because the body's layout depends on it too.
  const clip = descriptionClip({
    hasDescription: description !== null,
    cover,
    expanded: body.expanded,
    fits: body.fits,
  })
  const hasFacts = Boolean(lines.length || startClock || endTime)
  // The row cap alone takes the prose out of flow.
  const cells = eventDetailCells(clip === 'cover')
  const onMeasured = useCallback((overflowing: boolean) => {
    setBody((b) => (b.fits === !overflowing ? b : { ...b, fits: !overflowing }))
  }, [])

  return (
    <article className="flex w-full flex-col gap-10 py-4">
      <div>
        <Link
          to="/"
          className="inline-flex items-center gap-2 text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground transition hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" aria-hidden />
          {t('event.breadcrumb')}
        </Link>
      </div>

      <header className="flex flex-col gap-4">
        {/* Long tokens would overrun a phone, and <main> clips. */}
        <h1 className="font-display text-4xl font-bold leading-tight tracking-tight wrap-anywhere sm:text-5xl">
          {event.name}
        </h1>
        {/* Stored verbatim, with no allowlist and no cap. */}
        {statusNote ? (
          <p className="text-sm font-semibold uppercase tracking-[0.08em] wrap-anywhere text-destructive">
            {statusNote}
          </p>
        ) : null}
        {/* text-lg on purpose: the theme pins it at 24px, so text-xl would be smaller. */}
        {dateTitle || place ? (
          <p className="flex flex-wrap items-baseline gap-x-6 gap-y-1 font-display text-lg font-bold wrap-anywhere">
            {dateTitle ? (
              <>
                <span>{dateTitle}</span>
                <span>{timeRange}</span>
              </>
            ) : null}
            {place ? (
              <MapPlaceLink name={place.name} target={place.map} />
            ) : null}
          </p>
        ) : null}
        {/* Keyed so RSVP/curation state can't leak across param-only navigations. */}
        <div className="flex flex-wrap items-center gap-x-8 gap-y-3 pt-3">
          <RsvpMenu
            key={event.uri}
            did={event.did}
            rkey={event.rkey}
            viewerDid={viewerDid}
          />
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            {/* All decisions live in PublisherCredit, which unlike this route is testable. */}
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

      {/* Under the cap the cover sizes the first row that the prose shares. */}
      <div className={EVENT_DETAIL_COLUMNS}>
        {/* One element either way, or Read more would remount and refetch the hero. */}
        <div className={cells.media}>
          {cover ? (
            // No wrapper: it must be the one in-flow item sizing the grid's first row.
            <img
              src={cover.url}
              alt={cover.alt}
              width={cover.width}
              height={cover.height}
              fetchPriority="high"
              decoding="async"
              ref={coverEl}
              onLoad={(e) => onCoverSettled(e.currentTarget, body.coverIndex)}
              onError={() => stepDownCover(body.coverIndex)}
              className={cn('w-full rounded-none object-cover', cells.cover)}
            />
          ) : null}
          {hasFacts ? (
            <div className={cn('grid gap-6 sm:grid-cols-2', cells.facts)}>
              {lines.length ? (
                <div className="flex flex-col gap-4">
                  {lines.map((line) => (
                    <FactsColumn key={line.label}>
                      {line.name ? (
                        <p className="font-bold wrap-anywhere">{line.name}</p>
                      ) : null}
                      {/* Indexed keys: two rows can read the same (street and locality "Berlin"). */}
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

        <div className={cells.narrow}>
          {/* The expanded state is the route's: removing the cap relays the whole body. */}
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

          {/* Dropped when empty, so under the cap no empty cell opens the second row. */}
          {artists.length || event.tags.length || event.uris.length ? (
            <div className={cn('flex flex-col gap-6', cells.aside)}>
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

      <div className={cn(LANDING_COLUMNS, 'border-t border-border/60 pt-8')}>
        {isDid(event.did) ? (
          <MoreEventsFromAccount
            did={event.did}
            // The account label only: an aggregator's repo carries many venues.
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
        <DiscoveryRail viewerDid={viewerDid} />
      </div>
    </article>
  )
}

function FactsColumn({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-baseline gap-2 text-sm">
      <AnnotationArrow />
      <div className="flex flex-col gap-1">{children}</div>
    </div>
  )
}

const MORE_EVENTS_LIMIT = 4
// One of the API's cacheable page sizes; another size is answered uncached.
const MORE_EVENTS_PAGE = PREVIEW_PAGE_SIZE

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
  // Hoisted: layout-overflow.test.ts registers overflow sites by expression source
  // text, so a `t(...)` in children position would break the guard.
  const heading = t('event.moreEventsFrom', { name })
  const allEventsLabel = t('event.allEventsFrom', { name })
  return (
    <section className="flex flex-col gap-4">
      <h2 className={cn(COLUMN_TITLE, 'wrap-anywhere')}>{heading}</h2>
      {/* Nothing while loading, or "no other events" would flash. */}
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

// Server-scoped: filtering a viewer-scoped payload would show a signed-in viewer less.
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
