import {
  Link,
  createFileRoute,
  redirect,
  rootRouteId,
  useLoaderData,
  useNavigate,
  useRouter,
} from '@tanstack/react-router'
import {
  useInfiniteQuery,
  useQuery,
  useSuspenseQuery,
} from '@tanstack/react-query'
import { Suspense, useCallback, useMemo, useRef, useState } from 'react'
import { BookmarkIcon, UserCheckIcon, UsersIcon } from 'lucide-react'
import { ActivityAside } from '#/components/activity-column'
import { DiscoveryRail } from '#/components/discovery-rail'
import { CalendarExport } from '#/components/calendar-export'
import { EventCard } from '#/components/event-card'
import { EventFilters } from '#/components/event-filters'
import { EventSections } from '#/components/event-sections'
import { InterestChips, WelcomeNudge } from '#/components/onboarding'
import { FeedColumnSkeleton, ForYouSkeleton } from '#/components/skeletons'
import { Button } from '#/components/ui/button'
import { whenSections } from '#/lib/display'
import { LANDING_COLUMNS, LANDING_FEED_GRID } from '#/lib/layout'
import { useViewerTimeZone } from '#/lib/use-viewer-timezone'
import { useHydrated } from '#/lib/use-hydrated'
import { useTrackedFilters } from '#/lib/analytics/use-tracked-filters'
import {
  carriesFilterParams,
  hasActiveFilters,
  toUrlFilters,
  toggleTag,
  urlFilterPatch,
} from '#/lib/events/filter'
import { forYouFilteredQuery, forYouQuery } from '#/lib/curation/queries'
import { scrubbedSearch } from '#/lib/events/location-params'
import { withStoredLocation } from '#/lib/events/location-selection'
import { readStoredLocation } from '#/lib/events/stored-location'
import { useLocatedFilters } from '#/lib/events/use-stored-location'
import { eventsInfiniteQuery } from '#/lib/events/queries'
import { activityQuery } from '#/lib/activity/queries'
import { useLandingRedirect } from '#/lib/onboarding/use-landing-redirect'
import { useActivityColumn } from '#/lib/activity/use-activity-column'
import type { ErrorComponentProps } from '@tanstack/react-router'
import type { ActivityPayload } from '#/lib/activity/types'
import { feedEmptyHint, feedScopeNote } from '#/lib/curation/feed'
import type { FeedEvent, FeedReason } from '#/lib/curation/feed'
import type { FeedPayload } from '#/lib/curation/functions'
import type { EventFilters as Filters } from '#/lib/events/types'

