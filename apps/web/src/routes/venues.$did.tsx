import { useMemo } from 'react'
import { useInfiniteQuery, useSuspenseQuery } from '@tanstack/react-query'
import {
  Link,
  createFileRoute,
  notFound,
  rootRouteId,
  useLoaderData,
} from '@tanstack/react-router'
import { ArrowLeft, ExternalLink } from 'lucide-react'
import { EventCard } from '#/components/event-card'
import { FeedBody } from '#/components/feed-body'
import { InfinitePager } from '#/components/infinite-pager'
import { MapPlaceLink } from '#/components/map-link'
import { VenueNews } from '#/components/venue-news'
import { Markdown } from '#/components/markdown'
import { VenueSkeleton } from '#/components/skeletons'
import { FollowVenueButton, VenueClaimForm } from '#/components/venue-actions'
import {
  EXTERNAL_LINK_CLASS,
  EXTERNAL_LINK_ICON_CLASS,
  addressRows,
  siteLabel,
  whenSections,
} from '#/lib/display'
import { addressLines } from '#/lib/map/links'
import { FEED_EMPTY_PANEL, VENUE_COLUMNS, VENUE_FEED_GRID } from '#/lib/layout'
import { useFeedView } from '#/lib/curation/feed-view'
import { dedupeByUri } from '#/lib/events/page'
import { isDid, safeHref } from '#/lib/url'
import { useViewerTimeZone } from '#/lib/use-viewer-timezone'
import { fetchVenueViewer } from '#/lib/venues/functions'
import {
  venueEventsInfiniteQuery,
  venueNewsQuery,
  venueProfileQuery,
} from '#/lib/venues/queries'
import { venueTitle } from '#/lib/venues/profile'
import { useTranslate } from '#/lib/i18n/context'
import type { VenuePageViewer } from '#/lib/venues/types'

const SIGNED_OUT: VenuePageViewer = {
  signedIn: false,
  following: false,
  isOwner: false,
  ownerProfile: null,
}

export const Route = createFileRoute('/venues/$did')({
  loader: async ({ params, context }) => {
    // Junk params (crawler guesses, typos) must 404, not surface the server
    // fn validator's throw as a crash page.
    if (!isDid(params.did)) throw notFound()
    const ref = { did: params.did }
    // The News rail's read, primed but never awaited (the activity.tsx
    // pattern): a dropped-promise prefetch warms the hover preload and the
    // SSR pass for free, while awaiting it would put a 4s-worst-case
    // appview fetch between the click and the page.
    void context.queryClient.prefetchQuery(venueNewsQuery(params.did))
    // The public halves go through the shared query cache, so the router's
    // preload-on-intent and the navigation that follows it are one fetch (see
    // venueProfileQuery). The viewer's own state deliberately does not: it is
    // per-session and would be wrong to serve another viewer from cache.
    //
    // Primed, not returned: the component reads both out of the query cache,
    // and returning them here would serialize the venue into the SSR payload
    // a second time alongside the dehydrated queries.
    const [profile, read] = await Promise.all([
      // fetchQuery, not ensureQueryData: `known: false` is a 404, and a 404
      // never mounts the component that would refresh this entry, so a value
      // handed back stale is a 404 that outlives its own staleTime — a venue
      // whose first event lands a moment after someone guessed its URL would
      // keep 404-ing on client navigation. fetchQuery still answers from cache
      // inside staleTime; past it, it awaits the refetch instead of returning
      // the stale answer and revalidating behind the render.
      context.queryClient.fetchQuery(venueProfileQuery(params.did)),
      // Viewer state is decoration on a venue this app knows, so its failure
      // must not take the public page down — but the failure is kept, not
      // flattened to SIGNED_OUT, because on an unknown venue `isOwner` is
      // load-bearing (see below).
      fetchVenueViewer({ data: ref }).then(
        (viewer) => ({ viewer, failure: null }),
        (failure: unknown) => ({ viewer: SIGNED_OUT, failure }),
      ),
      context.queryClient.ensureInfiniteQueryData(
        venueEventsInfiniteQuery(params.did),
      ),
    ])
    // Unknown means the DID neither published events we indexed nor claimed a
    // presence — not a venue this app knows. The one caller allowed past that
    // is the venue account itself, or an event-less venue would 404 before
    // its owner could ever reach the claim form.
    if (!profile.known) {
      // A failed viewer read is not "not the owner": swallowing it here would
      // 404 a venue owner out of their own claim form over a session-store
      // blip, with no way to tell that from a genuine stranger. Surface the
      // real failure instead — on a known venue the same failure stays
      // swallowed, which is where the decoration argument actually holds.
      if (read.failure !== null) throw read.failure
      if (!read.viewer.isOwner) throw notFound()
    }
    return { viewer: read.viewer }
  },
  component: VenuePage,
  // Still awaited, where the feed routes stopped (VEN-996): this loader
  // decides whether the page is a venue at all — `known: false` with a viewer
  // who isn't the owner is a notFound(), and an unknown venue's `isOwner` read
  // is what keeps an owner out of a 404 on their own claim form. Streaming it
  // would flush a venue page and a 200 before any of that was settled. So the
  // wait stays, and the click is acknowledged by a skeleton instead.
  pendingComponent: VenuePending,
})

