import {
  keepPreviousData,
  useInfiniteQuery,
  useSuspenseInfiniteQuery,
} from '@tanstack/react-query'
import {
  createFileRoute,
  redirect,
  useNavigate,
  useRouter,
} from '@tanstack/react-router'
import { Suspense, useCallback, useMemo, useState } from 'react'
import { EventFilters } from '#/components/event-filters'
import { EventSections } from '#/components/event-sections'
import { InfinitePager } from '#/components/infinite-pager'
import { InterestChips, WelcomeNudge } from '#/components/onboarding'
import {
  EventGridSkeleton,
  FeedSkeleton,
  TextLinesSkeleton,
} from '#/components/skeletons'
import { whenSections } from '#/lib/display'
import { useTrackedFilters } from '#/lib/analytics/use-tracked-filters'
import { useHydrated } from '#/lib/use-hydrated'
import { useViewerTimeZone } from '#/lib/use-viewer-timezone'
import { Button } from '#/components/ui/button'
import {
  facetsState,
  hasActiveFilters,
  toEventFilters,
} from '#/lib/events/filter'
import { restoredLocationSearch } from '#/lib/events/location-restore'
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
  // The persisted location (VEN-1047): a location-less visit redirects to
  // the viewer's stored city or near-me coordinates before the loader runs,
  // so the first fetch is the located one — SSR document and client
  // navigation alike. An explicit clear stores Anywhere, which restores
  // nothing. `replace` keeps the location-less URL out of history, where
  // Back would re-enter this beforeLoad and bounce forward again.
  beforeLoad: async ({ search }) => {
    const restored = await restoredLocationSearch(search)
    if (restored) {
      throw redirect({ to: '/events', search: restored, replace: true })
    }
  },
  loaderDeps: ({ search }) => search,
  // Prime the first page in the shared query cache: SSR renders it, and
  // back-navigation finds every page loaded so far under the same key. The
  // resolved data is deliberately not returned — the component reads the
  // query cache, and returning it here would serialize the page into the
  // SSR payload a second time.
  //
  // Not awaited, since VEN-996. This was the worst first byte in the app —
  // 1.8s cold and 0.5–1.0s warm in production — because the whole document
  // waited on a feed page the shell had no need of. EventResults suspends on
  // the same entry under its own boundary now, so the shell and the frame
  // flush first and router-ssr-query streams the page in behind them.
  //
  // Still ensureInfiniteQueryData, and emphatically not the prefetch* /
  // fetch* pair the other streamed routes use: fetchInfiniteQuery on a stale
  // entry refetches *every page already loaded*, serially. With
  // `defaultPreload: 'intent'` that would make one hover over the All Events
  // link, 30s after a viewer had paged five deep, five serial server reads —
  // for a payload nothing is waiting on. ensure* fetches when the entry is
  // empty and does nothing when it isn't, which is exactly what a preload
  // wants; the staleness re-read belongs to the component's own mount, where
  // useSuspenseInfiniteQuery already performs it.
  //
  // Fire-and-forget is safe because the read that renders is the
  // component's; a rejection surfaces there, to FeedError.
  loader: ({ deps, context }) => {
    void context.queryClient.ensureInfiniteQueryData(eventsInfiniteQuery(deps))
  },
  component: AllEvents,
  pendingComponent: AllEventsPending,
  errorComponent: FeedError,
})

// Hoisted: a fallback element is rebuilt on every render of the page that
// holds it, and the width is what makes this the same line the count will be.
const SUMMARY_LINE = ['w-64']

