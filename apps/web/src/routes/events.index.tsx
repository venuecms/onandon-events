import { useSuspenseInfiniteQuery } from '@tanstack/react-query'
import {
  createFileRoute,
  rootRouteId,
  useLoaderData,
  useNavigate,
  useRouter,
} from '@tanstack/react-router'
import { Suspense, useCallback, useMemo, useState } from 'react'
import { EventFilters } from '#/components/event-filters'
import { FeedBody } from '#/components/feed-body'
import { InfinitePager } from '#/components/infinite-pager'
import { InterestChips, WelcomeNudge } from '#/components/onboarding'
import {
  EventGridSkeleton,
  FeedSkeleton,
  TextLinesSkeleton,
} from '#/components/skeletons'
import { SearchTags, useSearchTags } from '#/components/search-tags'
import { whenSections } from '#/lib/display'
import {
  EMPTY_PANEL,
  EVENT_GRID,
  SEARCH_COLUMNS,
  SEARCH_FEED_GRID,
  TITLELESS_COLUMN_OFFSET,
} from '#/lib/layout'
import { cn } from '#/lib/utils'
import { useFeedView } from '#/lib/curation/feed-view'
import { useTrackedFilters } from '#/lib/analytics/use-tracked-filters'
import { useViewerTimeZone } from '#/lib/use-viewer-timezone'
import { Button } from '#/components/ui/button'
import {
  hasActiveFilters,
  toUrlFilters,
  urlFilterPatch,
} from '#/lib/events/filter'
import { locationParamScrub } from '#/lib/events/location-params'
import { withStoredLocation } from '#/lib/events/location-selection'
import { readStoredLocation } from '#/lib/events/stored-location'
import { useLocatedFilters } from '#/lib/events/use-stored-location'
import { dedupeByUri } from '#/lib/events/page'
import { eventsInfiniteQuery } from '#/lib/events/queries'
import type { ErrorComponentProps } from '@tanstack/react-router'
import type { EventFilters as Filters } from '#/lib/events/types'
import { useLocale, useTranslate } from '#/lib/i18n/context'
import { formatNumber } from '#/lib/i18n/format'

// All Events: the whole index, and the only route that owns the filter params
// (/map reads the same ones). A route of its own rather than a redirect target
// off `/`: a bookmark, a reload or a shared filtered URL has to land back here.
export const Route = createFileRoute('/events/')({
  // toUrlFilters is the single normalizer for the params a URL may carry, and
  // it runs on every navigation, so apply() below can patch the search object
  // raw. Where the viewer is searching is deliberately not among them.
  validateSearch: toUrlFilters,
  // And a legacy link's coordinates come off the address bar entirely, before
  // anything renders (see location-params.ts).
  beforeLoad: locationParamScrub('/events'),
  loaderDeps: ({ search }) => search,
  // Primed, not returned, and not awaited: this was the worst first byte in the
  // app, 1.8s cold, waiting on a feed page the shell had no need of.
  // ensureInfiniteQueryData, not fetchInfiniteQuery, which on a stale entry
  // refetches *every page already loaded*, serially.
  loader: ({ deps, context }) => {
    void context.queryClient.ensureInfiniteQueryData(
      eventsInfiniteQuery(withStoredLocation(deps, readStoredLocation())),
    )
  },
  component: AllEvents,
  pendingComponent: AllEventsPending,
  errorComponent: FeedError,
})

// Hoisted: a fallback element is rebuilt on every render of the page that holds
// it, and the width is what makes this the same line the count will be.
const SUMMARY_LINE = ['w-64']

