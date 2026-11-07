import { useCallback, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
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
  EXTERNAL_LINK_GLYPH_CLASS,
  EXTERNAL_LINK_ICON_CLASS,
  MUTED_LINK_CLASS,
  NAME_LINK_CLASS,
  coverCanCap,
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
  // blob falls back to an artist image instead of a broken hero.
  const covers = eventCoverCandidates(event, 'feed_fullsize')
  // The two pieces of body state, tagged with the event they belong to:
  // this component instance survives param-only navigations, so event B
  // must neither start at the index event A's dead blob pushed it to nor
  // open already expanded because A's description was. Both decide layout
  // — the candidate decides whether there is a cover to cap against at all
  // (VEN-1037), and expanding takes the cap off — so they are one update.
  const [body, setBody] = useState({
    uri: event.uri,
    coverIndex: 0,
    expanded: false,
    fits: false,
  })
  if (body.uri !== event.uri) {
    setBody({ uri: event.uri, coverIndex: 0, expanded: false, fits: false })
  }
  const cover = covers.at(body.coverIndex)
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
  // Whether the description is being capped to the cover right now — the
  // one thing the body's layout turns on, so it is decided here and not
  // inside the component that draws the prose. Prose to cap as well as a
  // cover to cap it to: splitting the rows for a description that isn't
  // there would leave the narrow column's first row empty and start the
  // lineup at the cover's bottom edge.
  //
  // And a cap that is actually holding something back. A portrait poster
  // makes that first row most of a screen tall, so a description short
  // enough to fit inside it would leave the lineup stranded at the image's
  // bottom edge under a column of nothing — for a clip hiding not one
  // word. `fits` is one-way per event (EventDescription only measures
  // while the clip is on, so the answer cannot flap), which also means a
  // description found to fit stays uncapped if the window is later
  // narrowed: it runs its full height there instead, which is what it was
  // already doing.
  const capped =
    description !== null && coverCanCap(cover) && !body.expanded && !body.fits
  const hasFacts = Boolean(lines.length || startClock || endTime)
  // Which of the body's two shapes to lay out in — see eventDetailCells.
  const cells = eventDetailCells(capped)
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
            {/* Who listed this event, as a sentence rather than a label:
                "Event listed by FRIM via VenueCMS" (VEN-1055). A VenueCMS
                site with no atproto account of its own publishes through the
                shared venuecms.com identity, so this read "Event listed by
                VenueCMS" and the site that actually listed the event was
                named nowhere on the page. Both names now, in the app's
                site-via-account phrasing — and this is the one place the
                publisher's venue is named at all, now that the heading line
                answers "where" instead (see headingPlace), so the sentence
                renders on *either* name rather than only on a resolved
                account.

                Only the account is the link, and that is the VEN-844 rule
                rather than a layout choice: /venues/$did is the *publishing
                repo's* page, titled after whatever the repo resolves to, and
                the repo may be an aggregator carrying many venues' events.
                Link text naming one of those venues would point a name at a
                page about something else — which is exactly why
                eventVenueLine documents `name` as not-a-link. So the venue is
                credited in plain text, the word "via" hands over, and the
                anchor is the account alone, whose name is what the page on
                the other side is titled with.

                Nothing at all for a DID that fails the shared isDid charset
                gate: the venue route 404s those, and the bottom column's
                "All events from …" link is on the same page for every DID
                that passes — so a credit without a link here strands nobody.

                `flex-wrap`, now that the sentence can carry two uncapped
                names: without it this row is a single unbreakable line of
                flex items, and `wrap-anywhere` can only break *within* one of
                them. */}
            {isDid(event.did) ? (
              <span className="inline-flex flex-wrap items-center gap-1.5 wrap-anywhere text-sm text-muted-foreground">
                {/* The frame's credit glyph. It is the same icon the page's
                    outbound links carry, but here it marks the publisher
                    credit the frame draws it on rather than one link. It
                    keeps the row's muted ink: the frame draws the credit
                    glyph grey, and only the outbound arrows in the red
                    highlight (VEN-1044).

                    Only when the sentence really leads somewhere, which is
                    everything except a credited venue whose account the
                    appview could not resolve ("Event listed by FRIM", with
                    no link in it). A glyph that says "this goes somewhere"
                    in front of inert text promises a destination the row
                    has not got. */}
                {venue.account || !venue.name ? (
                  <ExternalLink
                    className={EXTERNAL_LINK_GLYPH_CLASS}
                    aria-hidden
                  />
                ) : null}
                {venue.name || venue.account ? (
                  <>
                    Event listed by
                    {venue.name ? (
                      <span className="font-semibold wrap-anywhere text-foreground">
                        {venue.name}
                      </span>
                    ) : null}
                    {/* Only when there really are two names to join. Either
                        can be missing: a venue with its own account collapses
                        to one name (VEN-1027), and a repo the appview cannot
                        resolve has no label at all — a bare DID is not one. */}
                    {venue.name && venue.account ? <span>via</span> : null}
                    {venue.account ? (
                      <Link
                        to="/venues/$did"
                        params={{ did: event.did }}
                        // The shared name-as-a-link register, emphasised:
                        // it is the one clickable name in a sentence of
                        // names, and at rest it used to be indistinguishable
                        // from the venue credited beside it.
                        className={cn(
                          NAME_LINK_CLASS,
                          'font-semibold text-foreground',
                        )}
                      >
                        {venue.account}
                      </Link>
                    ) : null}
                  </>
                ) : (
                  // Neither name: the DID is all this page has, and a DID is
                  // not a credit. Name the destination instead.
                  <Link
                    to="/venues/$did"
                    params={{ did: event.did }}
                    className={MUTED_LINK_CLASS}
                  >
                    Venue page
                  </Link>
                )}
              </span>
            ) : null}
            <CurationButtons
              key={`curation-${event.uri}`}
              did={event.did}
              rkey={event.rkey}
              viewerDid={viewerDid}
            />
          </div>
        </div>
      </header>

      {/* The frame's two-column body. While the description is capped the
          cover and the prose share the grid's first row — which is what
          caps one to the other, with nothing measured (see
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
              onError={() =>
                // `fits` goes with it: that verdict was measured against the
                // cover this one is replacing, and the next candidate is a
                // different height (or no cover at all).
                setBody((b) => ({
                  ...b,
                  coverIndex: b.coverIndex + 1,
                  fits: false,
                }))
              }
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
            what gets clipped; see EVENT_DETAIL_PROSE_CELL. The expanded
            state is the route's (see `body` above), because taking the cap
            off relays the whole body out. */}
          {description !== null ? (
            <div className={cells.prose}>
              <EventDescription
                key={event.uri}
                source={description}
                facets={event.descriptionFacets}
                clipped={capped}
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
// gates, the latch, the closed preference and the degrade fold are the
// landing page's, through useActivityColumn, so a viewer who dismissed the
// column there does not get it back here.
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
      closed={column.closed}
      onClosedChange={column.setClosed}
    />
  )
}
