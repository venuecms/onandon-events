import {
  CatchBoundary,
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
  useSuspenseInfiniteQuery,
  useSuspenseQuery,
} from '@tanstack/react-query'
import { Suspense, useCallback, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { BookmarkIcon, UserCheckIcon, UsersIcon } from 'lucide-react'
import { ActivityAside } from '#/components/activity-column'
import { DiscoveryRail } from '#/components/discovery-rail'
import { CalendarExport } from '#/components/calendar-export'
import { EventCard } from '#/components/event-card'
import { EventFilters } from '#/components/event-filters'
import { EventSections } from '#/components/event-sections'
import {
  FollowNothingNote,
  InterestChips,
  WelcomeNudge,
} from '#/components/onboarding'
import { InfinitePager } from '#/components/infinite-pager'
import {
  EarlierSectionSkeleton,
  FeedColumnSkeleton,
  ForYouSkeleton,
} from '#/components/skeletons'
import { Button } from '#/components/ui/button'
import { isPastSection, whenSections } from '#/lib/display'
import type { WhenSection } from '#/lib/display'
import { useTranslate } from '#/lib/i18n/context'
import {
  EMPTY_PANEL,
  LANDING_COLUMNS,
  FEED_EMPTY_PANEL,
  LANDING_FEED_GRID,
} from '#/lib/layout'
import { useViewerTimeZone } from '#/lib/use-viewer-timezone'
import { useHydrated } from '#/lib/use-hydrated'
import { useTrackedFilters } from '#/lib/analytics/use-tracked-filters'
import {
  carriesFilterParams,
  hasActiveFilters,
  hasSearchFilters,
  toUrlFilters,
  toggleTag,
  urlFilterPatch,
} from '#/lib/events/filter'
import {
  forYouEarlierQuery,
  forYouFilteredQuery,
  forYouQuery,
} from '#/lib/curation/queries'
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
import {
  dedupeFeedEvents,
  feedEmptyHint,
  feedScopeNote,
  keepInUpcomingFeed,
} from '#/lib/curation/feed'
import type { FeedEvent, FeedReason } from '#/lib/curation/feed'
import type { Translator } from '#/lib/i18n/translate'
import type { FeedPayload } from '#/lib/curation/functions'
import type { CardEvent, EventFilters as Filters } from '#/lib/events/types'

export const Route = createFileRoute('/')({
  // For You is the landing page, for everyone: signed in the personal feed, signed
  // out the hero beside the public activity column. No cookie read decides that
  // any more (VEN-975).
  //
  // Filters are URL params here as on /events, answered from the viewer's own
  // feed. A signed-out viewer has no feed, so a filtered URL carries on to /events.
  validateSearch: toUrlFilters,
  loaderDeps: ({ search }) => search,
  // Two redirects live here, and a legacy link can want both — so the location
  // comes off as a *value* first and whichever redirect fires carries the stripped
  // search, rather than one of them bouncing off the other (VEN-1085).
  //
  //  - A filtered `/` for a signed-out viewer forwards to All Events, the only feed
  //    that can answer it (`/` was All Events until VEN-975, and links outlive the
  //    move). Params that aren't filters ride along, which is what the whole search
  //    object is passed for. A legacy link whose only filter *was* the location
  //    counts as asking for the feed too, even though the coordinates do not
  //    survive the hop: the signed-out `/` is a hero with no list on it.
  //  - Anything else carrying a location is scrubbed in place.
  //
  // All of them `replace`, including the one the failed session read takes: every
  // URL that reaches one is a URL this route will not display, so a history entry
  // for it is a Back that bounces straight forward again.
  beforeLoad: async ({ context, location }) => {
    const scrubbed = scrubbedSearch(location.search)
    // /events and /map scrub before their session read; this one cannot, because
    // *where* a located legacy link goes depends on whether anyone is signed in.
    // That leaves one way out of here that reaches neither redirect — the read
    // failing — which would render the error component on the URL exactly as it
    // arrived, coordinates and all.
    //
    // So it goes where it goes for a viewer we cannot identify: All Events, which
    // answers it for anyone. Not the scrubbed `/`, where stripping the coordinates
    // would take the link's only evidence that it asked for a *list* with it.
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
  // Primed, not returned: the component reads this out of the query cache, so the
  // hover that preloads this route and the click that follows it are one fetch (see
  // forYouQuery). Returning it here would serialize the payload into the SSR
  // response a second time alongside the dehydrated query.
  //
  // Not awaited, since VEN-996: SignedInColumns suspends on the same entry under
  // its own boundary, so the shell and the two-column frame flush with the skeleton
  // in them. Signed out nothing is fetched at all (VEN-978) — the hero needs no
  // payload, and the activity column beside it is `hidden lg:block` *and* gated on
  // a preference read after mount.
  //
  // prefetchQuery rather than ensureQueryData or fetchQuery: it consults the
  // staleTime and the invalidation ensureQueryData would ignore, while still
  // joining a hover's fetch already in flight. The result and the rejection are
  // dropped on purpose — the read that renders is SignedInColumns'.
  //
  // The filtered entry is primed beside the unfiltered one, under the located
  // filters, which is the entry the list suspends on: the stored selection is read
  // from the request's cookie here and from document.cookie in the component, so
  // the two agree (VEN-1085).
  loader: ({ context, deps }) => {
    const viewerDid = context.user?.did ?? null
    if (viewerDid === null) return
    void context.queryClient.prefetchQuery(forYouQuery(viewerDid))
    // The Earlier section's first page, primed the same way: it suspends under
    // its own boundary (VEN-1103), so the two reads stream in whichever order
    // they land. Only when the section can mount — a real search hides it (see
    // YourFeed), and hasSearchFilters ignores the stored location, so asking it
    // of the raw deps is the same question the component asks of `search`.
    if (!hasSearchFilters(deps)) {
      void context.queryClient.prefetchInfiniteQuery(
        forYouEarlierQuery(viewerDid),
      )
    }
    const filters = withStoredLocation(deps, readStoredLocation())
    if (hasActiveFilters(filters)) {
      void context.queryClient.prefetchQuery(
        forYouFilteredQuery(viewerDid, filters),
      )
    }
  },
  component: ForYou,
  // Reached while this route's own component chunk downloads — the loader doesn't
  // wait for the payload. Nothing on the signed-out half of this page holds the
  // document, so the feed is the only thing that can be waiting.
  pendingComponent: ForYouPending,
  errorComponent: ForYouError,
})

// The skeleton, told which page it is standing in for: the rail's track is drawn
// differently for a viewer with a feed (VEN-1076), so guessing here would be a
// jump between two placeholders.
//
// Off the root match, like ForYou itself — the session is resolved before any
// child match is. Optional chained, so the worst a missing match could do is read
// as signed out.
function ForYouPending() {
  const viewerDid = useLoaderData({ from: rootRouteId })?.did ?? null
  return <ForYouSkeleton follows={viewerDid !== null} />
}

// A rejected fetchForYou (the round trip itself failing — the payload's own
// failures come back as `degraded` and render in place) would otherwise hit the
// router's default error box: there is no root boundary above this. /events keeps
// its own for the same reason.
function ForYouError({ reset }: ErrorComponentProps) {
  const t = useTranslate()
  const router = useRouter()
  return (
    <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
      <p>{t('home.feedError')}</p>
      <Button
        variant="outline"
        className="mt-4"
        onClick={() => {
          void router.invalidate()
          reset()
        }}
      >
        {t('common.tryAgain')}
      </Button>
    </div>
  )
}

// Two components under one route, split on the viewer rather than branching
// inside one: only the signed-in half has a payload the document is made of, and a
// single component calling useSuspenseQuery would put that read back on the SSR
// path for the signed-out visitor whatever the loader did (VEN-978).
function ForYou() {
  const viewerDid = useLoaderData({ from: rootRouteId })?.did ?? null
  return viewerDid === null ? (
    <SignedOutLanding />
  ) : (
    <SignedInForYou viewerDid={viewerDid} />
  )
}

// The boundary the loader's read lands in. Its fallback is laid out on the same
// grid as the thing it replaces, so the columns beside it do not move when the
// feed arrives.
//
// The filter bar is outside it, as on /map and /events: a suspended boundary hides
// its subtree and drops the caret out of the search box.
function SignedInForYou({ viewerDid }: { viewerDid: string }) {
  const search = Route.useSearch()
  // What this feed is read under: these filters, searched where the stored
  // selection says (VEN-1085). A location picked in the header arrives as a store
  // change rather than a navigation — see useLocatedFilters.
  const filters = useLocatedFilters(search)
  const navigate = useNavigate({ from: Route.fullPath })
  // Only the URL's half of a patch reaches the URL (VEN-1085): a patch of the
  // location alone has already changed the filters by writing the store, and
  // navigating for it would be a round trip to the same address.
  //
  // `prev` goes through the same sieve, because it is not the validated search:
  // the router hands over the raw params merged with the validated ones, so a geo
  // param that reached this URL some other way would be re-emitted.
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
  // On the located filters, not the raw search: an `events filtered` event reports
  // where as well as what, and the location is no longer in the URL this patches.
  const { apply } = useTrackedFilters(filters, navigateApply)
  const [typing, setTyping] = useState(false)
  // The bar reads nothing from the feed since VEN-1081: it used to take this
  // feed's tags and artists as its pickers' options. The tags are still offered, by
  // the rail's cloud below, and the search box covers both without options.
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
  // Suspends while the loader's read is in flight — which on a cold document is
  // always, since the loader no longer awaits it (VEN-996). Inside the query's
  // window this is a cache read and paints at once.
  const { data } = useSuspenseQuery(forYouQuery(viewerDid))
  const timeZone = useViewerTimeZone()
  const { feed, stale: reading } = useShownFeed(viewerDid, search, data.feed)
  // A search on its way, whether still in the debounce or already reading.
  const stale = reading || typing
  // Still by payload, not by the DID above: forYouQuery can answer signed-out
  // under a signed-in key when session restore degrades (it refuses to *cache*
  // that, not to return it), and the page must say what it actually knows.
  const signedOut = feed?.signedIn === false
  // The note that replaced the landing gate's bounce to /welcome (VEN-1098). All
  // of it off `data.feed`, the *unfiltered* payload: the viewer's own setup is a
  // property of their feed and not of the search they ran over it, and a degraded
  // payload carries no follow list, so "nobody" would be the read's failure.
  // hasSearchFilters and not hasActiveFilters because `search` here is located —
  // otherwise the note never reaches a viewer who has picked a city.
  const needsFollows =
    data.feed.signedIn &&
    !data.feed.degraded &&
    data.feed.followedDids.length === 0 &&
    !hasSearchFilters(search)
  // Above the grid when there are cards under it, and inside the empty panel when
  // there are none, so the count is what tells the two apart. Off while a search
  // is on its way, like the column under it, or the note would paint over the
  // feed's skeleton and then vanish.
  const showFollowNote = Boolean(
    feed && !signedOut && !stale && needsFollows && feed.items.length > 0,
  )
  // Off the unfiltered entry, so filtering by a tag doesn't take the others away,
  // and the way out of it, with the cards it hid.
  const topics = {
    tags: data.topics,
    activeTags: search.tag ?? [],
    onToggle: (tag: string) => onApply({ tag: toggleTag(search.tag, tag) }),
  }
  let feedColumn = <FeedColumnSkeleton />
  if (signedOut) {
    feedColumn = <PublicFeedColumn timeZone={timeZone} />
  } else if (feed && !stale) {
    feedColumn = (
      <YourFeed
        payload={feed}
        search={search}
        viewerDid={viewerDid}
        // The unfiltered count too: a viewer with events outside their stored
        // city has a feed the location emptied, and the filtered panel's way
        // through to all events is what that one needs.
        needsFollows={needsFollows && data.feed.items.length === 0}
      />
    )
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
      {showFollowNote ? <FollowNothingNote /> : null}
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

// Above the grid rather than in the feed's column, so "Today" lines up with the
// other two columns' titles.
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
  const t = useTranslate()
  // Both of these are copy about what the viewer did, so both ask about the
  // search and not the stored city (VEN-1098): on hasActiveFilters, a located
  // viewer read "Filtering your feed." over the panel saying their feed is empty
  // because they follow nobody, and lost the nudge they are the audience for.
  const searched = hasSearchFilters(search)
  let note = feedScopeNote(t, friendsDegraded)
  if (stale) note = t('home.searchingFeed')
  else if (searched) note = filteredFeedNote(t, itemCount)
  return (
    <>
      {/* For You is the landing page, so the onboarding entry point must be
          reachable from here, not only from All Events. */}
      {searched ? null : <WelcomeNudge />}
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
// fields the page reads around that column. Undefined only on a filtered
// document's first paint.
//
// Gated on hydration because the server rendered without this entry.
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
  // The landing gate (VEN-1064), and since VEN-1098 the only half of the page
  // that asks it.
  //
  // Both of its answers land here, and between them they are most of this page's
  // audience (VEN-1087): a visitor with nothing set up goes to /welcome, one who
  // has been through it goes to the listing. What is left on the hero is a viewer
  // part-way through setup, with the nudge that is their way back into it.
  //
  // A signed-in viewer whose session read degraded reaches this component too —
  // getCurrentUser answers an unreachable store with null — and is bounced like
  // anyone else. Nothing here can tell that apart from having no account, and the
  // repair is the header's Sign in, which rides every page.
  useLandingRedirect()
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
  const t = useTranslate()
  const { data, isPending } = useInfiniteQuery(eventsInfiniteQuery(NO_FILTERS))
  const events = data?.pages[0]?.events
  const sections = useMemo(
    () => (events ? whenSections(events, new Date(), timeZone) : []),
    [events, timeZone],
  )
  if (isPending) return <FeedColumnSkeleton />
  if (sections.length === 0) {
    return (
      <div className={FEED_EMPTY_PANEL}>
        <p>{data ? t('home.noUpcoming') : t('event.loadError')}</p>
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
        {t('home.seeAllEvents')}
      </Link>
    </div>
  )
}

// Signed in: the payload arrived with the feed, in fetchForYou's one round trip.
function ActivityColumn({
  payload,
  timeZone,
}: {
  payload: ActivityPayload
  timeZone: string
}) {
  return <ActivityAside payload={payload} timeZone={timeZone} />
}

// Signed out: the column asks for itself, through the shared state machine (see
// useActivityColumn — the viewport gate, the latch and the degrade fold live
// there, shared with the event page's account column).
//
// Through activityQuery rather than forYouQuery, which answers both columns
// elsewhere on this page: an ActivityPayload is the whole of what this column
// wants, and signed out that is exactly what fetchForYou returns too — its feed
// half is empty by construction — so the entry keyed `activity` is the honest name
// for it. Sharing it with /activity is worth little in practice: the bottom nav
// that links there is `lg:hidden`, so the two regimes rarely overlap.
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
  viewerDid,
  needsFollows,
}: {
  payload: FeedPayload
  search: Filters
  // From the route context, not `payload.did`: the Earlier walk below is keyed
  // by viewer, and a degraded payload carries no did.
  viewerDid: string
  // Whether an empty feed here is the follow list's doing. Decided by the
  // caller, off the unfiltered payload this component is not always handed.
  needsFollows: boolean
}) {
  const t = useTranslate()
  const filtered = hasActiveFilters(search)
  const { did, items, degraded, friendsDegraded } = payload

  // Reason badges render per card, so grouping works on the bare events and the
  // reasons are joined back by uri.
  const reasonsByUri = useMemo(
    () => new Map(items.map((i: FeedEvent) => [i.event.uri, i.reasons])),
    [items],
  )
  const claimed = useMemo(
    () => new Map(payload.claimedVenues.map((v) => [v.did, v.name])),
    [payload.claimedVenues],
  )
  // `payload.followedDids` is still read on this page — the discovery rail takes it
  // so it does not suggest a venue the feed already follows — but no longer here:
  // the cards dropped their FOLLOW pill in VEN-1055, and the
  // patch-the-cached-payload dance that kept its state across a remount went too.
  const timeZone = useViewerTimeZone()
  // On hasSearchFilters, not hasActiveFilters: a real search answers for the
  // whole feed, past included, so it renders its own Earlier bucket and the
  // paginated section below stays away. The stored city must not count — it
  // would take the paginated past away from every viewer who picked one
  // (VEN-1098's lesson), and the located payload's Earlier bucket is capped.
  const searched = hasSearchFilters(search)
  // Searched, the sections carry the whole feed. Otherwise the past-day bucket
  // is the Earlier section's to render (VEN-1103), and `handoff` is this
  // payload's items for that section to merge with its walked pages: the whole
  // composed list, not the past bucket alone, so its (did, rkey) dedupe spans
  // the boundary — a record stored under two collection variants whose dates
  // straddle `now` must not render once per half. Clipped by
  // keepInUpcomingFeed, a no-op for the unfiltered payload (fetchForYou already
  // applied it) but load-bearing for the located one, whose past bucket is
  // unwindowed — months of city history would otherwise land in the section at
  // once, while the walk re-serves those same events a page at a time. One
  // clock for the whole split, shared with that section, so the two halves
  // cannot disagree which side of midnight an event sits on.
  const { sections, handoff, now } = useMemo(() => {
    const now = new Date()
    const all = whenSections(
      items.map((i: FeedEvent) => i.event),
      now,
      timeZone,
    )
    if (searched) return { sections: all, handoff: [], now }
    return {
      sections: all.filter((s) => !isPastSection(s)),
      handoff: items.filter((item: FeedEvent) =>
        keepInUpcomingFeed(item, now.getTime()),
      ),
      now,
    }
  }, [items, timeZone, searched])

  // What an empty feed says, decided here where the reasons live but rendered
  // by whichever half knows the feed really is empty: searched, the sections
  // are the whole feed, so it renders in place below; otherwise it is the
  // Earlier section's to show, because only that side of the boundary can see
  // whether the viewer's history fills the column the upcoming half left empty.
  const empty =
    degraded || sections.length > 0 ? null : needsFollows ? (
      // Ahead of the filtered case on purpose (VEN-1098): `filtered` is true
      // for every located viewer, so one who follows nobody would read "no
      // events match these filters" — a cause they cannot act on.
      <div className={FEED_EMPTY_PANEL}>
        <p>{t('home.nothingHereYet')}</p>
        <FollowNothingNote className="mt-1" />
      </div>
    ) : filtered ? (
      <div className={FEED_EMPTY_PANEL}>
        {/* On hasActiveFilters, unlike the copy above the grid: this feed
            really is narrowed by the stored location, and all events is the
            useful way out of it. */}
        <p>{t('home.noFilterMatches')}</p>
        {/* The link sits inside one sentence split across three catalog
            entries rather than being glued to a translated fragment — the
            clause order around a link is not the same in every language. */}
        <p className="mt-1 text-sm">
          {t('home.trySearchBefore')}{' '}
          {/* The URL's half only (VEN-1085): router-core merges a Link's
              `search` in without running the destination's validateSearch
              over it, so the located filters leak `lat`/`lng`/`city` into a
              shareable href. /events reads the same store anyway. */}
          <Link
            to="/events"
            search={urlFilterPatch(search)}
            className="underline underline-offset-4"
          >
            {t('home.allEvents')}
          </Link>
          .
        </p>
      </div>
    ) : (
      <div className={FEED_EMPTY_PANEL}>
        <p>{t('home.nothingHereYet')}</p>
        <p className="mt-1 text-sm">
          {t('home.buildFeedBefore')}{' '}
          <Link to="/events" className="underline underline-offset-4">
            {t('home.eventPage')}
          </Link>{' '}
          {t('home.buildFeedAfter')}
          {feedEmptyHint(t, friendsDegraded)}.
        </p>
      </div>
    )
  // The iCal/RSS export rides the first heading on the page: the upcoming
  // half's when it rendered one, the Earlier section's otherwise — a viewer
  // whose feed is all history must not lose the subscription entry point.
  const exportAside = did ? <CalendarExport did={did} compact rss /> : undefined
  return (
    <div className="flex flex-col gap-8">
      {degraded ? (
        <FeedErrorPanel className={FEED_EMPTY_PANEL} />
      ) : sections.length > 0 ? (
        <EventSections
          sections={sections}
          timeZone={timeZone}
          // Two across, not EVENT_GRID's three: this grid sits in one track of a
          // three-column page. See LANDING_FEED_GRID.
          gridClassName={LANDING_FEED_GRID}
          headingAside={exportAside}
          renderItem={feedCardRenderer(timeZone, claimed, reasonsByUri)}
        />
      ) : null}
      {searched ? empty : null}
      {/* The feed's past half (VEN-1103), paged on demand under its own
          boundary so the sections above paint without waiting for it. Hidden
          under a real search — then this payload answers for the whole feed,
          past included (the sections memo keeps its past-day bucket) — but
          never by the stored city alone. The walked pages are deliberately
          unscoped by that city: the viewer's history is their history, and
          only the handoff (this payload's half) carries the city filter. Off
          on a degraded payload too, which keeps the column the single error
          panel it was before the split instead of paying the walk's PDS reads
          on a visit that already failed. The boundary pair: Suspense for the
          wait, the error boundary for a failed round trip, which would
          otherwise rethrow past Suspense into the route's errorComponent and
          replace the whole landing page for a below-the-fold section. */}
      {searched || degraded ? null : (
        // CatchBoundary rather than a hand-rolled class: it logs what it
        // catches. The reset key is the viewer on purpose — react-query's
        // structural sharing can hand a refetch back the same payload object,
        // so no render-derived key reliably changes; the panel's "refresh to
        // try again" is the honest way out. The fallback still renders the
        // handoff's past (data the client already holds) above the error, so
        // a failed walk hides only the walk.
        <CatchBoundary
          getResetKey={() => viewerDid}
          errorComponent={() => (
            <EarlierSections
              sections={pastSectionsOf(handoff, now, timeZone)}
              timeZone={timeZone}
              claimed={claimed}
              reasonsByUri={reasonsByUri}
              headingAside={sections.length > 0 ? undefined : exportAside}
              tail={<FeedErrorPanel className={EMPTY_PANEL} />}
            />
          )}
        >
          <Suspense fallback={<EarlierSectionSkeleton />}>
            <EarlierFeed
              viewerDid={viewerDid}
              timeZone={timeZone}
              now={now}
              handoff={handoff}
              claimed={claimed}
              empty={empty}
              headingAside={sections.length > 0 ? undefined : exportAside}
            />
          </Suspense>
        </CatchBoundary>
      )}
    </div>
  )
}

// The Earlier grid as both its owners render it: EarlierFeed with its pager or
// degraded note as the tail, and the catch boundary's fallback with the error
// panel — one shape, so the fallback cannot drift from the live section.
function EarlierSections({
  sections,
  timeZone,
  claimed,
  reasonsByUri,
  headingAside,
  tail,
}: {
  sections: WhenSection[]
  timeZone: string
  claimed: ReadonlyMap<string, string | null>
  reasonsByUri: ReadonlyMap<string, FeedReason[]>
  headingAside?: ReactNode
  tail: ReactNode
}) {
  return (
    <div className="flex flex-col gap-8">
      {sections.length > 0 ? (
        <EventSections
          sections={sections}
          timeZone={timeZone}
          gridClassName={LANDING_FEED_GRID}
          headingAside={headingAside}
          renderItem={feedCardRenderer(timeZone, claimed, reasonsByUri)}
        />
      ) : null}
      {tail}
    </div>
  )
}

// The past-day buckets of a feed slice, under the shared clock.
function pastSectionsOf(
  items: FeedEvent[],
  now: Date,
  timeZone: string,
): WhenSection[] {
  return whenSections(
    items.map((i) => i.event),
    now,
    timeZone,
  ).filter(isPastSection)
}

// The one card shape both halves of the feed render: the card plus its reason
// badges, with the claimed-venue tick resolved the same way, so the Earlier
// cards cannot drift from the feed cards directly above them.
function feedCardRenderer(
  timeZone: string,
  claimed: ReadonlyMap<string, string | null>,
  reasonsByUri: ReadonlyMap<string, FeedReason[]>,
) {
  return (event: CardEvent) => (
    <div className="flex flex-col gap-1.5">
      <EventCard
        event={event}
        timeZone={timeZone}
        claimedName={
          claimed.has(event.did) ? (claimed.get(event.did) ?? null) : undefined
        }
        tagFeed="/"
      />
      <FeedReasons reasons={reasonsByUri.get(event.uri) ?? []} />
    </div>
  )
}

// The one error copy the feed column's failure states share.
function FeedErrorPanel({ className }: { className: string }) {
  const t = useTranslate()
  return (
    <div className={className}>
      <p>{t('home.feedError')}</p>
      <p className="mt-1 text-sm">{t('common.refreshToTryAgain')}</p>
    </div>
  )
}

// The feed's past half (VEN-1103): the events the viewer saved or follows the
// venue of that have already happened, one keyset page at a time, most recent
// first. Its own server read (fetchForYouEarlier) under its own suspense
// boundary, so the upcoming half paints as soon as it lands and this section
// streams in after — and paging deeper walks a cursor instead of the landing
// payload carrying the viewer's whole past.
function EarlierFeed({
  viewerDid,
  timeZone,
  now,
  handoff,
  claimed: payloadClaimed,
  empty,
  headingAside,
}: {
  viewerDid: string
  timeZone: string
  // The clock the upcoming half sectioned itself with, so the two halves agree
  // which side of the viewer's midnight an event sits on — with a clock of its
  // own, a card could render under Today and Earlier at once after midnight.
  now: Date
  // The landing payload's composed items (see YourFeed's memo): their past-day
  // bucket is this section's to render, and the rest seed the dedupe so a
  // record's collection variants cannot render once per half. First, so the
  // payload copy's reasons win — the walk's first page reads many of the same
  // rows.
  handoff: FeedEvent[]
  // The payload's claimed-venue names, for the handoff's cards; the walked
  // pages carry their own.
  claimed: ReadonlyMap<string, string | null>
  // What to render when the whole feed — both halves — turns out empty. Only
  // this side of the suspense boundary can know that.
  empty: ReactNode
  // The iCal/RSS export, when the upcoming half had no heading to carry it.
  headingAside?: ReactNode
}) {
  // useSuspenseInfiniteQuery for the reason /events documents: it suspends only
  // while the first page is unknown, and a failed fetchNextPage comes back as
  // `error` beside the pages already rendered. The server fn resolves degraded
  // payloads rather than rejecting, so `error` here is a round trip itself
  // failing — and a failed *first* round trip throws to the CatchBoundary.
  const { data, error, fetchNextPage, hasNextPage, isFetchingNextPage } =
    useSuspenseInfiniteQuery(forYouEarlierQuery(viewerDid))
  const pages = data.pages
  // Dedupe across the payload's items and every page (see dedupeFeedEvents):
  // one record's collection variants can land on either side of any boundary.
  const items = useMemo(
    () => dedupeFeedEvents([...handoff, ...pages.flatMap((p) => p.items)]),
    [handoff, pages],
  )
  const reasonsByUri = useMemo(
    () => new Map(items.map((i) => [i.event.uri, i.reasons])),
    [items],
  )
  const claimed = useMemo(
    () =>
      new Map<string, string | null>([
        ...payloadClaimed,
        ...pages
          .flatMap((p) => p.claimedVenues)
          .map((v) => [v.did, v.name] as const),
      ]),
    [payloadClaimed, pages],
  )
  // Only the past-day buckets, under the parent's clock: the handoff's upcoming
  // items seed the dedupe above but render in the half that owns them, and an
  // event from earlier today sits in the walked pages too (the store cuts at
  // `now`, the sections cut at the viewer's midnight) but is the upcoming
  // half's to render — see UPCOMING_FEED_WINDOW_MS, whose reach is what
  // guarantees it there.
  const sections = useMemo(
    () => pastSectionsOf(items, now, timeZone),
    [items, now, timeZone],
  )
  // A degraded page carries no cursor, so it is always the walk's *last* — but
  // not necessarily its first: a blip three pages in must not read as the end
  // of the viewer's history. Said in place, below whatever did load, with the
  // feed's own error copy. EMPTY_PANEL, not FEED_EMPTY_PANEL: this box sits
  // below the feed, not at the track's top edge the offset aligns.
  const walkDegraded = pages.some((p) => p.degraded)
  // Nothing past, nothing left to walk and nothing failed: the whole feed's
  // emptiness is known here, so this is where the column's empty state (or
  // nothing at all — see `empty`) renders.
  if (sections.length === 0 && !hasNextPage && !walkDegraded) {
    return empty
  }
  return (
    <EarlierSections
      sections={sections}
      timeZone={timeZone}
      claimed={claimed}
      reasonsByUri={reasonsByUri}
      headingAside={headingAside}
      tail={
        walkDegraded ? (
          <FeedErrorPanel className={EMPTY_PANEL} />
        ) : (
          <InfinitePager
            hasNextPage={hasNextPage}
            isFetchingNextPage={isFetchingNextPage}
            failed={Boolean(error)}
            fetchNextPage={fetchNextPage}
          />
        )
      }
    />
  )
}

function filteredFeedNote(t: Translator, count: number): string {
  if (count === 0) return t('home.filtering')
  return t('home.filterMatches', { count })
}

// Signed-out hero per the For You frame, across all three columns. It needs no
// payload, which keeps the heaviest read in the app off the front door's SSR path
// (VEN-978): the columns under it fetch for themselves after mount.
//
// The nudge rides above the hero rather than only on the signed-in feed: this is
// the page a first-time visitor lands on now, and onboarding worked signed out all
// along (the picks go to the device), so hiding it here would leave it reachable
// only from a tab they have no reason to open first.
function SignedOutHero() {
  const t = useTranslate()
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
          {t('home.heroTitle')}
        </h1>
        <p className="text-muted-foreground">{t('home.heroBody')}</p>
        <Button asChild>
          {/* No returnTo, like the header's (VEN-1101): this hero's own `/` was
              the right answer for the visitor who sees it, but stating it here
              is a second copy of a rule signInLanding owns — and the one it
              would disagree with is the device that still owes setup. */}
          <Link to="/login">{t('common.signIn')}</Link>
        </Button>
      </section>
    </div>
  )
}

function FeedReasons({ reasons }: { reasons: FeedReason[] }) {
  const t = useTranslate()
  if (reasons.length === 0) return null
  return (
    <div className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
      {reasons.includes('saved') ? (
        <span className="inline-flex items-center gap-1">
          <BookmarkIcon className="size-3 fill-current" aria-hidden />
          {t('curation.saved')}
        </span>
      ) : null}
      {reasons.includes('following') ? (
        <span className="inline-flex items-center gap-1">
          <UserCheckIcon className="size-3" aria-hidden />
          {t('home.scopeFollowing')}
        </span>
      ) : null}
      {/* Why someone the viewer follows put this card here (VEN-1017,
          VEN-1086). "Friends" rather than "Friends going": the reason covers
          interest, posts, and events a friend is putting on themselves. The
          activity column beside it carries the detail. */}
      {reasons.includes('friends') ? (
        <span className="inline-flex items-center gap-1">
          <UsersIcon className="size-3" aria-hidden />
          {t('home.scopeFriends')}
        </span>
      ) : null}
    </div>
  )
}
