import {
  keepPreviousData,
  useQuery,
  useSuspenseQuery,
} from '@tanstack/react-query'
import {
  ClientOnly,
  createFileRoute,
  rootRouteId,
  useLoaderData,
  useNavigate,
  useRouter,
} from '@tanstack/react-router'
import { Suspense, lazy, useCallback, useMemo, useState } from 'react'
import { LoaderCircleIcon } from 'lucide-react'
import { EventFilters } from '#/components/event-filters'
import { MapPinCard } from '#/components/map-pin-card'
import { MapSkeleton, TextLinesSkeleton } from '#/components/skeletons'
import { Button } from '#/components/ui/button'
import {
  hasActiveFilters,
  toUrlFilters,
  urlFilterPatch,
} from '#/lib/events/filter'
import { scrubLocationParams } from '#/lib/events/location-params'
import {
  locationSelectionOfRegion,
  saveLocationSelection,
  withStoredLocation,
} from '#/lib/events/location-selection'
import { readStoredLocation } from '#/lib/events/stored-location'
import { useLocatedFilters } from '#/lib/events/use-stored-location'
import { useTrackedFilters } from '#/lib/analytics/use-tracked-filters'
import { MAP_FRAME } from '#/lib/layout'
import { mapCoverageNote, mapScopeNote } from '#/lib/map/coverage'
import { mapEventsQuery } from '#/lib/map/queries'
import { useHydrated } from '#/lib/use-hydrated'
import { useLocateMe } from '#/lib/use-locate-me'
import { useViewerTimeZone } from '#/lib/use-viewer-timezone'
import type { ErrorComponentProps } from '@tanstack/react-router'
import type { EventFilters as Filters } from '#/lib/events/types'

// maplibre only exists in the browser and weighs more than the rest of the
// app put together, so it loads in its own chunk, on demand, for this route
// alone. ClientOnly keeps the dynamic import from being reached during SSR;
// Suspense covers the download.
const EventMap = lazy(() => import('#/components/event-map'))

// Hoisted: a fallback element is rebuilt on every render of the page that
// holds it, and the widths are what make this the same two lines tall as the
// counts it stands in for.
const COUNT_LINES = ['w-64', 'w-80']

// Map view per App View v0's desktop nav. Filters come from the same URL
// params and the same control bar as the event list, so switching between the
// two keeps the query intact — and from the same stored location, so it keeps
// where as well as what.
export const Route = createFileRoute('/map')({
  validateSearch: toUrlFilters,
  // Same legacy-coordinate scrub as /events (see there, VEN-1085). Before the
  // session read, so a redirecting document never waits on one it would throw
  // away; the await after it costs nothing extra — the pin read below is
  // keyed by the viewer and could not start sooner.
  beforeLoad: async ({ context, location }) => {
    scrubLocationParams('/map', location.search)
    return { user: await context.userPromise }
  },
  loaderDeps: ({ search }) => search,
  // Not awaited, since VEN-996: this was the slowest first byte in the app at
  // 2.2–2.5s in production, and every byte of it was a document waiting for
  // pin coordinates the heading, the filter bar and the map frame have no need
  // of. MapCounts suspends on the same entry under its own boundary and
  // router-ssr-query streams the counts in behind the shell; the map, being
  // client-only, was never in the response at all.
  //
  // Still ensureQueryData: it fetches an empty entry and leaves a filled one
  // alone, which is what a preload on hover wants, and the staleness re-read
  // belongs to MapCounts' own mount where useSuspenseQuery performs it.
  // Fire-and-forget is safe because the read that renders is MapCounts', and
  // a rejection surfaces there, to MapError.
  // The viewer reads straight off context since the session moved into root
  // beforeLoad (VEN-1047 follow-up); the chain on the parent match is gone.
  // Primed under the located filters, which is the entry MapCounts suspends
  // on: the stored selection is read from the request's cookie here and from
  // document.cookie in the component, so the two agree (VEN-1085).
  loader: ({ deps, context }) => {
    void context.queryClient.ensureQueryData(
      mapEventsQuery(
        context.user?.did ?? null,
        withStoredLocation(deps, readStoredLocation()),
      ),
    )
  },
  component: MapPage,
  pendingComponent: MapSkeleton,
  errorComponent: MapError,
})