export const Route = createFileRoute('/')({
  // For You is the landing page, for everyone: signed in it is the personal
  // feed, signed out the hero beside the public activity column. No cookie
  // read decides that any more (VEN-975) — the page answers both.
  //
  // Filters are URL params here as on /events, answered from the viewer's own
  // feed. A signed-out viewer has no feed, so a filtered URL carries on to
  // /events.
  validateSearch: toUrlFilters,
  loaderDeps: ({ search }) => search,
  // Two redirects live here, and a legacy link can want both — so the
  // location comes off as a *value* first and whichever redirect fires
  // carries the stripped search, rather than one of them bouncing off the
  // other (VEN-1085).
  //
  //  - A filtered `/` for a signed-out viewer forwards to All Events, the
  //    only feed that can answer it (`/` was All Events until VEN-975, and
  //    links outlive the move). The viewer is in context since the session
  //    moved into root beforeLoad (VEN-1047 follow-up). Params that aren't
  //    filters (`?utm_source=`) ride along, which is what the whole search
  //    object is passed for.
  //
  //    A legacy link whose only filter *was* the location counts as asking
  //    for the feed too, even though the coordinates do not survive the hop:
  //    it was written to point at a list of events, and the signed-out `/` is
  //    a hero with no list on it.
  //  - Anything else carrying a location is scrubbed in place.
  //
  // Both redirects `replace`, and so does the one the failed session read
  // takes: every URL that reaches one of them is a URL this route will not
  // display, so a history entry for it is a Back that bounces straight
  // forward again — with, on a legacy link, the coordinates back in the
  // address bar on the way through.
  beforeLoad: async ({ context, location }) => {
    const scrubbed = scrubbedSearch(location.search)
    // /events and /map scrub before their session read; this one cannot,
    // because *where* a located legacy link goes depends on whether anyone is
    // signed in. That leaves one way out of here that reaches neither
    // redirect — the read failing — and it would render the error component
    // on the URL exactly as it arrived, coordinates and all.
    //
    // So a located link that cannot be told whose feed to answer with goes
    // where it goes for a viewer we cannot identify: All Events, which
    // answers it for anyone. Not the scrubbed `/`, which would be a quieter
    // bug than the one it fixes — stripping the coordinates takes the link's
    // only evidence that it asked for a *list* with it, and the retry would
    // land on the hero instead. That route never awaits the session and
    // carries its own boundary, so a read still failing there is a feed with
    // a signed-out header, not an error page.
    const user = await context.userPromise.catch((error: unknown) => {
      if (scrubbed === null) throw error
      throw redirect({ to: '/events', search: scrubbed, replace: true })
    })
    const askedForAFeed =
      scrubbed !== null || carriesFilterParams(location.search)
    if (user === null && askedForAFeed) {
      throw redirect({
        to: '/events',
        search: scrubbed ?? location.search,
        replace: true,
      })
    }
    if (scrubbed !== null) {
      throw redirect({ to: '/', search: scrubbed, replace: true })
    }
    return { user }
  },
  // Primed, not returned: the component reads this out of the query cache, so
  // the hover that preloads this route and the click that follows it are one
  // fetch, and coming back to the tab paints from cache (see forYouQuery).
  // Returning it here would serialize the payload into the SSR response a
  // second time alongside the dehydrated query.
  //
  // Not awaited, since VEN-996: SignedInColumns suspends on the same entry
  // under its own boundary, so the shell and the two-column frame flush with
  // the skeleton in them and router-ssr-query streams the feed in behind
  // them. Signed in that keeps the heaviest read the document is made of off
  // first byte; signed out nothing is fetched at all (VEN-978) — the hero
  // needs no payload, the public feed under it reads after mount, and the
  // activity column beside it is `hidden lg:block` *and* gated on a
  // preference read after mount, so the SSR pass emits an empty aside
  // whatever the loader does.
  //
  // prefetchQuery rather than ensureQueryData or fetchQuery: it consults the
  // staleTime and the invalidation ensureQueryData would ignore — a save must
  // not paint the pre-write feed, and the answers forYouQuery refuses to keep
  // must not stick (see forYouQuery) — while still joining a hover's fetch
  // already in flight, so the preload is one read with the click after it.
  // The result and the rejection are dropped on purpose: the read that
  // renders is SignedInColumns', and it surfaces to ForYouError.
  //
  // The filtered entry is primed beside the unfiltered one — the bar, the
  // topics and the columns read the whole feed while the list reads the
  // filtered slice — under the located filters, which is the entry the list
  // suspends on: the stored selection is read from the request's cookie here
  // and from document.cookie in the component, so the two agree and a return
  // visit's first document streams the feed it will actually show
  // (VEN-1085).
  loader: ({ context, deps }) => {
    const viewerDid = context.user?.did ?? null
    if (viewerDid === null) return
    void context.queryClient.prefetchQuery(forYouQuery(viewerDid))
    const filters = withStoredLocation(deps, readStoredLocation())
    if (hasActiveFilters(filters)) {
      void context.queryClient.prefetchQuery(
        forYouFilteredQuery(viewerDid, filters),
      )
    }
  },
  component: ForYou,
  // Reached while this route's own component chunk downloads — the loader
  // doesn't wait for the payload. Nothing on the signed-out half of this page
  // holds the document, so the feed is the only thing that can be waiting and
  // its skeleton is the right guess.
  pendingComponent: ForYouPending,
  errorComponent: ForYouError,
})

