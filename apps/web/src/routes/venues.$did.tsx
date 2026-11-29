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
import { fetchVenueViewer } from '#/lib/venues/api'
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
    // Junk params must 404, not crash on the validator's throw.
    if (!isDid(params.did)) throw notFound()
    const ref = { did: params.did }
    // Never awaited: a slow appview read must not sit between the click and the page.
    void context.queryClient.prefetchQuery(venueNewsQuery(params.did))
    // Viewer state stays out of the shared cache: it is per-session.
    const [profile, read] = await Promise.all([
      // fetchQuery, not ensureQueryData: a 404 never mounts the component that would
      // refresh the entry, so a stale `known: false` would outlive its staleTime.
      context.queryClient.fetchQuery(venueProfileQuery(params.did)),
      // Failure kept, not flattened to signed-out: `isOwner` matters on an unknown venue.
      fetchVenueViewer(ref).then(
        (viewer) => ({ viewer, failure: null }),
        (failure: unknown) => ({ viewer: SIGNED_OUT, failure }),
      ),
      context.queryClient.ensureInfiniteQueryData(
        venueEventsInfiniteQuery(params.did),
      ),
    ])
    // Only the venue's own account gets past an unknown DID, so an event-less owner
    // can reach the claim form.
    if (!profile.known) {
      // A failed viewer read isn't "not the owner": surface it rather than 404.
      if (read.failure !== null) throw read.failure
      if (!read.viewer.isOwner) throw notFound()
    }
    return { viewer: read.viewer }
  },
  component: VenuePage,
  // Still awaited, unlike the feed routes: the loader decides notFound(), and
  // streaming would flush a 200 first.
  pendingComponent: VenuePending,
})

// pendingComponent takes no props; the skeleton needs the Images setting.
function VenuePending() {
  const { view } = useFeedView()
  return <VenueSkeleton view={view} />
}

function VenuePage() {
  const t = useTranslate()
  const { did } = Route.useParams()
  const { viewer } = Route.useLoaderData()
  // The session, not `viewer.isOwner`: the cards ask whose repo the record is in.
  const viewerDid = useLoaderData({ from: rootRouteId })?.did ?? null
  const page = useSuspenseQuery(venueProfileQuery(did)).data
  // Non-suspense: a failed fetchNextPage degrades to an inline retry.
  const { data, error, fetchNextPage, hasNextPage, isFetchingNextPage } =
    useInfiniteQuery(venueEventsInfiniteQuery(did))
  const pages = useMemo(() => data?.pages ?? [], [data])
  const events = useMemo(
    () => dedupeByUri(pages.flatMap((p) => p.events)),
    [pages],
  )
  // Across all pages, not just the ones loaded.
  const matched = pages[0]?.matched ?? 0

  const timeZone = useViewerTimeZone()
  // The public half refuses unknown DIDs, so for the owner on an unknown venue
  // the identity comes from their own session.
  const profile = page.profile ?? viewer.ownerProfile
  const title = venueTitle(did, page.presence, profile, page.eventVenueName)
  const about = page.presence?.description ?? profile?.description
  // What the venue declared outranks what its events imply.
  const link = safeHref(page.presence?.url) ?? page.eventVenueSite
  const address = page.eventVenueAddress
  // The event page's address machinery, so the two map targets can't drift.
  const addressTarget = address
    ? (addressLines([address])[0]?.map ?? null)
    : null
  const { sections, now } = useMemo(() => {
    const clock = new Date()
    return { sections: whenSections(events, clock, timeZone), now: clock }
  }, [events, timeZone])
  const { view } = useFeedView()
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
            {/* Long unbroken names would be clipped by <main>. */}
            <h1 className="font-display text-4xl font-bold leading-tight tracking-tight wrap-anywhere sm:text-5xl">
              {title}
            </h1>
            {/* A handle is a domain, and nothing breaks at its dots. */}
            {profile?.handle ? (
              <p className="text-sm wrap-anywhere text-muted-foreground">
                @{profile.handle}
              </p>
            ) : null}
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
        {/* submitFollow rejects DIDs with no events and no presence. */}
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

      <div className={VENUE_COLUMNS}>
        <div className="min-w-0">
          {/* A page of vanished payloads isn't "no events" while more remain. */}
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

      {/* Below both tracks: under lg the rail stacks after the feed, and a pager
    between them would make it unreachable. No `events.length` guard on
    `failed`: an all-vanished window still needs a way forward. */}
      <InfinitePager
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        failed={Boolean(error)}
        fetchNextPage={fetchNextPage}
      />
    </div>
  )
}