// A failed page fetch rethrows out of useSuspenseInfiniteQuery; catch it at the
// route boundary with a retry instead of the router's default stack dump.
function FeedError({ reset }: ErrorComponentProps) {
  const t = useTranslate()
  const router = useRouter()
  return (
    <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
      <p>{t('events.feedError')}</p>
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

// Reached while this route's own component chunk downloads — the loader no
// longer waits for anything — so it stands in for the whole body at once.
function AllEventsPending() {
  const { view } = useFeedView()
  return (
    <div className="flex flex-col gap-8">
      <WelcomeNudge />
      <FeedSkeleton view={view} />
    </div>
  )
}

// The frame, and the two boundaries that stream into it. Anything holding state
// the viewer is in the middle of using has to stay outside a boundary: a
// suspended boundary hides its subtree, which drops the caret out of the search
// box, and the router's search params live in an external store, so
// `startTransition` cannot defer that update. So the filter bar is outside. The
// summary line is inside, because "0 events aggregated from the open social
// web" is a false statement rather than an empty one.
function AllEvents() {
  const search = Route.useSearch()
  // What the feed actually reads: these filters, searched where the stored
  // selection says. A pick in the header arrives as a store change rather than
  // a navigation; `search` is still what the bar and the chips patch.
  const filters = useLocatedFilters(search)
  const navigate = useNavigate({ from: Route.fullPath })
  const [typing, setTyping] = useState(false)
  const { view } = useFeedView()
  // No read of the feed up here any more: this component used to run a second
  // observer purely to shape the filter bar's facet pickers. The bar is now the
  // search box, which needs nothing from the page.

  // Only the URL's half of a patch reaches the URL: a patch of the location
  // alone has already changed the filters by writing the store, and navigating
  // for it would be a round trip to the same address. `prev` goes through the
  // same sieve, because it is not the validated search: the router hands over
  // the raw params merged with the validated ones, so a geo param that reached
  // this URL some other way would be re-emitted. `?utm_source=` and everything
  // else survives.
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
  // Wrapped so filter use is reported once per real change. Every control that
  // narrows this feed takes these, not the raw navigate above, which is what
  // keeps the reporting from depending on which control was used. On the
  // located filters, not the raw search: an `events filtered` event reports
  // where as well as what, and the location is no longer in the URL.
  const { apply } = useTrackedFilters(filters, navigateApply)

  // Up here rather than inside the column, because whether there is a third
  // column at all is what decides the width of the grid beside it.
  const { tags, pending: tagsPending } = useSearchTags()
  const tagColumn = tagsPending || tags.length > 0
  const grid = tagColumn ? SEARCH_FEED_GRID : EVENT_GRID
  // Offered to the track, spent only by the shapes inside it that draw no
  // heading of their own. Empty without the cloud beside it: at full width
  // there is no title row to start level with.
  const titleless = tagColumn ? TITLELESS_COLUMN_OFFSET : undefined

  return (
    <div className="flex flex-col gap-8">
      <WelcomeNudge />

      <section className="flex flex-col gap-1 pt-2">
        {typing ? (
          <TextLinesSkeleton widths={SUMMARY_LINE} />
        ) : (
          <Suspense fallback={<TextLinesSkeleton widths={SUMMARY_LINE} />}>
            <FeedSummary search={filters} />
          </Suspense>
        )}
      </section>

      <EventFilters
        search={filters}
        onApply={apply}
        onTypingChange={setTyping}
      />

      <InterestChips tag={search.tag} onApply={apply} />

      {/* Two tracks only while there is a cloud to fill the second: on a cold
          index the read comes back empty, and a reserved track would leave a
          third of the row blank for it. */}
      <div className={tagColumn ? SEARCH_COLUMNS : undefined}>
        <div>
          {typing ? (
            <EventGridSkeleton
              view={view}
              gridClassName={grid}
              titleless={titleless}
            />
          ) : (
            <Suspense
              fallback={
                <EventGridSkeleton
                  view={view}
                  gridClassName={grid}
                  titleless={titleless}
                />
              }
            >
              <EventResults
                search={filters}
                gridClassName={grid}
                titleless={titleless}
              />
            </Suspense>
          )}
        </div>
        {tagColumn ? (
          <SearchTags
            tags={tags}
            pending={tagsPending}
            tag={search.tag}
            onApply={apply}
          />
        ) : null}
      </div>
    </div>
  )
}

// Suspends on the same entry EventResults does, so the two resolve together —
// separate boundaries because the filter bar sits between them in the layout.
function FeedSummary({ search }: { search: Filters }) {
  const t = useTranslate()
  const locale = useLocale()
  const { data } = useSuspenseInfiniteQuery(eventsInfiniteQuery(search))
  // Summary fields are only present on the first (cursor-less) page, and a
  // suspense query always has one.
  const { total, matched, matchedExact } = data.pages[0]
  // A floor, not a count: the store stopped counting once the page was full,
  // because the rest would have cost a payload read each. "24+ match" is
  // honest. Grouped for the locale either way. `matchedExact` is in fact true
  // for every Postgres read today, so the plain branch is the common case and
  // not the "24+" one — which is the branch that was printing an ungrouped
  // total.
  const matchedLabel = matchedExact
    ? formatNumber(locale, matched)
    : `${formatNumber(locale, matched)}+`
  return (
    <p className="text-sm text-muted-foreground">
      {/* `?? 0` because `total` is optional on the payload. The previous
          version interpolated it bare into JSX, where an absent total rendered
          as nothing and left a hole at the front of the sentence. Plural
          selection needs a number either way. */}
      {t('common.aggregated', { count: total ?? 0 })}
      {hasActiveFilters(search)
        ? ` ${t('common.matchesFilters', { count: matched, label: matchedLabel })}`
        : ''}
    </p>
  )
}

function EventResults({
  search,
  gridClassName,
  titleless,
}: {
  search: Filters
  gridClassName: string
  titleless?: string
}) {
  const t = useTranslate()
  // Who is looking, for the cards' own menu — the root match already holds the
  // session, so this costs no read.
  const viewerDid = useLoaderData({ from: rootRouteId })?.did ?? null
  // Suspense on the *first* page only, which is what useSuspenseInfiniteQuery
  // means here: it throws through `defaultThrowOnError` on `data ===
  // undefined`, so a failed fetchNextPage comes back as `error` beside the
  // pages already rendered rather than unmounting them.
  const { data, error, fetchNextPage, hasNextPage, isFetchingNextPage } =
    useSuspenseInfiniteQuery(eventsInfiniteQuery(search))
  // Dedupe across pages as defense in depth (see dedupeByUri).
  const events = useMemo(
    () => dedupeByUri(data.pages.flatMap((p) => p.events)),
    [data.pages],
  )
  const hasFilters = hasActiveFilters(search)
  const { view } = useFeedView()

  // SSR and the first client render group in UTC so hydration matches the
  // server HTML structurally; the hook flips to the viewer's zone after mount.
  const timeZone = useViewerTimeZone()
  // The clock the sections were bucketed against, kept for the agenda's year
  // suffixes.
  const { sections, now } = useMemo(() => {
    const clock = new Date()
    return { sections: whenSections(events, clock, timeZone), now: clock }
  }, [events, timeZone])

  // The one state that draws nothing above the pager, so the pager's own
  // failure line is what has to start level with the cloud's title.
  const stranded = events.length === 0 && Boolean(error)
  return (
    <div className={cn('flex flex-col gap-8', stranded && titleless)}>
      {/* Three states, and `error` has to come before the empty one: a walk
          that failed with nothing to show must not also claim to be looking for
          more. The pager below states that failure and owns the retry. */}
      {events.length > 0 ? (
        <FeedBody
          view={view}
          sections={sections}
          timeZone={timeZone}
          now={now}
          gridClassName={gridClassName}
          titleless={titleless}
          viewerDid={viewerDid}
        />
      ) : error ? null : (
        <div className={cn(titleless, EMPTY_PANEL)}>
          {/* A page can come back empty with a cursor still to follow: a narrow
              filter whose first window of candidates all missed. That is a walk
              in progress, not an answer. */}
          {hasNextPage
            ? t('events.lookingForMore')
            : hasFilters
              ? t('events.noFilterMatches')
              : t('common.indexEmpty')}
        </div>
      )}

      <InfinitePager
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        failed={Boolean(error)}
        fetchNextPage={fetchNextPage}
      />
    </div>
  )
}