// The skeleton, told which page it is standing in for. The rail's track is
// drawn differently for a viewer with a feed (VEN-1076), and whichever of the
// two halves below renders next paints its own stand-in for that column — so
// guessing here would be a jump between two placeholders.
//
// Off the root match, like ForYou itself: the session is resolved before any
// child match is, so it is in hand while this one is still pending. Optional
// chained, so the worst a missing match could do is read as signed out.
function ForYouPending() {
  const viewerDid = useLoaderData({ from: rootRouteId })?.did ?? null
  return <ForYouSkeleton follows={viewerDid !== null} />
}

// A rejected fetchForYou (the round trip itself failing — the payload's own
// failures come back as `degraded` and render in place) would otherwise hit
// the router's default error box on the landing page: there is no root
// boundary above this. /events keeps its own for the same reason.
function ForYouError({ reset }: ErrorComponentProps) {
  const router = useRouter()
  return (
    <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
      <p>Your feed couldn’t be loaded right now.</p>
      <Button
        variant="outline"
        className="mt-4"
        onClick={() => {
          void router.invalidate()
          reset()
        }}
      >
        Try again
      </Button>
    </div>
  )
}

// Two components under one route, split on the viewer rather than branching
// inside one: only the signed-in half has a payload the document is made of,
// and a single component calling useSuspenseQuery would put that read back on
// the SSR path for the signed-out visitor whatever the loader did (VEN-978).
// Nothing else in here reads the session, so the branch is the first and only
// hook-relevant decision.
function ForYou() {
  const viewerDid = useLoaderData({ from: rootRouteId })?.did ?? null
  return viewerDid === null ? (
    <SignedOutLanding />
  ) : (
    <SignedInForYou viewerDid={viewerDid} />
  )
}

// The boundary the loader's read lands in. Its fallback is laid out on the
// same grid as the thing it replaces, so the columns beside it do not move
// when the feed arrives.
//
// The filter bar is outside it, as on /map and /events: a suspended boundary
// hides its subtree and drops the caret out of the search box. It used to read
// the same entry the columns suspend on, through a non-suspense observer
// gated on hydration, to stock its facet pickers; with those gone (VEN-1081)
// it reads nothing at all and renders the same on both sides of hydration.
function SignedInForYou({ viewerDid }: { viewerDid: string }) {
  const search = Route.useSearch()
  // What this feed is read under: these filters, searched where the stored
  // selection says (VEN-1085). A location picked in the header arrives as a
  // store change rather than a navigation — see useLocatedFilters.
  const filters = useLocatedFilters(search)
  const navigate = useNavigate({ from: Route.fullPath })
  // Only the URL's half of a patch reaches the URL (VEN-1085): a patch of the
  // location alone — the summary line's Clear location — has already changed
  // the filters by writing the store, and navigating for it would be a round
  // trip to the same address.
  //
  // `prev` goes through the same sieve, because it is not the validated
  // search: the router hands over the raw params merged with the validated
  // ones, so a geo param that reached this URL some other way would be
  // re-emitted by the next thing the viewer typed. Everything else survives,
  // `?utm_source=` included.
  const navigateApply = useCallback(
    (patch: Partial<Filters>) => {
      const urlHalf = urlFilterPatch(patch)
      if (Object.keys(urlHalf).length === 0) return
      void navigate({
        search: (prev: Filters): Filters => ({
          ...urlFilterPatch(prev),
          ...urlHalf,
        }),
      })
    },
    [navigate],
  )
  // On the located filters, not the raw search: an `events filtered` event
  // reports where as well as what, and the location is no longer in the URL
  // this navigate patches.
  const { apply } = useTrackedFilters(filters, navigateApply)
  const [typing, setTyping] = useState(false)
  // The bar reads nothing from the feed since VEN-1081: it used to take this
  // feed's tags and artists as its pickers' options, behind a hydration gate
  // so server and first client render agreed. The tags are still offered —
  // by the rail's tag cloud below, off the same payload — but as a cloud
  // rather than a dropdown, and the search box covers both without options.
  return (
    <div className="flex flex-col gap-8">
      <EventFilters
        search={filters}
        onApply={apply}
        onTypingChange={setTyping}
      />
      <InterestChips tag={search.tag} onApply={apply} />
      <Suspense fallback={<ForYouSkeleton follows />}>
        <SignedInColumns
          viewerDid={viewerDid}
          search={filters}
          typing={typing}
          onApply={apply}
        />
      </Suspense>
    </div>
  )
}

