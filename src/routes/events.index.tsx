import { useInfiniteQuery } from '@tanstack/react-query'
import { createFileRoute, useNavigate, useRouter } from '@tanstack/react-router'
import { useCallback, useMemo } from 'react'
import { EventFilters } from '#/components/event-filters'
import { EventSections } from '#/components/event-sections'
import { InfinitePager } from '#/components/infinite-pager'
import { InterestChips, WelcomeNudge } from '#/components/onboarding'
import { whenSections } from '#/lib/display'
import { useViewerTimeZone } from '#/lib/use-viewer-timezone'
import { Button } from '#/components/ui/button'
import { hasActiveFilters, toEventFilters } from '#/lib/events/filter'
import { dedupeByUri } from '#/lib/events/page'
import { eventsInfiniteQuery } from '#/lib/events/queries'
import type { ErrorComponentProps } from '@tanstack/react-router'
import type { EventFilters as Filters } from '#/lib/events/types'

// All Events: the whole index, and the only route that owns the filter params
// (/map reads the same ones, and carries them across when the viewer switches
// between the two). A route of its own rather than a redirect target off `/`,
// which is For You now — a bookmark, a reload, or a shared filtered URL has to
// land back on this feed (VEN-975).
export const Route = createFileRoute('/events/')({
  // toEventFilters is the single normalizer for filter params; it runs on
  // every navigation, so apply() below can patch the search object raw.
  validateSearch: toEventFilters,
  loaderDeps: ({ search }) => search,
  // Prime the first page in the shared query cache: SSR renders it, and
  // back-navigation finds every page loaded so far under the same key. The
  // resolved data is deliberately not returned — the component reads the
  // query cache, and returning it here would serialize the page into the
  // SSR payload a second time.
  loader: async ({ deps, context }) => {
    await context.queryClient.ensureInfiniteQueryData(eventsInfiniteQuery(deps))
  },
  component: AllEvents,
  errorComponent: FeedError,
})

// A failed page fetch rethrows out of useSuspenseInfiniteQuery; catch it at
// the route boundary with a retry instead of the router's default stack dump.
function FeedError({ reset }: ErrorComponentProps) {
  const router = useRouter()
  return (
    <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
      <p>The feed couldn’t be loaded right now.</p>
      <Button
        variant="outline"
        className="mt-4 rounded-full"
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

function AllEvents() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  // Non-suspense on purpose: a failed fetchNextPage must degrade to an
  // inline "load more" error instead of rethrowing and unmounting every
  // already-rendered page. The loader guarantees the cache is primed, so
  // `data` is only ever missing if the loader itself failed — which the
  // route errorComponent already handles.
  const { data, error, fetchNextPage, hasNextPage, isFetchingNextPage } =
    useInfiniteQuery(eventsInfiniteQuery(search))
  const pages = useMemo(() => data?.pages ?? [], [data])
  // Dedupe across pages as defense in depth (see dedupeByUri).
  const events = useMemo(
    () => dedupeByUri(pages.flatMap((p) => p.events)),
    [pages],
  )
  // Summary fields are only present on the first (cursor-less) page.
  const {
    total = 0,
    modes = [],
    matched = 0,
    matchedExact = true,
  } = pages[0] ?? {}
  // A floor, not a count: the store stopped counting once the page was full
  // because the rest would have cost a payload read each (see
  // EventsPayload.matchedExact). "24+ match" is honest; "24 match" would not
  // be.
  const matchedLabel = matchedExact ? `${matched}` : `${matched}+`

  const apply = useCallback(
    (patch: Partial<Filters>) => {
      void navigate({
        search: (prev: Filters): Filters => ({ ...prev, ...patch }),
      })
    },
    [navigate],
  )
  const clear = useCallback(() => void navigate({ search: {} }), [navigate])

  const hasFilters = hasActiveFilters(search)

  // SSR and first client render group in UTC so hydration matches the
  // server HTML structurally; the hook flips to the viewer's zone after
  // mount and the sections re-render once with local days.
  const timeZone = useViewerTimeZone()
  const sections = useMemo(
    () => whenSections(events, new Date(), timeZone),
    [events, timeZone],
  )

  return (
    <div className="flex flex-col gap-8">
      <WelcomeNudge />

      <section className="flex flex-col gap-1 pt-2">
        <p className="text-sm text-muted-foreground">
          {total} events aggregated from the open social web.
          {hasFilters ? ` ${matchedLabel} match these filters.` : ''}
        </p>
      </section>

      <EventFilters
        search={search}
        modes={modes}
        showFacets={total > 0}
        onApply={apply}
        onClear={clear}
      />

      <InterestChips tag={search.tag} onApply={apply} />

      {/* Three states, and `error` has to come before the empty one: a walk
          that failed with nothing to show must not also claim to be looking
          for more, because it has stopped. The pager below states that
          failure and owns the retry, so nothing is rendered here for it. */}
      {events.length > 0 ? (
        <EventSections sections={sections} timeZone={timeZone} />
      ) : error ? null : (
        <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
          {/* A page can come back empty with a cursor still to follow: a
              narrow filter whose first window of candidates all missed. That
              is a walk in progress, not an answer, so it must not read as
              one — the sentinel below is already fetching the next window. */}
          {hasNextPage
            ? 'Looking for more events…'
            : hasFilters
              ? 'No events match these filters yet.'
              : 'No events in the index yet — check back soon.'}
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
