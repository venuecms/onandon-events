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
import {
  FollowNothingNote,
  InterestChips,
  WelcomeNudge,
} from '#/components/onboarding'
import { FeedColumnSkeleton, ForYouSkeleton } from '#/components/skeletons'
import { Button } from '#/components/ui/button'
import { whenSections } from '#/lib/display'
import { useTranslate } from '#/lib/i18n/context'
import { LANDING_COLUMNS, LANDING_FEED_GRID } from '#/lib/layout'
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
import type { Translator } from '#/lib/i18n/translate'
import type { FeedPayload } from '#/lib/curation/functions'
import type { EventFilters as Filters } from '#/lib/events/types'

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
  // No landing gate on this half of the page (VEN-1098). It used to ask, with the
  // follow list and the account's picks, and send a viewer missing either to
  // /welcome — so a logged-in viewer who followed nobody never landed on For You
  // at all. The feed keeps them now and says what it is missing instead, which is
  // what this decides. Four things have to hold, and each is a way the answer would
  // otherwise be wrong:
  //
  //  - the payload is this viewer's, where one that came back signed-out is
  //    somebody else's to describe;
  //  - it is not degraded, which carries no follow list at all, so "nobody" would
  //    be the read's failure rather than their state;
  //  - the follow list is empty;
  //  - and they are not searching: a search that matched nothing has its own
  //    answer, and a search is not the moment to talk about setup.
  //
  // Every clause but the last off `data.feed`, the *unfiltered* payload, and all
  // three off the same one. That is what the viewer's own setup is a property of
  // rather than the search they ran over it — and reading whose payload it is from
  // the shown feed instead would let the two disagree: the filtered entry is its
  // own read, so a degraded unfiltered one (signed-out shape, empty follow list)
  // beside a filtered one that came back signed-in with cards would have this
  // telling a viewer who follows venues that they follow nobody.
  //
  // The last is hasSearchFilters and not hasActiveFilters, which is what the rest
  // of this subtree asks and is right to. `search` here is the *located* filters,
  // so hasActiveFilters answers yes for every viewer with a stored selection — and
  // /welcome's region step writes that store, so the note would never reach the
  // viewers it is for.
  const needsFollows =
    data.feed.signedIn &&
    !data.feed.degraded &&
    data.feed.followedDids.length === 0 &&
    !hasSearchFilters(search)
  // Where the note goes when there are cards under it: above the grid, with what is
  // about the feed as a whole, rather than in one column of three. A feed with
  // nothing in it carries the same note inside its own empty panel instead, which
  // is the only thing on the page then — so the two are exclusive, and the count is
  // what tells them apart.
  //
  // It can sit under the preamble's WelcomeNudge, for a viewer who is signed in and
  // has not answered the setup offer on this device. Deliberate: the card offers
  // guided setup and this line says what the feed is missing and how to fix it by
  // hand, and suppressing one behind the other would mean reading the onboarded flag
  // out here — which is localStorage, so the note would either be client-only or
  // leave the empty panel below with nothing to say.
  //
  // `!signedOut` on top of needsFollows is about which page this is rather than
  // whose payload: the shown feed saying signed-out is what puts the public hero
  // and columns here instead of the viewer's feed, and a note about *their* follow
  // list does not belong over that. Same condition the preamble beside it uses, and
  // the empty panel is behind the same branch.
  //
  // Off while a search is on its way, like the column under it: needsFollows goes
  // false once the search lands, so without this the note would paint over the
  // feed's skeleton for the length of the read and then vanish.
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
        // The unfiltered count as well, because an empty *located* feed has two
        // causes and only one of them is the follow list: a viewer with saved or
        // friends' events and a stored city those events are not in has a feed the
        // location emptied, and the panel for that — "no events match these
        // filters", with the way through to all events — is the one that says so.
        // Where the shown feed is the unfiltered one the two counts are the same.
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
  // What the viewer asked for, not where they are (VEN-1098): `search` is the
  // located filters, so hasActiveFilters here reported a stored city as a search —
  // which printed "Filtering your feed." over the panel that says the feed is empty
  // because the viewer follows nobody, and took the nudge away from the one
  // audience it is for. Both of those are copy about what the viewer did, so both
  // ask hasSearchFilters.
  //
  // The trade is that a viewer narrowed only by their stored city loses the count
  // line entirely — feedScopeNote answers null for them — where they used to read
  // "N events in your feed match these filters". Worth it: there are no filters on
  // the bar for that sentence to be about, the location it means is the header
  // control's own label, and the alternative is the line above contradicting the
  // panel below it. A real search is unaffected.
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
  // The landing gate (VEN-1064), and since VEN-1098 this is the only half of the
  // page that asks it: it reads localStorage alone, so there is nothing to wait for
  // and nothing to switch it off for — a filtered `/` never reaches this component,
  // because the loader forwards it to /events.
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
      <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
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
  needsFollows,
}: {
  payload: FeedPayload
  search: Filters
  // Whether an empty feed here is the follow list's doing, and so whether the
  // panel below should say so. Decided by the caller: the answer is off the
  // unfiltered payload, which this component is not always handed, and the located
  // filters this `search` is make "is the viewer searching" a question only the
  // caller can answer.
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
          <p>{t('home.feedError')}</p>
          <p className="mt-1 text-sm">{t('common.refreshToTryAgain')}</p>
        </div>
      ) : items.length === 0 && needsFollows ? (
        // Ahead of the filtered case on purpose (VEN-1098): `filtered` is true for
        // every viewer with a stored location, so "no events in your feed match
        // these filters" would be what a located viewer who follows nobody read —
        // a cause they cannot act on, in place of the one they can. needsFollows is
        // already false while they are searching, and false when the viewer had a
        // feed the location emptied; both of those belong to the branch below.
        //
        // The friends hint goes with the sentence it replaced: a second line about
        // what will show up here later competes with the one thing to do now.
        <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
          <p>{t('home.nothingHereYet')}</p>
          <FollowNothingNote className="mt-1" />
        </div>
      ) : items.length === 0 && filtered ? (
        <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
          {/* "These filters" includes the stored location, which is why this
              branch stays on hasActiveFilters where the copy above the grid does
              not: this feed really is narrowed by it, the header control is where
              it shows, and all events is the useful way out. */}
          <p>{t('home.noFilterMatches')}</p>
          {/* The link sits inside one sentence split across three catalog
              entries rather than being glued to a translated fragment — the
              clause order around a link is not the same in every language. */}
          <p className="mt-1 text-sm">
            {t('home.trySearchBefore')}{' '}
            {/* The URL's half of these filters, not the located ones (VEN-1085):
                router-core merges a Link's `search` into what it builds rather
                than running the destination's validateSearch over it, so handing
                it this subtree's `search` put `lat`/`lng`/`city` in a shareable
                href. The location does not need carrying anyway — /events reads
                the same store this page does. */}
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
      ) : items.length === 0 ? (
        <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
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
      ) : (
        <EventSections
          sections={sections}
          timeZone={timeZone}
          // Two across, not EVENT_GRID's three: this grid sits in one track of a
          // three-column page. See LANDING_FEED_GRID.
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
          <Link to="/login" search={{ returnTo: '/' }}>
            {t('common.signIn')}
          </Link>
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
      {/* Why a friend's activity put this card here (VEN-1017). "Friends"
          rather than "Friends going": the reason covers interest and posts
          too, and the activity column beside it is where the badge's detail
          — who, and which of the three — actually lives. */}
      {reasons.includes('friends') ? (
        <span className="inline-flex items-center gap-1">
          <UsersIcon className="size-3" aria-hidden />
          {t('home.scopeFriends')}
        </span>
      ) : null}
    </div>
  )
}