function SignedInColumns({
  viewerDid,
  search,
  typing,
  onApply,
}: {
  viewerDid: string
  search: Filters
  typing: boolean
  onApply: (patch: Partial<Filters>) => void
}) {
  // Suspends while the loader's read is in flight — which on a cold document
  // is always, since the loader no longer awaits it (VEN-996). Inside the
  // query's window this is still a cache read and paints at once.
  const { data } = useSuspenseQuery(forYouQuery(viewerDid))
  const timeZone = useViewerTimeZone()
  const { feed, stale: reading } = useShownFeed(viewerDid, search, data.feed)
  // A search on its way, whether still in the debounce or already reading.
  const stale = reading || typing
  // Still by payload, not by the DID above: forYouQuery can answer signed-out
  // under a signed-in key when session restore degrades (it refuses to *cache*
  // that, not to return it), and the page must then say what it actually knows.
  const signedOut = feed?.signedIn === false
  // The landing gate (VEN-1064). Off the unfiltered payload, which is what
  // the viewer's own setup is a property of, and switched off wherever the
  // answer would be a guess: a degraded feed carries no follow list, and a
  // payload that came back signed-out is not this viewer's. Filters in force
  // call it off entirely — those are search parameters, and a shared link has
  // to land on what it points at. A stored location is among them, as the
  // location restored onto the URL was before it (VEN-1085): a viewer who has
  // already told the app where to search has answered the question /welcome's
  // region step would ask them.
  //
  // Only /welcome is reachable from here: the gate's other destination is for
  // a viewer with no feed, and this half of the page is the feed. A payload
  // that came back signed-out is the one case that could look like one, and
  // `enabled` already covers it — see below.
  useLandingRedirect({
    signedIn: true,
    followedDids: data.feed.followedDids,
    prefs: data.prefs,
    enabled: !signedOut && !data.feed.degraded && !hasActiveFilters(search),
  })
  // Off the unfiltered entry, so filtering by a tag doesn't take the others
  // away, and the way out of it, with the cards it hid.
  const topics = {
    tags: data.topics,
    activeTags: search.tag ?? [],
    onToggle: (tag: string) => onApply({ tag: toggleTag(search.tag, tag) }),
  }
  let feedColumn = <FeedColumnSkeleton />
  if (signedOut) {
    feedColumn = <PublicFeedColumn timeZone={timeZone} />
  } else if (feed && !stale) {
    feedColumn = <YourFeed payload={feed} search={search} />
  }
  return (
    <div className="flex flex-col gap-8">
      {signedOut ? <SignedOutHero /> : null}
      {feed && !signedOut ? (
        <FeedPreamble
          itemCount={feed.items.length}
          friendsDegraded={feed.friendsDegraded}
          search={search}
          stale={stale}
        />
      ) : null}
      <div className={LANDING_COLUMNS}>
        {feedColumn}
        <ActivityColumn payload={data.activity} timeZone={timeZone} />
        {/* The third column (VEN-1032). Handed the feed's follow list so a
            venue the feed is already composed out of is not offered here as
            a suggestion; it fetches everything else for itself. */}
        <DiscoveryRail
          viewerDid={viewerDid}
          followedDids={data.feed.followedDids}
          topics={signedOut ? undefined : topics}
        />
      </div>
    </div>
  )
}

