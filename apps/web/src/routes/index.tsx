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
import { FeedBody } from '#/components/feed-body'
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
import { useEventDeleted } from '#/lib/events/deleted-events'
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
import { useFeedView } from '#/lib/curation/feed-view'
import type { FeedView } from '#/lib/curation/feed-view'
import type { Translator } from '#/lib/i18n/translate'
import type { FeedPayload } from '#/lib/curation/types'
import type { CardEvent, EventFilters as Filters } from '#/lib/events/types'

export const Route = createFileRoute('/')({
  validateSearch: toUrlFilters,
  loaderDeps: ({ search }) => search,
  // A filtered `/` has no feed to answer it signed out, so it forwards to All
  // Events; anything else carrying a location has it scrubbed in place.
  beforeLoad: async ({ context, location }) => {
    const scrubbed = scrubbedSearch(location.search)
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
  loader: ({ context, deps }) => {
    const viewerDid = context.user?.did ?? null
    if (viewerDid === null) return
    void context.queryClient.prefetchQuery(forYouQuery(viewerDid))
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
  pendingComponent: ForYouPending,
  errorComponent: ForYouError,
})

function ForYouPending() {
  const viewerDid = useLoaderData({ from: rootRouteId })?.did ?? null
  const { view } = useFeedView()
  return <ForYouSkeleton follows={viewerDid !== null} view={view} />
}

// There is no root error boundary above this route.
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

function ForYou() {
  const viewerDid = useLoaderData({ from: rootRouteId })?.did ?? null
  return viewerDid === null ? (
    <SignedOutLanding />
  ) : (
    <SignedInForYou viewerDid={viewerDid} />
  )
}

function SignedInForYou({ viewerDid }: { viewerDid: string }) {
  const search = Route.useSearch()
  const filters = useLocatedFilters(search)
  const navigate = useNavigate({ from: Route.fullPath })
  // Only the URL's half of a patch reaches the URL; `prev` is the raw params, so
  // a stray geo param would be re-emitted.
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
  const { apply } = useTrackedFilters(filters, navigateApply)
  const { view } = useFeedView()
  const [typing, setTyping] = useState(false)
  return (
    <div className="flex flex-col gap-8">
      <EventFilters
        search={filters}
        onApply={apply}
        onTypingChange={setTyping}
      />
      <InterestChips tag={search.tag} onApply={apply} />
      <Suspense fallback={<ForYouSkeleton follows view={view} />}>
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
  const { data } = useSuspenseQuery(forYouQuery(viewerDid))
  const timeZone = useViewerTimeZone()
  const { view } = useFeedView()
  const { feed, stale: reading } = useShownFeed(viewerDid, search, data.feed)
  const stale = reading || typing
  // By payload, not the DID above: a degraded session restore answers
  // signed-out under a signed-in key.
  const signedOut = feed?.signedIn === false
  // hasSearchFilters, not hasActiveFilters: `search` is located here, so the
  // stored city must not count as a filter.
  const needsFollows =
    data.feed.signedIn &&
    !data.feed.degraded &&
    data.feed.followedDids.length === 0 &&
    !hasSearchFilters(search)
  const showFollowNote = Boolean(
    feed && !signedOut && !stale && needsFollows && feed.items.length > 0,
  )
  const topics = {
    tags: data.topics,
    activeTags: search.tag ?? [],
    onToggle: (tag: string) => onApply({ tag: toggleTag(search.tag, tag) }),
  }
  let feedColumn = <FeedColumnSkeleton view={view} />
  if (signedOut) {
    feedColumn = <PublicFeedColumn timeZone={timeZone} />
  } else if (feed && !stale) {
    feedColumn = (
      <YourFeed
        payload={feed}
        search={search}
        viewerDid={viewerDid}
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
        <DiscoveryRail
          viewerDid={viewerDid}
          followedDids={data.feed.followedDids}
          topics={signedOut ? undefined : topics}
        />
      </div>
    </div>
  )
}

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
  // Asks the search, not the stored city.
  const searched = hasSearchFilters(search)
  let note = feedScopeNote(t, friendsDegraded)
  if (stale) note = t('home.searchingFeed')
  else if (searched) note = filteredFeedNote(t, itemCount)
  return (
    <>
      {searched ? null : <WelcomeNudge />}
      {/* Stays mounted while empty: a live region must exist before its text. */}
      <p
        className="text-sm text-muted-foreground empty:hidden"
        aria-live="polite"
      >
        {note}
      </p>
    </>
  )
}

// Gated on hydration: the server rendered without this entry.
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

function SignedOutLanding() {
  const timeZone = useViewerTimeZone()
  useLandingRedirect()
  return (
    <div className="flex flex-col gap-8">
      <SignedOutHero />
      <div className={LANDING_COLUMNS}>
        <PublicFeedColumn timeZone={timeZone} />
        <PublicActivityColumn timeZone={timeZone} />
        <DiscoveryRail viewerDid={null} />
      </div>
    </div>
  )
}

const NO_FILTERS: Filters = {}

function PublicFeedColumn({ timeZone }: { timeZone: string }) {
  const t = useTranslate()
  const { view } = useFeedView()
  const { data, isPending } = useInfiniteQuery(eventsInfiniteQuery(NO_FILTERS))
  const events = data?.pages[0]?.events
  const { sections, now } = useMemo(() => {
    const clock = new Date()
    return {
      sections: events ? whenSections(events, clock, timeZone) : [],
      now: clock,
    }
  }, [events, timeZone])
  if (isPending) return <FeedColumnSkeleton view={view} />
  if (sections.length === 0) {
    return (
      <div className={FEED_EMPTY_PANEL}>
        <p>{data ? t('home.noUpcoming') : t('event.loadError')}</p>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-8">
      <FeedBody
        view={view}
        sections={sections}
        timeZone={timeZone}
        now={now}
        gridClassName={LANDING_FEED_GRID}
      />
      <Link to="/events" className="text-sm font-semibold hover:underline">
        {t('home.seeAllEvents')}
      </Link>
    </div>
  )
}

function ActivityColumn({
  payload,
  timeZone,
}: {
  payload: ActivityPayload
  timeZone: string
}) {
  return <ActivityAside payload={payload} timeZone={timeZone} />
}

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
  // A degraded payload carries no did.
  viewerDid: string
  needsFollows: boolean
}) {
  const t = useTranslate()
  const filtered = hasActiveFilters(search)
  const { did, items, degraded, friendsDegraded } = payload
  const { view } = useFeedView()

  const reasonsByUri = useMemo(
    () => new Map(items.map((i: FeedEvent) => [i.event.uri, i.reasons])),
    [items],
  )
  const claimed = useMemo(
    () => new Map(payload.claimedVenues.map((v) => [v.did, v.name])),
    [payload.claimedVenues],
  )
  const timeZone = useViewerTimeZone()
  // The stored city must not take the paginated past away.
  const searched = hasSearchFilters(search)
  // The whole list, so the Earlier section's dedupe spans the boundary.
  const { sections, handoff, now } = useMemo(() => {
    const at = new Date()
    const all = whenSections(
      items.map((i: FeedEvent) => i.event),
      at,
      timeZone,
    )
    if (searched) return { sections: all, handoff: [], now: at }
    return {
      sections: all.filter((s) => !isPastSection(s)),
      handoff: items.filter((item: FeedEvent) =>
        keepInUpcomingFeed(item, at.getTime()),
      ),
      now: at,
    }
  }, [items, timeZone, searched])

  const empty =
    degraded || sections.length > 0 ? null : needsFollows ? (
      // Ahead of the filtered case: `filtered` is true for every located viewer.
      <div className={FEED_EMPTY_PANEL}>
        <p>{t('home.nothingHereYet')}</p>
        <FollowNothingNote className="mt-1" />
      </div>
    ) : filtered ? (
      <div className={FEED_EMPTY_PANEL}>
        <p>{t('home.noFilterMatches')}</p>
        {/* Three catalog entries: clause order around a link varies by language. */}
        <p className="mt-1 text-sm">
          {t('home.trySearchBefore')}{' '}
          {/* The URL's half only: a Link's `search` skips the destination's
              validateSearch, so located filters would leak into the href. */}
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
  const feedAside = did ? <CalendarExport did={did} compact rss /> : null
  return (
    <div className="flex flex-col gap-8">
      {degraded ? (
        <FeedErrorPanel className={FEED_EMPTY_PANEL} />
      ) : sections.length > 0 ? (
        <FeedBody
          view={view}
          sections={sections}
          timeZone={timeZone}
          now={now}
          gridClassName={LANDING_FEED_GRID}
          claimedNames={claimed}
          aside={feedAside}
          renderItem={feedCardRenderer(
            timeZone,
            claimed,
            reasonsByUri,
            viewerDid,
          )}
        />
      ) : null}
      {searched ? empty : null}
      {searched || degraded ? null : (
        // Keyed on the viewer: a refetch can return the same payload object.
        <CatchBoundary
          getResetKey={() => viewerDid}
          errorComponent={() => (
            <EarlierSections
              view={view}
              sections={pastSectionsOf(handoff, now, timeZone)}
              timeZone={timeZone}
              now={now}
              viewerDid={viewerDid}
              claimed={claimed}
              reasonsByUri={reasonsByUri}
              headingAside={sections.length > 0 ? undefined : feedAside}
              tail={<FeedErrorPanel className={EMPTY_PANEL} />}
            />
          )}
        >
          <Suspense fallback={<EarlierSectionSkeleton view={view} />}>
            <EarlierFeed
              view={view}
              viewerDid={viewerDid}
              timeZone={timeZone}
              now={now}
              handoff={handoff}
              claimed={claimed}
              empty={empty}
              headingAside={sections.length > 0 ? undefined : feedAside}
            />
          </Suspense>
        </CatchBoundary>
      )}
    </div>
  )
}

function EarlierSections({
  view,
  sections,
  timeZone,
  now,
  claimed,
  reasonsByUri,
  headingAside,
  tail,
  viewerDid,
}: {
  view: FeedView
  sections: WhenSection[]
  timeZone: string
  now: Date
  viewerDid: string
  claimed: ReadonlyMap<string, string | null>
  reasonsByUri: ReadonlyMap<string, FeedReason[]>
  headingAside?: ReactNode
  tail: ReactNode
}) {
  return (
    <div className="flex flex-col gap-8">
      {sections.length > 0 ? (
        <FeedBody
          view={view}
          sections={sections}
          timeZone={timeZone}
          now={now}
          gridClassName={LANDING_FEED_GRID}
          claimedNames={claimed}
          aside={headingAside}
          renderItem={feedCardRenderer(
            timeZone,
            claimed,
            reasonsByUri,
            viewerDid,
          )}
        />
      ) : headingAside ? (
        <div className="flex justify-end">{headingAside}</div>
      ) : null}
      {tail}
    </div>
  )
}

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

function feedCardRenderer(
  timeZone: string,
  claimed: ReadonlyMap<string, string | null>,
  reasonsByUri: ReadonlyMap<string, FeedReason[]>,
  viewerDid: string,
) {
  return (event: CardEvent) => (
    <FeedCard
      key={event.uri}
      event={event}
      timeZone={timeZone}
      claimedName={
        claimed.has(event.did) ? (claimed.get(event.did) ?? null) : undefined
      }
      reasons={reasonsByUri.get(event.uri) ?? []}
      viewerDid={viewerDid}
    />
  )
}

// A component because the badges outlive the card, which becomes a placeholder on delete.
function FeedCard({
  event,
  timeZone,
  claimedName,
  reasons,
  viewerDid,
}: {
  event: CardEvent
  timeZone: string
  claimedName?: string | null
  reasons: FeedReason[]
  viewerDid: string
}) {
  const deleted = useEventDeleted(event.did, event.rkey)
  return (
    <div className="flex flex-col gap-1.5">
      <EventCard
        event={event}
        timeZone={timeZone}
        claimedName={claimedName}
        tagFeed="/"
        viewerDid={viewerDid}
      />
      {deleted ? null : <FeedReasons reasons={reasons} />}
    </div>
  )
}

function FeedErrorPanel({ className }: { className: string }) {
  const t = useTranslate()
  return (
    <div className={className}>
      <p>{t('home.feedError')}</p>
      <p className="mt-1 text-sm">{t('common.refreshToTryAgain')}</p>
    </div>
  )
}

function EarlierFeed({
  view,
  viewerDid,
  timeZone,
  now,
  handoff,
  claimed: payloadClaimed,
  empty,
  headingAside,
}: {
  view: FeedView
  viewerDid: string
  timeZone: string
  // The upcoming half's clock, so a card can't be under Today and Earlier at once.
  now: Date
  // First, so the payload copy's reasons win.
  handoff: FeedEvent[]
  claimed: ReadonlyMap<string, string | null>
  empty: ReactNode
  headingAside?: ReactNode
}) {
  const { data, error, fetchNextPage, hasNextPage, isFetchingNextPage } =
    useSuspenseInfiniteQuery(forYouEarlierQuery(viewerDid))
  const pages = data.pages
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
  // Past days only: earlier-today events are the upcoming half's.
  const sections = useMemo(
    () => pastSectionsOf(items, now, timeZone),
    [items, now, timeZone],
  )
  const walkDegraded = pages.some((p) => p.degraded)
  if (sections.length === 0 && !hasNextPage && !walkDegraded) {
    return empty
  }
  return (
    <EarlierSections
      view={view}
      sections={sections}
      timeZone={timeZone}
      now={now}
      viewerDid={viewerDid}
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

function SignedOutHero() {
  const t = useTranslate()
  return (
    <div className="flex flex-col gap-6">
      <WelcomeNudge />
      <section className="flex flex-col items-start gap-4 py-8">
        {/* 40/48 with no tracking is the design's step exactly. */}
        <h1 className="font-display text-3xl font-bold leading-tight sm:text-hero">
          {t('home.heroTitle')}
        </h1>
        <p className="text-muted-foreground">{t('home.heroBody')}</p>
        <Button asChild>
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
      {reasons.includes('friends') ? (
        <span className="inline-flex items-center gap-1">
          <UsersIcon className="size-3" aria-hidden />
          {t('home.scopeFriends')}
        </span>
      ) : null}
    </div>
  )
}