function MapError({ reset }: ErrorComponentProps) {
  const router = useRouter()
  return (
    <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
      <p>The map couldn’t be loaded right now.</p>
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

// Only the two count lines stream. Everything else on this page is outside
// the boundary, and for two separate reasons:
//
//  - The map, because a suspended re-read on every filter change would tear
//    the WebGL context down and rebuild it, which is the most expensive thing
//    this page can do. Nothing is lost by it not streaming: it is
//    `ClientOnly`, so the SSR response never carried a map in the first
//    place.
//  - The filter bar, because a suspended boundary hides its subtree and drops
//    the caret out of the search box. The router's search params live in an
//    external store, so `startTransition` cannot defer that update and keep
//    the old tree up (measured on /events, where the same bar lives).
//
// Both read the same cache entry through one non-suspense observer, so the
// split costs no extra fetch — and the fallback is the same two lines tall as
// the text it replaces, so nothing below it moves when the counts land.
function MapPage() {
  const search = Route.useSearch()
  // What the pins are read under: these filters, searched where the stored
  // selection says (VEN-1085). A location picked in the header arrives here
  // as a store change rather than a navigation — see useLocatedFilters.
  const filters = useLocatedFilters(search)
  const navigate = useNavigate({ from: Route.fullPath })
  const viewerDid = useLoaderData({ from: rootRouteId })?.did ?? null
  const [typing, setTyping] = useState(false)
  // Non-suspense, deliberately: see above, and a background refetch failure
  // leaves the pins already on screen instead of unmounting the map.
  //
  // keepPreviousData is what makes that true across a *filter* change too.
  // Without it this observer has no data for the new key, so `pins` is empty
  // for the length of the read — and EventMap fits its camera to the pins it
  // is given, so an empty set eases the whole map out to the world view and
  // back again on every filter the viewer touches. The loader's await used to
  // hide that; nothing else does. Observer-level, so the entry MapCounts
  // suspends on is untouched.
  const { data, isPlaceholderData } = useQuery({
    ...mapEventsQuery(viewerDid, filters),
    placeholderData: keepPreviousData,
  })
  // Held off the hydration render, so the needs-location note below is absent
  // from the SSR markup and the first client render agrees with it. It used to
  // gate the filter bar's facet pickers as well, until VEN-1081 reduced the
  // bar to the search box. The map itself is unaffected either way: it is
  // ClientOnly, so it has no server markup to disagree with.
  const hydrated = useHydrated()
  const timeZone = useViewerTimeZone()
  // The open pin, tagged with the filter state it was opened under. Derived
  // rather than reset by an effect: a pin filtered away and then brought back
  // by clearing the filter would otherwise re-open its card unprompted.
  const [selected, setSelected] = useState<{
    token: string
    key: string
  } | null>(null)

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

  // Not a tracked filter change, because the viewer did not pick a filter.
  // The grant is a location selection like the header's Near Me, so it
  // persists the same way (VEN-1047) and reaches this page's read through the
  // store rather than through a navigation (VEN-1085) — which is also what
  // retires the `replace` that used to keep the restored URL out of history.
  //
  // Gated on the filters in force, so a filter chosen while the browser
  // prompt was open wins over a late grant.
  //
  // It used to carry a second gate, against overwriting an explicit
  // Anywhere. That guarded the ambient ask-once effect VEN-1063 removed:
  // with nothing locating unprompted any more, the only way here is a
  // press of the button below, and a press *is* the viewer replacing their
  // Anywhere.
  const { locateMe, locating, geoError } = useLocateMe((coords) => {
    if (hasActiveFilters(filters)) return
    saveLocationSelection(
      locationSelectionOfRegion({
        lat: coords.latitude,
        lng: coords.longitude,
      }),
    )
  })
  const needsLocation =
    hydrated && data?.scope === 'needs-location' && !isPlaceholderData
  // This page used to fire the browser's permission prompt by itself on
  // arrival, with no gesture behind it. VEN-1063 put an explainer in front of
  // that prompt — what the coordinates are for, and that they never leave the
  // browser — and the explainer is in the header control, which is on this
  // page too: a silent ask here would have raced it, and the browser's own
  // prompt would have landed on top of the sentence explaining it.
  //
  // So nothing on this page asks unprompted any more. A viewer with no
  // location gets the header's dialog on a first visit and LocationPrompt's
  // button below on every one after it, which is a press that says what it
  // will do. (A viewer who already granted permission does not reach either:
  // their stored selection is already in `filters`, so the pins are located
  // and `needs-location` is not the scope.)

  const pins = data?.pins ?? []
  // Identity of the filter state, so the map refits its camera when the
  // viewer changes what they asked for — the location included, which is why
  // this is the located filters and not the raw search — and not when a
  // refetch shifts the data underneath them. Stable because validateSearch
  // normalizes the params into a fixed key order and the stored location
  // merges onto the end of it.
  const fitToken = useMemo(() => JSON.stringify(filters), [filters])
  const selectedKey = selected?.token === fitToken ? selected.key : null
  // A filter change can drop the pin that was open; looking it up every
  // render means the card closes itself instead of needing an effect to
  // chase the selection.
  const selectedPin = pins.find((pin) => pin.key === selectedKey) ?? null

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-1 pt-2">
        <h1 className="font-display text-3xl font-bold tracking-tight">Map</h1>
        {typing ? (
          <TextLinesSkeleton widths={COUNT_LINES} />
        ) : (
          <Suspense fallback={<TextLinesSkeleton widths={COUNT_LINES} />}>
            <MapCounts viewerDid={viewerDid} search={filters} />
          </Suspense>
        )}
      </section>

      <EventFilters
        search={filters}
        onApply={apply}
        onTypingChange={setTyping}
      />

      {/* Sized against the viewport rather than a fixed height: the heading
          and filter bar above it are tall enough that a plain 70vh map hangs
          off the bottom of the fold, taking the pin card with it. */}
      <div className={MAP_FRAME}>
        {/* Not mounted until there are pins to frame. EventMap's first fit
            is instant and every later one animates, so mounting it empty
            would spend that one free fit on the world view and then ease
            into the real one. Only the first read can be in this state —
            keepPreviousData means `data` is never undefined again — so the
            map still never unmounts. */}
        <ClientOnly fallback={<MapPlaceholder />}>
          <Suspense fallback={<MapPlaceholder />}>
            {data === undefined ? (
              <MapPlaceholder />
            ) : (
              <EventMap
                pins={pins}
                fitToken={fitToken}
                pinsStale={isPlaceholderData}
                selectedKey={selectedKey}
                onSelect={(key) =>
                  setSelected(key ? { token: fitToken, key } : null)
                }
                className="size-full"
              />
            )}
          </Suspense>
        </ClientOnly>
        {needsLocation ? (
          <LocationPrompt
            locating={locating}
            error={geoError}
            onLocate={locateMe}
          />
        ) : null}
        {selectedPin ? (
          // Top-left: the zoom controls own the top-right, and a card pinned
          // to the bottom of a viewport-tall map is the first thing to fall
          // below the fold. The frame spans the whole map so the card has a
          // definite width and height to size itself against — shrink-wrapping
          // it instead left the card's own `100%` width resolving against its
          // content, so it came out a different width per venue. It is
          // pointer-events-none, so the map stays draggable everywhere the
          // card itself isn't, and items-start keeps the card its natural
          // height.
          <div className="pointer-events-none absolute inset-3 flex items-start">
            <MapPinCard
              pin={selectedPin}
              timeZone={timeZone}
              onClose={() => setSelected(null)}
            />
          </div>
        ) : null}
      </div>
    </div>
  )
}

// The only part of this page that waits: the totals and the coverage note.
// Suspends on the same entry MapPage observes, so the SSR response carries
// both without the document having waited for them (VEN-996).
function MapCounts({
  viewerDid,
  search,
}: {
  viewerDid: string | null
  search: Filters
}) {
  const { data } = useSuspenseQuery(mapEventsQuery(viewerDid, search))
  const filtered = hasActiveFilters(search)
  return (
    <>
      <p className="text-sm text-muted-foreground">
        {mapScopeNote(data, filtered)}
      </p>
      <p className="text-sm text-muted-foreground">
        {data.scope === 'needs-location'
          ? 'Share your location or pick a city to see what’s nearby.'
          : mapCoverageNote(data, filtered)}
      </p>
    </>
  )
}

// Over the empty map, for a viewer with no followed events and no filter. The
// browser's own prompt has already opened by the time this shows. This is the
// way back to it, and what explains the map if they dismiss it.
function LocationPrompt({
  locating,
  error,
  onLocate,
}: {
  locating: boolean
  error: string | null
  onLocate: () => void
}) {
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
      <div className="pointer-events-auto flex max-w-sm flex-col items-center gap-3 rounded-lg border bg-card p-6 text-center shadow-sm">
        <p className="font-semibold">
          Share your location to see events nearby
        </p>
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {error ?? 'Or pick a city in the filters above.'}
        </p>
        <Button onClick={onLocate} disabled={locating}>
          {locating ? 'Finding you…' : 'Use my location'}
        </Button>
      </div>
    </div>
  )
}

function MapPlaceholder() {
  return (
    <div className="flex size-full items-center justify-center bg-card">
      <LoaderCircleIcon
        className="size-6 animate-spin text-muted-foreground"
        aria-hidden
      />
      <span className="sr-only">Loading map…</span>
    </div>
  )
}