// What is about the feed as a whole. Above the grid rather than in the feed's
// column, so "Today" lines up with the other two columns' titles.
function FeedPreamble({
  itemCount,
  friendsDegraded,
  search,
  stale,
}: {
  itemCount: number
  friendsDegraded: boolean
  search: Filters
  stale: boolean
}) {
  const filtered = hasActiveFilters(search)
  let note = feedScopeNote(friendsDegraded)
  if (stale) note = 'Searching your feed…'
  else if (filtered) note = filteredFeedNote(itemCount)
  return (
    <>
      {/* For You is the landing page, so the onboarding entry point must be
          reachable from here, not only from All Events. */}
      {filtered ? null : <WelcomeNudge />}
      {/* Stays mounted while empty: a live region has to exist before the
          text it announces does. */}
      <p
        className="text-sm text-muted-foreground empty:hidden"
        aria-live="polite"
      >
        {note}
      </p>
    </>
  )
}

// What the feed column shows for these filters. Not suspending, so the columns
// beside it stay put while a search reads; the caller swaps just the feed column
// for its skeleton while `stale`. The last shown feed is kept for the payload
// fields the page reads around that column (who is signed in, the preamble).
// Undefined only on a filtered document's first paint, where nothing has been
// shown yet.
//
// Gated on hydration because the server rendered without this entry, whatever has
// streamed into the cache since.
function useShownFeed(
  viewerDid: string,
  search: Filters,
  unfiltered: FeedPayload,
): { feed: FeedPayload | undefined; stale: boolean } {
  const filtered = hasActiveFilters(search)
  const hydrated = useHydrated()
  const { data, isError } = useQuery({
    ...forYouFilteredQuery(viewerDid, search),
    enabled: filtered,
  })
  const failed: FeedPayload | undefined =
    isError && data === undefined
      ? { ...unfiltered, items: [], degraded: true }
      : undefined
  const read = hydrated ? (data ?? failed) : undefined
  const current = filtered ? read : unfiltered
  const shown = useRef(current)
  if (current) shown.current = current
  return { feed: shown.current, stale: current === undefined }
}

// Nothing awaited: the hero is static, and the columns under it fetch their own
// payloads after mount. This is the whole signed-out document.
function SignedOutLanding() {
  const timeZone = useViewerTimeZone()
  // The landing gate (VEN-1064). Signed out it is localStorage alone, so
  // there is nothing to wait for and nothing to switch it off for: a filtered
  // `/` never reaches this component — the loader forwards it to /events,
  // which is the only feed that can answer one without a viewer.
  //
  // Both of its answers land here, and between them they are most of this
  // page's audience (VEN-1087): a visitor with nothing set up goes to
  // /welcome, one who has been through it goes to the listing. What is left on
  // the hero is a viewer part-way through setup, with the nudge that is their
  // way back into it.
  //
  // A signed-in viewer whose session read degraded reaches this component too
  // — getCurrentUser answers an unreachable store with null, so they are
  // signed out as far as every page is concerned — and is bounced like anyone
  // else. Nothing here can tell that apart from a viewer who simply has no
  // account, and the listing is no worse an answer for them than the hero was:
  // the repair is the header's Sign in, which rides every page. (The degraded
  // *payload* is a different case and does have a signal; SignedInColumns
  // switches the gate off for it.)
  useLandingRedirect({ signedIn: false })
  return (
    <div className="flex flex-col gap-8">
      <SignedOutHero />
      <div className={LANDING_COLUMNS}>
        <PublicFeedColumn timeZone={timeZone} />
        <PublicActivityColumn timeZone={timeZone} />
        {/* Public: the packs and the tag facet are the index's own, and a
            first-time visitor is exactly who the suggestions are for. No
            viewer, so nothing to subtract *and* nobody to follow with — the
            rows link to the venues instead of offering a write that would be
            refused. No feed either, so the rail falls back to its own
            hoisted empty follow list. */}
        <DiscoveryRail viewerDid={null} />
      </div>
    </div>
  )
}

// /events' first page: the same entry, so going on to All Events paints from it.
const NO_FILTERS: Filters = {}