// A wrapper rather than the skeleton itself: the stand-in has to be shaped to
// the viewer's Images setting, and a route's pendingComponent takes no props.
function VenuePending() {
  const { view } = useFeedView()
  return <VenueSkeleton view={view} />
}

function VenuePage() {
  const t = useTranslate()
  const { did } = Route.useParams()
  const { viewer } = Route.useLoaderData()
  // The session, not `viewer.isOwner`: the cards ask whose repo the record is
  // in, which is the same question on every surface.
  const viewerDid = useLoaderData({ from: rootRouteId })?.did ?? null
  // The loader already awaited this query, so it is a cache read, not a fetch.
  const page = useSuspenseQuery(venueProfileQuery(did)).data
  // Non-suspense on purpose: a failed fetchNextPage must degrade to an inline
  // retry instead of rethrowing and unmounting the pages already rendered.
  const { data, error, fetchNextPage, hasNextPage, isFetchingNextPage } =
    useInfiniteQuery(venueEventsInfiniteQuery(did))
  const pages = useMemo(() => data?.pages ?? [], [data])
  // Dedupe across pages as defense in depth (see dedupeByUri).
  const events = useMemo(
    () => dedupeByUri(pages.flatMap((p) => p.events)),
    [pages],
  )
  // Across all pages, not just the ones loaded — what the follow gate and the
  // empty state are actually asking about.
  const matched = pages[0]?.matched ?? 0

  const timeZone = useViewerTimeZone()
  // The public half refuses to resolve a DID this app does not know, so on an
  // unknown venue — where only its owner gets this far — the identity comes
  // from the viewer's own session instead (see VenuePageViewer.ownerProfile).
  const profile = page.profile ?? viewer.ownerProfile
  const title = venueTitle(did, page.presence, profile, page.eventVenueName)
  const about = page.presence?.description ?? profile?.description
  // What the venue declared about itself outranks what its events imply —
  // the venueTitle rule, applied to the site link. The derived halves exist
  // precisely for the venues that never claimed a page here (VEN-1075): a
  // sidecar-backed publisher links and locates every event, so the site and
  // the address are knowable with no claim at all. Absent data simply
  // doesn't render.
  const link = safeHref(page.presence?.url) ?? page.eventVenueSite
  const address = page.eventVenueAddress
  // Through the event page's own address machinery, so the venue header's
  // map target (coordinate agreement included) cannot drift from what an
  // event's address block would link.
  const addressTarget = address
    ? (addressLines([address])[0]?.map ?? null)
    : null
  // The clock the sections were bucketed against, kept for the agenda's year
  // suffixes.
  const { sections, now } = useMemo(() => {
    const clock = new Date()
    return { sections: whenSections(events, clock, timeZone), now: clock }
  }, [events, timeZone])
  const { view } = useFeedView()
  // The venue's claimed name on its own events, whichever shape they draw in —
  // the tick the For You feed's cards and rows both buy from it.
  const claimedNames = useMemo(
    () => new Map([[did, page.presence ? (page.presence.name ?? null) : null]]),
    [did, page.presence],
  )

  return (
    <div className="flex flex-col gap-8 py-4">
      <div>
        <Link
          to="/events"
          className="inline-flex items-center gap-2 text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground transition hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" aria-hidden />
          {t('venue.allEvents')}
        </Link>
      </div>

      <header className="flex flex-col gap-4">
        <div className="flex items-center gap-4">
          {profile?.avatar ? (
            <img
              src={profile.avatar}
              alt=""
              width={80}
              height={80}
              decoding="async"
              className="size-20 rounded-full object-cover ring-1 ring-border"
            />
          ) : null}
          <div className="flex min-w-0 flex-col gap-1">
            {/* As on the event page: display type plus <main>'s clip turns a
                long unbroken name into a cut-off one. */}
            <h1 className="font-display text-4xl font-bold leading-tight tracking-tight wrap-anywhere sm:text-5xl">
              {title}
            </h1>
            {/* A handle is a domain, and nothing breaks at its dots. The
                bare DID left this header for the frame's sake (VEN-1075):
                it is the page's own URL, not a line the design prints. */}
            {profile?.handle ? (
              <p className="text-sm wrap-anywhere text-muted-foreground">
                @{profile.handle}
              </p>
            ) : null}
            {/* The frame's one meta line under the name: the address, then
                the site (VEN-1075). Each renders only when known — see the
                derivation notes above. */}
            {address || link ? (
              <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                {address ? (
                  <MapPlaceLink
                    name={addressRows(address).join(', ')}
                    target={addressTarget}
                  />
                ) : null}
                {link ? (
                  <a
                    href={link}
                    target="_blank"
                    rel="noreferrer"
                    className={EXTERNAL_LINK_CLASS}
                  >
                    <ExternalLink
                      className={EXTERNAL_LINK_ICON_CLASS}
                      aria-hidden
                    />
                    {siteLabel(link)}
                  </a>
                ) : null}
              </p>
            ) : null}
          </div>
        </div>
        {about ? <Markdown source={about} className="max-w-2xl" /> : null}
        {/* submitFollow rejects DIDs with no events and no presence, so the
            owner-only pre-claim page hides the button instead of offering a
            follow that can only fail. */}
        {matched > 0 || page.presence ? (
          <FollowVenueButton
            key={`follow-${did}`}
            did={did}
            signedIn={viewer.signedIn}
            initialFollowing={viewer.following}
          />
        ) : null}
        {viewer.isOwner ? (
          <VenueClaimForm
            key={`claim-${did}`}
            did={did}
            initialPresence={page.presence}
          />
        ) : null}
      </header>

      {/* The Location Page frame's two tracks (VEN-1075): the event feed,
          then the News rail of the venue account's own posts. */}
      <div className={VENUE_COLUMNS}>
        <div className="min-w-0">
          {/* `!hasNextPage` as well as the count: a page whose payloads all
              vanished hydrates to zero events with more pages still to walk,
              and "no events from this venue" is the wrong thing to say while
              the next one is in flight. */}
          {events.length === 0 && !hasNextPage ? (
            <div className={FEED_EMPTY_PANEL}>
              <p>{t('venue.noEvents')}</p>
            </div>
          ) : (
            <FeedBody
              view={view}
              sections={sections}
              timeZone={timeZone}
              now={now}
              gridClassName={VENUE_FEED_GRID}
              claimedNames={claimedNames}
              viewerDid={viewerDid}
              renderItem={(event) => (
                <EventCard
                  event={event}
                  timeZone={timeZone}
                  claimedName={
                    page.presence ? (page.presence.name ?? null) : undefined
                  }
                  viewerDid={viewerDid}
                />
              )}
            />
          )}
        </div>

        <aside className="min-w-0">
          <VenueNews did={did} name={title} avatar={profile?.avatar} />
        </aside>
      </div>

      {/* Below the two tracks rather than inside the feed's: stacked under
          lg the rail follows the feed, and a pager between them would keep
          appending pages under the reader's thumb — a rail the layout
          stacks "so it stays reachable on a phone" that sits past an
          infinite scroll is never reached. The sentinel's 600px rootMargin
          still fires well before the grid's bottom edge on desktop, where
          the feed track is almost always the taller one.

          No `events.length > 0` guard on `failed`: InfinitePager already
          requires a next page before offering Retry, and a window whose
          payloads all vanished renders zero events with pages still to
          walk — exactly where a failure must leave a way forward rather
          than an empty screen. */}
      <InfinitePager
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        failed={Boolean(error)}
        fetchNextPage={fetchNextPage}
      />
    </div>
  )
}
