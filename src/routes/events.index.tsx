import { useSuspenseInfiniteQuery } from '@tanstack/react-query'
import { createFileRoute, useNavigate, useRouter } from '@tanstack/react-router'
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
// (/map reads the same ones, and carries them across when the viewer switches
// between the two). A route of its own rather than a redirect target off `/`,
// which is For You now — a bookmark, a reload, or a shared filtered URL has to
// land back on this feed (VEN-975).
export const Route = createFileRoute('/events/')({
  // toUrlFilters is the single normalizer for the params a URL may carry; it
  // runs on every navigation, so apply() below can patch the search object
  // raw. Where the viewer is searching is deliberately not among them
  // (VEN-1085) — that comes off the stored selection, below.
  validateSearch: toUrlFilters,
  // And a legacy link's coordinates come off the address bar entirely, before
  // anything renders (see location-params.ts).
  beforeLoad: locationParamScrub('/events'),
  loaderDeps: ({ search }) => search,
  // Prime the first page in the shared query cache. The resolved data is not
  // returned: the component reads the cache, and returning it here would
  // serialize the page into the SSR payload a second time.
  //
  // Not awaited — this was the worst first byte in the app, 1.8s cold, because
  // the document waited on a feed page the shell had no need of. EventResults
  // suspends on the same entry under its own boundary instead.
  //
  // ensureInfiniteQueryData, not the prefetch*/fetch* pair the other streamed
  // routes use: fetchInfiniteQuery on a stale entry refetches *every page
  // already loaded*, serially, so one hover after paging five deep would be
  // five serial reads for a payload nothing awaits. ensure* fetches only when
  // the entry is empty; the staleness re-read belongs to the component's mount.
  //
  // Fire-and-forget is safe because the read that renders is the component's,
  // and a rejection surfaces there.
  //
  // Primed under the located filters, the entry the component suspends on: the
  // stored selection is read from the request's cookie here and
  // document.cookie there, so the two agree.
  loader: ({ deps, context }) => {
    void context.queryClient.ensureInfiniteQueryData(
      eventsInfiniteQuery(withStoredLocation(deps, readStoredLocation())),
    )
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
// filter bar is therefore outside. It used to read the same cache entry
// through a second, non-suspense observer to shape its facet pickers; with
// those gone (VEN-1081) it reads nothing at all, so being outside the
// boundary now costs neither a fetch nor a concession.
//
// The summary line is inside, because "0 events aggregated from the open
// social web" is a false statement rather than an empty one, and it is a
// single line of text that holds nothing.
function AllEvents() {
  const search = Route.useSearch()
  // What the feed actually reads: these filters, searched where the stored
  // selection says (VEN-1085). The URL carries no location, so a pick in the
  // header arrives here as a store change rather than a navigation — see
  // useLocatedFilters. `search` is still what the bar and the chips patch.
  const filters = useLocatedFilters(search)
  const navigate = useNavigate({ from: Route.fullPath })
  const [typing, setTyping] = useState(false)
  // No read of the feed up here any more (VEN-1081). This component used to
  // run a second observer on the first page purely to shape the filter bar's
  // facet pickers — and with it a hydration gate, because the pickers are
  // Radix popovers whose SSR markup was placeholders. The bar is now the
  // search box, which needs nothing from the page, so the only observer left
  // is the one the Suspense boundary below suspends on.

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
  // Wrapped so filter use is reported once per real change (VEN-1003). Every
  // control that narrows this feed takes these, not the raw navigate above —
  // that is what keeps the reporting from depending on which control was
  // used. See useTrackedFilters.
  // On the located filters, not the raw search: an `events filtered` event
  // reports where as well as what, and the location is no longer in the URL
  // this navigate patches.
  const { apply } = useTrackedFilters(filters, navigateApply)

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

      {typing ? (
        <EventGridSkeleton />
      ) : (
        <Suspense fallback={<EventGridSkeleton />}>
          <EventResults search={filters} />
        </Suspense>
      )}
    </div>
  )
}

// The count line. Suspends on the same entry EventResults does, so the two
// resolve together — separate boundaries because the filter bar sits between
// them in the layout and must not be inside either.
function FeedSummary({ search }: { search: Filters }) {
  const t = useTranslate()
  const locale = useLocale()
  const { data } = useSuspenseInfiniteQuery(eventsInfiniteQuery(search))
  // Summary fields are only present on the first (cursor-less) page, and a
  // suspense query always has one.
  const { total, matched, matchedExact } = data.pages[0]
  // A floor, not a count: the store stopped counting once the page was full
  // because the rest would have cost a payload read each (see
  // EventsPayload.matchedExact). "24+ match" is honest; "24 match" would not
  // be.
  // Grouped for the locale either way. `matchedExact` is in fact true for
  // every Postgres read today, so the plain branch is the common case and not
  // the "24+" one — which is the branch that was printing an ungrouped total.
  const matchedLabel = matchedExact
    ? formatNumber(locale, matched)
    : `${formatNumber(locale, matched)}+`
  return (
    <p className="text-sm text-muted-foreground">
      {/* `?? 0` because `total` is optional on the payload. It is always
          present on the first page in practice, which is the only page this
          reads — but the previous version interpolated it bare into JSX,
          where an absent total rendered as nothing and left " events
          aggregated from the open social web." with a hole at the front.
          Plural selection needs a number either way. */}
      {t('common.aggregated', { count: total ?? 0 })}
      {hasActiveFilters(search)
        ? ` ${t('common.matchesFilters', { count: matched, label: matchedLabel })}`
        : ''}
    </p>
  )
}

function EventResults({ search }: { search: Filters }) {
  const t = useTranslate()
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