// The feed column for a viewer with no feed. Not suspending and not primed by the
// loader, so like the columns beside it this is a read after mount, off the
// document's first byte. Unlike the activity column it is on screen at every
// width, so a phone pays for it too.
function PublicFeedColumn({ timeZone }: { timeZone: string }) {
  const { data, isPending } = useInfiniteQuery(eventsInfiniteQuery(NO_FILTERS))
  const events = data?.pages[0]?.events
  const sections = useMemo(
    () => (events ? whenSections(events, new Date(), timeZone) : []),
    [events, timeZone],
  )
  if (isPending) return <FeedColumnSkeleton />
  if (sections.length === 0) {
    return (
      <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
        <p>
          {data
            ? 'No upcoming events yet.'
            : 'Events couldn’t be loaded right now.'}
        </p>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-8">
      <EventSections
        sections={sections}
        timeZone={timeZone}
        gridClassName={LANDING_FEED_GRID}
      />
      <Link to="/events" className="text-sm font-semibold hover:underline">
        See all events
      </Link>
    </div>
  )
}

// Signed in: the payload arrived with the feed, in fetchForYou's one round
// trip.
function ActivityColumn({
  payload,
  timeZone,
}: {
  payload: ActivityPayload
  timeZone: string
}) {
  return <ActivityAside payload={payload} timeZone={timeZone} />
}

// Signed out: the column asks for itself, through the shared state machine
// (see useActivityColumn — the viewport gate, the latch and the degrade fold
// live there now, shared with the event page's account column).
//
// Through activityQuery rather than forYouQuery, which answers both columns
// elsewhere on this page: an ActivityPayload is the whole of what this column
// wants, and signed out that is exactly what fetchForYou returns too — its
// feed half is empty by construction (`items: signedIn ? composeFeed(…) : []`)
// — so the two reads do the same work, and the one keyed `activity` is the
// honest name for it. The entry is shared with /activity, which is worth
// little in practice: the bottom nav that links there is `lg:hidden`, so
// outside a typed URL or a resize across the breakpoint, the two regimes
// never overlap. Keying it `for-you` would be a second entry holding the same
// bytes for no reason, not a saving lost.
function PublicActivityColumn({ timeZone }: { timeZone: string }) {
  const column = useActivityColumn(activityQuery(null))
  return (
    <ActivityAside
      payload={column.payload}
      pending={column.pending}
      status={column.status}
      timeZone={timeZone}
    />
  )
}

function YourFeed({
  payload,
  search,
}: {
  payload: FeedPayload
  search: Filters
}) {
  const filtered = hasActiveFilters(search)
  const { did, items, degraded, friendsDegraded } = payload

  // Reason badges render per card, so grouping works on the bare events and
  // the reasons are joined back by uri.
  const reasonsByUri = useMemo(
    () => new Map(items.map((i: FeedEvent) => [i.event.uri, i.reasons])),
    [items],
  )
  const claimed = useMemo(
    () => new Map(payload.claimedVenues.map((v) => [v.did, v.name])),
    [payload.claimedVenues],
  )
  // `payload.followedDids` is still read on this page — the discovery rail
  // takes it so it does not suggest a venue the feed already follows — but
  // no longer here: the cards dropped their FOLLOW pill in VEN-1055, and
  // with it the only follow a viewer could make without leaving For You. The
  // patch-the-cached-payload dance that kept a pill's state across a remount
  // went with it; the rail still does it for its own control.
  const timeZone = useViewerTimeZone()
  const sections = useMemo(
    () =>
      whenSections(
        items.map((i: FeedEvent) => i.event),
        new Date(),
        timeZone,
      ),
    [items, timeZone],
  )

  return (
    <div className="flex flex-col gap-8">
      {degraded ? (
        <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
          <p>Your feed couldn’t be loaded right now.</p>
          <p className="mt-1 text-sm">Refresh to try again.</p>
        </div>
      ) : items.length === 0 && filtered ? (
        <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
          <p>No events in your feed match these filters.</p>
          <p className="mt-1 text-sm">
            Try the same search across{' '}
            <Link
              to="/events"
              search={search}
              className="underline underline-offset-4"
            >
              all events
            </Link>
            .
          </p>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
          <p>Nothing here yet.</p>
          <p className="mt-1 text-sm">
            Save an event or follow a venue from any{' '}
            <Link to="/events" className="underline underline-offset-4">
              event page
            </Link>{' '}
            to build your feed{feedEmptyHint(friendsDegraded)}.
          </p>
        </div>
      ) : (
        <EventSections
          sections={sections}
          timeZone={timeZone}
          // Two across, not EVENT_GRID's three: this grid sits in one track
          // of a three-column page. See LANDING_FEED_GRID.
          gridClassName={LANDING_FEED_GRID}
          headingAside={
            did ? <CalendarExport did={did} compact rss /> : undefined
          }
          renderItem={(event) => (
            <div className="flex flex-col gap-1.5">
              <EventCard
                event={event}
                timeZone={timeZone}
                claimedName={
                  claimed.has(event.did)
                    ? (claimed.get(event.did) ?? null)
                    : undefined
                }
                tagFeed="/"
              />
              <FeedReasons reasons={reasonsByUri.get(event.uri) ?? []} />
            </div>
          )}
        />
      )}
    </div>
  )
}

function filteredFeedNote(count: number): string {
  if (count === 0) return 'Filtering your feed.'
  return count === 1
    ? '1 event in your feed matches these filters.'
    : `${count} events in your feed match these filters.`
}

// Signed-out hero per the For You frame, across all three columns. It needs no
// payload, which keeps the heaviest read in the app off the front door's SSR
// path (VEN-978): the columns under it are public and fetch for themselves after
// mount instead of being awaited here.
//
// The nudge rides above the hero rather than only on the signed-in feed:
// this is the page a first-time visitor lands on now, and onboarding is
// exactly what it offers them — it worked signed out all along (the picks
// go to the device, and /welcome finishes into the filtered All Events
// feed), so hiding it here would leave it reachable only from a tab they
// have no reason to open first.
function SignedOutHero() {
  return (
    <div className="flex flex-col gap-6">
      <WelcomeNudge />
      <section className="flex flex-col items-start gap-4 py-8">
        {/* 40/48 with no tracking is the design's `text-2XL` step exactly;
            `tracking-tight` was a carry-over from the dark theme and pulls
            this headline in tighter than the frames set it. The smaller
            step below `sm` has no frame of its own — 40px over two lines
            is the widest this gets before the sidebar drops away. */}
        <h1 className="font-display text-3xl font-bold leading-tight sm:text-hero">
          Find and share events with your friends.
        </h1>
        <p className="text-muted-foreground">
          Login with an existing Bluesky, Venue or other ATproto account or
          create a new account for tailored feeds, calendar subscriptions and
          event reminders.
        </p>
        <Button asChild>
          <Link to="/login" search={{ returnTo: '/' }}>
            Sign in
          </Link>
        </Button>
      </section>
    </div>
  )
}

function FeedReasons({ reasons }: { reasons: FeedReason[] }) {
  if (reasons.length === 0) return null
  return (
    <div className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
      {reasons.includes('saved') ? (
        <span className="inline-flex items-center gap-1">
          <BookmarkIcon className="size-3 fill-current" aria-hidden />
          Saved
        </span>
      ) : null}
      {reasons.includes('following') ? (
        <span className="inline-flex items-center gap-1">
          <UserCheckIcon className="size-3" aria-hidden />
          Following
        </span>
      ) : null}
      {/* Why a friend's activity put this card here (VEN-1017). "Friends"
          rather than "Friends going": the reason covers interest and posts
          too, and the activity column beside it is where the badge's detail
          — who, and which of the three — actually lives. */}
      {reasons.includes('friends') ? (
        <span className="inline-flex items-center gap-1">
          <UsersIcon className="size-3" aria-hidden />
          Friends
        </span>
      ) : null}
    </div>
  )
}
