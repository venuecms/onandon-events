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

// A route of its own, not a redirect target off `/`: bookmarks and shared
// filtered URLs must land back here.
export const Route = createFileRoute('/events/')({
  // The one normalizer for URL params, run on every navigation, so apply() can
  // patch the search raw.
  validateSearch: toUrlFilters,
  beforeLoad: locationParamScrub('/events'),
  loaderDeps: ({ search }) => search,
  // Not awaited. ensureInfiniteQueryData, not fetchInfiniteQuery, which would
  // refetch every loaded page serially on a stale entry.
  loader: ({ deps, context }) => {
    void context.queryClient.ensureInfiniteQueryData(
      eventsInfiniteQuery(withStoredLocation(deps, readStoredLocation())),
    )
  },
  component: AllEvents,
  pendingComponent: AllEventsPending,
  errorComponent: FeedError,
})

const SUMMARY_LINE = ['w-64']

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

function AllEventsPending() {
  const { view } = useFeedView()
  return (
    <div className="flex flex-col gap-8">
      <WelcomeNudge />
      <FeedSkeleton view={view} />
    </div>
  )
}

// The filter bar stays outside the boundaries: a suspended boundary hides its
// subtree, dropping the search box's caret, and router search can't be deferred.
function AllEvents() {
  const search = Route.useSearch()
  const filters = useLocatedFilters(search)
  const navigate = useNavigate({ from: Route.fullPath })
  const [typing, setTyping] = useState(false)
  const { view } = useFeedView()
  // Only the URL's half of a patch reaches the URL. `prev` goes through the same
  // sieve because the router merges raw params into it.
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
  // Every filtering control goes through this, so each real change is reported once.
  const { apply } = useTrackedFilters(filters, navigateApply)

  // Up here because whether the tag column exists decides the grid's width.
  const { tags, pending: tagsPending } = useSearchTags()
  const tagColumn = tagsPending || tags.length > 0
  const grid = tagColumn ? SEARCH_FEED_GRID : EVENT_GRID
  // Empty without the tag cloud: at full width there's no title row to align with.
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

      {/* Two tracks only while there's a cloud, or a cold index leaves a blank third. */}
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

// Separate boundary from EventResults because the filter bar sits between them.
function FeedSummary({ search }: { search: Filters }) {
  const t = useTranslate()
  const locale = useLocale()
  const { data } = useSuspenseInfiniteQuery(eventsInfiniteQuery(search))
  const { total, matched, matchedExact } = data.pages[0]
  // A floor, not a count, when inexact: the store stops counting at a full page.
  const matchedLabel = matchedExact
    ? formatNumber(locale, matched)
    : `${formatNumber(locale, matched)}+`
  return (
    <p className="text-sm text-muted-foreground">
      {/* `total` is optional on the payload. */}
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
  const viewerDid = useLoaderData({ from: rootRouteId })?.did ?? null
  // Suspends on the first page only: a failed fetchNextPage comes back as `error`
  // beside the rendered pages rather than unmounting them.
  const { data, error, fetchNextPage, hasNextPage, isFetchingNextPage } =
    useSuspenseInfiniteQuery(eventsInfiniteQuery(search))
  const events = useMemo(
    () => dedupeByUri(data.pages.flatMap((p) => p.events)),
    [data.pages],
  )
  const hasFilters = hasActiveFilters(search)
  const { view } = useFeedView()

  const timeZone = useViewerTimeZone()
  const { sections, now } = useMemo(() => {
    const clock = new Date()
    return { sections: whenSections(events, clock, timeZone), now: clock }
  }, [events, timeZone])

  // The one state with nothing above the pager, so its failure line aligns with the cloud.
  const stranded = events.length === 0 && Boolean(error)
  return (
    <div className={cn('flex flex-col gap-8', stranded && titleless)}>
      {/* `error` first: a failed walk must not claim to be looking for more. */}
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
          {/* An empty page with a cursor is a walk in progress, not an answer. */}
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
