import { useInfiniteQuery } from '@tanstack/react-query'
import {
  createFileRoute,
  redirect,
  useNavigate,
  useRouter,
} from '@tanstack/react-router'
import { hasSessionCookie } from '#/lib/auth/functions'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { LoaderCircleIcon } from 'lucide-react'
import { EventFilters } from '#/components/event-filters'
import { EventSections } from '#/components/event-sections'
import { InterestChips, WelcomeNudge } from '#/components/onboarding'
import { whenSections } from '#/lib/display'
import { useViewerTimeZone } from '#/lib/use-viewer-timezone'
import { Button } from '#/components/ui/button'
import {
  hasActiveFilters,
  hasFilterParams,
  toEventFilters,
} from '#/lib/events/filter'
import { dedupeByUri } from '#/lib/events/page'
import { eventsInfiniteQuery } from '#/lib/events/queries'
import type { ErrorComponentProps } from '@tanstack/react-router'
import type { EventFilters as Filters } from '#/lib/events/types'

export const Route = createFileRoute('/')({
  // toEventFilters is the single normalizer for filter params; it runs on
  // every navigation, so apply() below can patch the search object raw.
  validateSearch: toEventFilters,
  // For You is the landing page for a signed-in viewer, not All Events —
  // but only on the initial page load (SSR), and only for the bare URL:
  // any search param (even a non-narrowing one like a lone radius) is a
  // deliberate destination, and client-side navigations are the viewer
  // choosing the All Events tab, which must stay reachable. Cookie
  // *presence* decides, not a KV read — this is the highest-traffic SSR
  // path, and a dead grant only lands the viewer on For You's signed-out
  // hero, which offers sign-in.
  beforeLoad: async ({ search }) => {
    if (typeof document !== 'undefined') return
    if (hasFilterParams(search)) return
    if (await hasSessionCookie().catch(() => false)) {
      throw redirect({ to: '/feed' })
    }
  },
  loaderDeps: ({ search }) => search,
  // Prime the first page in the shared query cache: SSR renders it, and
  // back-navigation finds every page loaded so far under the same key. The
  // resolved data is deliberately not returned — the component reads the
  // query cache, and returning it here would serialize the page into the
  // SSR payload a second time.
  loader: async ({ deps, context }) => {
    await context.queryClient.ensureInfiniteQueryData(eventsInfiniteQuery(deps))
  },
  component: Home,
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

function Home() {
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

  // Infinite scroll: load the next page when the sentinel below the grid
  // approaches the viewport. rootMargin starts the fetch before the user
  // actually reaches the end.
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const el = sentinelRef.current
    if (!el || !hasNextPage) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          // cancelRefetch: false makes this a no-op while a page fetch is in
          // flight, so the observer doesn't need rebuilding per fetch cycle.
          void fetchNextPage({ cancelRefetch: false })
        }
      },
      { rootMargin: '600px' },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [hasNextPage, fetchNextPage])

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

      {events.length === 0 ? (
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
      ) : (
        <EventSections sections={sections} timeZone={timeZone} />
      )}

      {error && events.length > 0 ? (
        <p className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
          Couldn’t load more events.
          <button
            type="button"
            onClick={() => void fetchNextPage()}
            className="underline underline-offset-2 hover:text-foreground"
          >
            Retry
          </button>
        </p>
      ) : hasNextPage ? (
        <div ref={sentinelRef} className="flex justify-center py-6" aria-hidden>
          {isFetchingNextPage ? (
            <LoaderCircleIcon
              className="size-5 animate-spin text-muted-foreground"
              aria-hidden
            />
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