// A failed page fetch rethrows out of useSuspenseInfiniteQuery; catch it at
// the route boundary with a retry instead of the router's default stack dump.
function FeedError({ reset }: ErrorComponentProps) {
  const router = useRouter()
  return (
    <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
      <p>The feed couldn’t be loaded right now.</p>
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

// Reached while this route's own component chunk downloads — the loader no
// longer waits for anything — so it stands in for the whole body at once.
function AllEventsPending() {
  return (
    <div className="flex flex-col gap-8">
      <WelcomeNudge />
      <FeedSkeleton />
    </div>
  )
}

// The frame, and the two boundaries that stream into it.
//
// What is in the frame is decided by one rule: anything that holds state the
// viewer is in the middle of using has to stay outside a boundary. A
// suspended boundary hides its subtree, which drops the caret out of the
// search box — and the router's search params live in an external store, so
// `startTransition` cannot defer that update and keep the old tree on screen
// (measured: the fallback paints and the input loses focus either way). The
// filter bar is therefore outside, reading the same cache entry through a
// second, non-suspense observer. It costs no extra fetch, and its only
// visible concession is that the facet pickers fill into a row that is
// already there rather than arriving with it.
//
// The summary line is inside, because "0 events aggregated from the open
// social web" is a false statement rather than an empty one, and it is a
// single line of text that holds nothing.
function AllEvents() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const [typing, setTyping] = useState(false)
  // The facets, from the first page the boundary below is suspended on. Both
  // observers read one entry, so whichever renders first starts the fetch and
  // the other joins it.
  //
  // keepPreviousData, because this half of the page is the half that must not
  // move: without it a filter change leaves this observer with no data for
  // the new key, the bar drops back to its pending state for the length of
  // the read, and the mode filter the viewer just set is unclearable from its
  // own control until it lands. Observer-level, so the entry the boundary
  // suspends on is untouched.
  const { data } = useInfiniteQuery({
    ...eventsInfiniteQuery(search),
    placeholderData: keepPreviousData,
  })
  // Held to the server's answer for the hydration render: the facet pickers
  // are Radix popovers, so the SSR pass emits placeholders for them (the
  // payload they are shaped by is still streaming) — and the query cache is
  // hydrated before React renders, so without this the first client render
  // would produce five comboboxes where the markup has five placeholders and
  // React would discard the whole tree. Nothing is lost by the wait: these
  // controls need JS to open at all, and the pre-hydration path this page
  // does support is the form above, which is unaffected.
  const first = useHydrated() ? data?.pages[0] : undefined

  const navigateApply = useCallback(
    (patch: Partial<Filters>) => {
      void navigate({
        search: (prev: Filters): Filters => ({ ...prev, ...patch }),
      })
    },
    [navigate],
  )
  const navigateClear = useCallback(
    () => void navigate({ search: {} }),
    [navigate],
  )
  // Wrapped so filter use is reported once per real change (VEN-1003). Every
  // control that narrows this feed takes these, not the raw navigate above —
  // that is what keeps the reporting from depending on which control was
  // used. See useTrackedFilters.
  const { apply, clear } = useTrackedFilters(
    search,
    navigateApply,
    navigateClear,
  )

  return (
    <div className="flex flex-col gap-8">
      <WelcomeNudge />

      <section className="flex flex-col gap-1 pt-2">
        {typing ? (
          <TextLinesSkeleton widths={SUMMARY_LINE} />
        ) : (
          <Suspense fallback={<TextLinesSkeleton widths={SUMMARY_LINE} />}>
            <FeedSummary search={search} />
          </Suspense>
        )}
      </section>

      <EventFilters
        search={search}
        facets={facetsState(first?.total)}
        onApply={apply}
        onClear={clear}
        onTypingChange={setTyping}
      />

      <InterestChips tag={search.tag} onApply={apply} />

      {typing ? (
        <EventGridSkeleton />
      ) : (
        <Suspense fallback={<EventGridSkeleton />}>
          <EventResults search={search} />
        </Suspense>
      )}
    </div>
  )
}

// The count line. Suspends on the same entry EventResults does, so the two
// resolve together — separate boundaries because the filter bar sits between
// them in the layout and must not be inside either.
function FeedSummary({ search }: { search: Filters }) {
  const { data } = useSuspenseInfiniteQuery(eventsInfiniteQuery(search))
  // Summary fields are only present on the first (cursor-less) page, and a
  // suspense query always has one.
  const { total, matched, matchedExact } = data.pages[0]
  // A floor, not a count: the store stopped counting once the page was full
  // because the rest would have cost a payload read each (see
  // EventsPayload.matchedExact). "24+ match" is honest; "24 match" would not
  // be.
  const matchedLabel = matchedExact ? `${matched}` : `${matched}+`
  return (
    <p className="text-sm text-muted-foreground">
      {total} events aggregated from the open social web.
      {hasActiveFilters(search) ? ` ${matchedLabel} match these filters.` : ''}
    </p>
  )
}

function EventResults({ search }: { search: Filters }) {
  // Suspense on the *first* page only, which is what useSuspenseInfiniteQuery
  // means here: it suspends while `data` is undefined and throws through
  // `defaultThrowOnError`, which is `data === undefined` — so a failed
  // fetchNextPage still comes back as `error` beside the pages already
  // rendered rather than rethrowing and unmounting them. That was the reason
  // this was a plain useInfiniteQuery before the loader stopped awaiting; it
  // is still the requirement, and it still holds.
  const { data, error, fetchNextPage, hasNextPage, isFetchingNextPage } =
    useSuspenseInfiniteQuery(eventsInfiniteQuery(search))
  // Dedupe across pages as defense in depth (see dedupeByUri).
  const events = useMemo(
    () => dedupeByUri(data.pages.flatMap((p) => p.events)),
    [data.pages],
  )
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
