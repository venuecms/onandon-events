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
import { EventCard } from '#/components/event-card'
import { AnnotationArrow, TagChipLink } from '#/components/event-chrome'
import { EventDescription } from '#/components/event-description'
import { EventDetailSkeleton } from '#/components/skeletons'
import {
  EXTERNAL_LINK_CLASS,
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
import { venueEventsPreviewQuery } from '#/lib/venues/queries'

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
  // Which venue put this on, and which account published it — named
  // separately only when they are really two things (VEN-1027).
  const venue = eventVenueLine(event.venueName, venueLabel)
  const statusNote = eventStatusNote(event.status)
  // Same candidate chain as EventCard; step down on load errors so a dead
  // blob falls back to an artist image instead of a broken hero. Memoized
  // for its identity rather than for its cost — the hero's measurement
  // reads the chain, so a fresh array every render would re-run that
  // effect every render (VEN-1065).
  const covers = useMemo(
    () => eventCoverCandidates(event, 'feed_fullsize'),
    [event],
  )
  // The body's state, tagged with the event it belongs to: this component
  // instance survives param-only navigations, so event B must neither start
  // at the index event A's dead blob pushed it to nor open already expanded
  // because A's description was. Every field decides layout — the candidate
  // and its size decide which cap the description gets (VEN-1037,
  // VEN-1046, VEN-1065), and expanding takes it off — so they are one
  // update.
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
  // The candidate plus whatever its own load taught us about a size it
  // never declared, which is how an artist-image fallback comes to carry
  // the row cap at all (VEN-1065). One object for the element and for the
  // cap, so the two cannot disagree about which image is on screen.
  const cover = coverWithLoadedSize(
    covers.at(body.coverIndex),
    body.coverIndex,
    body.coverSize,
  )
  const coverEl = useRef<HTMLImageElement | null>(null)
  // Step past a candidate that cannot be drawn, so a dead blob falls back
  // to an artist image rather than leaving a broken hero. Guarded on the
  // index it was decided about, because two callers can report the same
  // failure — React's onError and the mount check below — and an ungarded
  // increment would let them skip the candidate behind it.
  const stepDownCover = useCallback((index: number) => {
    setBody((b) =>
      b.coverIndex === index
        ? // `fits` goes with it: that verdict was measured against the
          // cover this one is replacing, and the next candidate is a
          // different height (or no cover at all). `coverSize` needs no
          // clearing — it carries the index it was read off, so it stops
          // applying the moment that index moves.
          { ...b, coverIndex: index + 1, fits: false }
        : b,
    )
  }, [])
  // The one measurement path, taken from the element itself: what a cover
  // that declared no dimensions turns out to be, which is what promotes the
  // description's fixed cap to the row cap (VEN-1065). coverSizeOnLoad
  // answers null for every load there is nothing to record about, so both
  // callers can fire for one load without a second render.
  //
  // `fits` is deliberately left alone, unlike on a step down the chain. A
  // verdict taken against the fixed cap does not carry over to the row one
  // — the row can be the shorter of the two at a narrow window — so there
  // is an argument for releasing it, and it costs more than it buys: prose
  // that fits *both* caps would reshape the whole body into its split form,
  // re-measure, find it still fits and reshape back, which is two layout
  // jumps and a fade flash at LCP for a description nothing cuts. That is
  // the common case on a cover-less event, where most descriptions are
  // short. The case it would buy is the narrow band that fits 32rem but
  // overruns the row, which ends as a few lines of prose past the image's
  // bottom edge — static, mild, and exactly how the page read before
  // VEN-1046. Neither is VEN-1065's complaint: a 5,000-character programme
  // never measures out as fitting, so the promotion reaches it either way.
  const measureCover = useCallback(
    (image: HTMLImageElement, index: number) => {
      setBody((b) => {
        // The index the load was answering, not whichever one the state has
        // reached since — `stepDownCover` guards the same way. This
        // component instance survives param-only navigations and keeps the
        // one <img>, so without the guard a load queued for event A could
        // record A's pixels against B's first candidate.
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
  // What a settled hero means for the chain, asked in one place so that a
  // load reaching the element before React was listening and one reaching
  // it after cannot be read two different ways.
  const onCoverSettled = useCallback(
    (image: HTMLImageElement, index: number) => {
      // Settled for the image it is showing *now*. `complete` goes false
      // the moment `src` changes, so this is what stops a load event queued
      // against the previous candidate — or the previous event's hero, on a
      // param-only navigation that reuses this element — from being read as
      // a verdict about the current one.
      if (!image.complete) return
      // No pixels is no hero, and the chain steps past it exactly as it
      // does on an error. Usually that is a request that failed: the
      // element reached a settled state with no image in it, and `w-full`
      // over that paints a strip of nothing.
      //
      // Not only that, though, and the difference is not worth a branch. A
      // vector with no intrinsic size — percentage dimensions and no
      // viewBox — is spec'd to report 0 here, where Blink instead reports
      // the 300×150 default sizing, so UAs disagree about whether such an
      // artist image is a measurement or a blank. Both answers are fine
      // because neither is a cover: the 0 steps on to the next artist photo
      // and the 300×150 caps the description to a default box nothing chose.
      // What matters is that one rule produces whichever, rather than the
      // page behaving differently by which side of hydration the load fell.
      //
      // coverSizeOnLoad reads the same 0 as "no measurement to record",
      // which is this judgement from the other side: no size here to cap to.
      if (!image.naturalWidth || !image.naturalHeight) {
        stepDownCover(index)
        return
      }
      measureCover(image, index)
    },
    [measureCover, stepDownCover],
  )
  // And what it did before React was listening. An eager, high priority
  // image in the server's own markup routinely settles before hydration on
  // a fast connection, and the event it fired went into a document with no
  // handler on it — React replays no such thing, for either outcome, so
  // without this a hero that won that race is never read at all: its size
  // never promotes the cap, and its failure never steps down the chain.
  // Asked again whenever the chain moves to a candidate the browser may
  // already hold in cache.
  useEffect(() => {
    const image = coverEl.current
    if (image?.complete) onCoverSettled(image, body.coverIndex)
  }, [onCoverSettled, body.coverIndex])
  // One traversal of the fold for the facts row. The locator maps that used
  // to share it are gone: the frame draws no map on this page, just the
  // [ map ] link out of it (VEN-1044).
  const lines = addressLines(event.locations)
  // The heading's when-and-where line, per the frame: "Saturday 4 July 2026
  // 20:00–23:00 Fylkingen Black Box". Mixed case where the cards keep the
  // uppercase editorial line.
  const dateTitle = formatDateTitle(event.startsAt, timeZone)
  const timeRange = formatTimeRange(event.startsAt, event.endsAt, timeZone)
  const startClock = formatClock(event.startsAt, timeZone)
  // Not a bare clock: a multi-day event's end line spells its date out, the
  // same safeguard the heading's range applies (see formatEndTime).
  const endTime = formatEndTime(event.startsAt, event.endsAt, timeZone)
  // The place on the heading line: the location this record names, and the
  // map it opens (VEN-1055). It used to be the *publisher's* venue — "FRIM"
  // beside the time on an event held in Timmermansgården — which answered
  // "who listed this", a question the credit row below now answers in full.
  // So the two lines have one job each: this one is where, that one is who.
  //
  // Deliberately without the sameVenue collapse this line used to run its
  // name through (VEN-1027). That collapse existed because both lines named
  // the same thing — the publisher's venue — so a venue publishing its own
  // events printed it twice and the heading was dropped. They no longer name
  // the same thing: a venue that hosts its own events now reads "Fylkingen"
  // up here, linked to a map, and "Event listed by Fylkingen" below, linked
  // to its page. That is one name twice over, and it is the point — the
  // issue asks for the location beside the time *and* for it to open the
  // map, and collapsing would withhold both from every venue whose account
  // shares its name, which is most of the corpus.
  //
  // So the fallback is the sidecar's raw venue name, not `venue.name` —
  // that one is null exactly when the account label matches it, which is the
  // same collapse by another route and would empty this line for a venue
  // publishing its own events.
  const place = headingPlace(lines, event.venueName)

  // Trimmed, because Markdown draws no container for whitespace-only prose
  // (and `toEvent` keeps the record's string verbatim): a cell held open
  // for a description that renders nothing is an empty grid track with the
  // body's row gap above it.
  const description = event.description?.trim() ? event.description : null
  // Which cap is holding the description back right now — decided here and
  // not inside the component that draws the prose, because the body's
  // layout turns on the answer too. Prose to cap as well as a cover to cap
  // it to: splitting the rows for a description that isn't there would
  // leave the narrow column's first row empty and start the lineup at the
  // cover's bottom edge.
  //
  // And a cap that is actually holding something back. A portrait poster
  // makes that first row most of a screen tall, so a description short
  // enough to fit inside it would leave the lineup stranded at the image's
  // bottom edge under a column of nothing — for a clip hiding not one
  // word. No measurement can set `fits` back (EventDescription only
  // measures while the clip is on, so the answer cannot flap), which also
  // means a description found to fit stays uncapped if the window is later
  // narrowed: it runs its full height there instead, which is what it was
  // already doing.
  //
  // One thing releases it, and it is not a measurement: a step down the
  // candidate chain, which invalidates the verdict rather than
  // contradicting it — it was taken against a cover this page no longer
  // shows. A promotion to the row cap deliberately does not; see
  // measureCover.
  const clip = descriptionClip({
    hasDescription: description !== null,
    cover,
    expanded: body.expanded,
    fits: body.fits,
  })
  const hasFacts = Boolean(lines.length || startClock || endTime)
  // Which of the body's two shapes to lay out in — see eventDetailCells.
  // The row cap alone, not any cap: it is the one that takes the prose out
  // of flow, so it is the one the rest of the body has to make room for
  // (VEN-1065). The fixed cap keeps its own height and the plain shape.
  const cells = eventDetailCells(clip === 'cover')
  // Stable, so it is not a fresh dependency on every render of this route —
  // the effect that calls it re-runs on identity.
  const onMeasured = useCallback((overflowing: boolean) => {
    setBody((b) => (b.fits === !overflowing ? b : { ...b, fits: !overflowing }))
  }, [])

  return (
    <article className="flex w-full flex-col gap-10 py-4">
      <div>
        {/* For You, not the All Events listing (VEN-1046): the landing page
            is where an event is opened from — the feed, the activity column,
            the follow suggestions all live there — so it is the page a
            reader going "back" wants, and /events is the search surface with
            its own filter params. Labelled plainly "Events", for what is on
            the other side rather than for the feed that serves it: "All
            events" named the listing this no longer reaches, and "For You"
            on a signed-out visitor's first page names a feed they have not
            got yet. */}
        <Link
          to="/"
          className="inline-flex items-center gap-2 text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground transition hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" aria-hidden />
          Events
        </Link>
      </div>

      {/* gap-4 and the control row's pt-3, not the first pass's gap-3/pt-1:
          the frame puts clear air between the title block, the when-and-where
          line and the control row (VEN-1044). */}
      <header className="flex flex-col gap-4">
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
        {/* When and where, on one bold line under the title per the frame,
            with gap-x-6 between the segments (VEN-1044). text-lg on
            purpose: the theme pins it at the design's 24px (styles.css),
            so the stock text-xl would actually render this line *smaller*.
            timeRange shares dateTitle's gate because the two are null on
            exactly the same records — both read startsAt through one
            parse. */}
        {dateTitle || place ? (
          <p className="flex flex-wrap items-baseline gap-x-6 gap-y-1 font-display text-lg font-bold wrap-anywhere">
            {dateTitle ? (
              <>
                <span>{dateTitle}</span>
                <span>{timeRange}</span>
              </>
            ) : null}
            {/* The place, as a link into the viewer's map program wherever
                the record locates it — the same destination the address
                block's [ map ] link opens, from the name a reader's eye
                lands on first (VEN-1055). */}
            {place ? (
              <MapPlaceLink name={place.name} target={place.map} />
            ) : null}
          </p>
        ) : null}
        {/* The frame's control row: the RSVP pill, then — as one group —
            who listed the event with the follow/save pills right beside it,
            since what those pills act on is that publisher. gap-x-8 between
            the two, gap-x-3 inside the group, per the frame's rhythm
            (VEN-1044). Keyed so RSVP/curation state can't leak across
            param-only navigations, where the router reuses the component
            instance. */}
        <div className="flex flex-wrap items-center gap-x-8 gap-y-3 pt-3">
          <RsvpMenu
            key={event.uri}
            did={event.did}
            rkey={event.rkey}
            viewerDid={viewerDid}
          />
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            {/* Who listed this event, with the follow and save pills
                right beside it — what those act on is that publisher. The
                sentence itself, and every decision in it, is
                PublisherCredit: it is the part of this header worth reading
                off real markup rather than off the source, and a route
                behind a loader and a suspending query cannot be rendered in
                a test (VEN-1055). */}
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

      {/* The frame's two-column body. While the description is capped to
          the cover, the cover and the prose share the grid's first row —
          which is what caps one to the other, with nothing measured (see
          EVENT_DETAIL_COLUMNS and EventDescription) — and the facts drop to
          the second; with the cap off the cover and the facts stack in one
          cell again. eventDetailCells decides which, so the DOM below can
          stay in the stacked mobile reading order a phone gets, title →
          cover → facts → description → lineup, at every width. */}
      <div className={EVENT_DETAIL_COLUMNS}>
        {/* `contents` under the cap, so these two take cells of their own;
            a stacked cell otherwise. One element either way: switching
            structures here would unmount the hero and re-fetch it on the
            press of Read more. */}
        <div className={cells.media}>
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
            // this needed one — and it is now the one thing in flow in the
            // grid's first row, which is how it comes to size the description
            // beside it.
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
          {/* The facts row under the cover: where, then when, as the frame's
            annotated columns, each led by the same red ↘ the lineup's
            links carry (VEN-1044). Accessibility info has no record field
            yet, so its column is left off.

            The where column is the frame's stacked block: the place name
            in bold, the address rows plain under it, and a small [ map ]
            link out at the bottom — which is also where the VEN-1012
            locator tiles went, since the frame draws no map on this page.
            The link keeps the address actionable (VEN-1005); MapLink
            decides the destination. addressLines still decides *which*
            places there are: a record's `locations[]` is a union with the
            `$type` dropped, so its geo half folds into the address it
            belongs to, and an entry that is nothing but a name renders as
            the bold name alone. */}
          {hasFacts ? (
            <div className={cn('grid gap-6 sm:grid-cols-2', cells.facts)}>
              {lines.length ? (
                <div className="flex flex-col gap-4">
                  {lines.map((line) => (
                    <FactsColumn key={line.label}>
                      {line.name ? (
                        <p className="font-bold wrap-anywhere">{line.name}</p>
                      ) : null}
                      {/* Indexed keys: rows is a static projection of one
                          record, and two rows can legitimately read the
                          same — street and locality both "Berlin". */}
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
                      start time:{' '}
                      <span className="font-bold text-foreground">
                        {startClock}
                      </span>
                    </p>
                  ) : null}
                  {endTime ? (
                    <p className="text-muted-foreground">
                      end time:{' '}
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

        {/* The narrow column: the description, then the lineup. `contents`
            under the cap, so the two take rows of their own opposite the
            cover and the facts. */}
        <div className={cells.narrow}>
          {/* Capped to the cover beside it, with a Read more on the image's
            bottom edge that expands it (VEN-1037, VEN-1046). The cell and
            the component share that mechanism between them — the cell
            stretches to the row the cover sizes, the prose inside it is
            what gets clipped; see EVENT_DETAIL_PROSE_CELL. Where the cover
            cannot carry that (VEN-1065) the component caps to a fixed
            height instead and this cell is a plain stacked one. The
            expanded state is the route's (see `body` above), because taking
            the cap off relays the whole body out. */}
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

          {/* The lineup, the tags and the record's own links. Dropped
            entirely when the record carries none of the three, so under the
            cap an empty cell cannot open the second row with the grid's row
            gap above it. */}
          {artists.length || event.tags.length || event.uris.length ? (
            <div className={cn('flex flex-col gap-6', cells.aside)}>
              {/* The lineup as links, not chips, per the frame — and the tags
              right below the artists (VEN-1037). Artist names are free-form
              and these are flex items, so they wrap.

              The name prints in the ink and the ↘ in the red highlight
              (VEN-1044): the first pass coloured both with venueAccentClass,
              and a name that hashed to the teal accent read as a stray
              colour where the frame shows an ink name with a red arrow. */}
              {artists.length ? (
                <section
                  aria-label="Lineup"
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
            // The account's resolved label only, never the venue the sidecar
            // names: this column lists the whole publishing repo, and titling
            // it after one of the many venues an aggregator carries is the
            // VEN-844 mismatch. The fallback is deliberately generic.
            title={venue.account ?? undefined}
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
        {/* No feed payload on this page, so the rail's follow-list prop
            falls back to its own hoisted empty default; its payload still
            carries the account's follows. */}
        <DiscoveryRail viewerDid={viewerDid} />
      </div>
    </article>
  )
}

// One of the frame's annotated facts columns: the red ↘ leading, the
// content stacked beside it. The shell is one spelling so the arrow's
// weight and the gap ladder cannot drift between the where and when
// columns — and whichever column the frame adds next (its accessibility
// info has no record field yet) starts from the same one.
function FactsColumn({ children }: { children: ReactNode }) {
  return (
    // items-baseline: the arrow is an icon now, and baseline alignment is
    // what seats its box on the first text line the way the glyph sat.
    <div className="flex items-baseline gap-2 text-sm">
      <AnnotationArrow />
      <div className="flex flex-col gap-1">{children}</div>
    </div>
  )
}

// The frames draw two cards; four keeps the column the same height as the
// activity feed beside it without turning this into the venue page.
const MORE_EVENTS_LIMIT = 4
// One bounded page to find them in. The page is upcoming-first (bucket 0 in
// the by-time order), so a small page covers everything the column can
// show; 12 leaves room for the event above and a few just-past stragglers.
const MORE_EVENTS_PAGE = 12

// The account's other upcoming events, bottom-left per the frame — a
// teaser, not the archive, which stays on the venue page behind the link.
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
  const { data, isError } = useQuery(
    venueEventsPreviewQuery(did, MORE_EVENTS_PAGE),
  )
  const events = useMemo(
    () =>
      upcomingEvents(
        (data?.events ?? []).filter((e) => e.uri !== excludeUri),
        new Date(),
        timeZone,
      ).slice(0, MORE_EVENTS_LIMIT),
    [data, excludeUri, timeZone],
  )
  const name = title ?? 'this account'
  return (
    <section className="flex flex-col gap-4">
      <h2 className={cn(COLUMN_TITLE, 'wrap-anywhere')}>
        More events from {name}
      </h2>
      {/* Nothing under the title while the read is in flight — the note is
          an answer, and painting it before one exists would flash "no other
          events" at every account that has plenty. A failed round trip says
          so instead of leaving the column indistinguishable from loading
          forever. */}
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
      ) : isError ? (
        <p className="text-sm text-muted-foreground">
          Events couldn’t be loaded right now.
        </p>
      ) : null}
      <Link
        to="/venues/$did"
        params={{ did }}
        className="self-start text-sm font-semibold wrap-anywhere hover:underline"
      >
        All events from {name}
      </Link>
    </section>
  )
}

// The activity feed, narrowed to this event's account (VEN-1037): the
// account's own activity for every viewer alike, through the server-scoped
// read (see fetchAccountActivity — a viewer-scoped payload filtered down to
// one venue would show a signed-in viewer less than a signed-out one). The
// gate, the latch and the degrade fold are the landing page's, through
// useActivityColumn, so the column behaves the same on both pages.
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
