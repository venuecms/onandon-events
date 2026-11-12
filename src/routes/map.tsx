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
import { useTranslate } from '#/lib/i18n/context'
import { mapCoverageNote, mapScopeNote } from '#/lib/map/coverage'
import { mapEventsQuery } from '#/lib/map/queries'
import { useHydrated } from '#/lib/use-hydrated'
import { useLocateMe } from '#/lib/use-locate-me'
import { useViewerTimeZone } from '#/lib/use-viewer-timezone'
import type { ErrorComponentProps } from '@tanstack/react-router'
import type { EventFilters as Filters } from '#/lib/events/types'

// maplibre only exists in the browser and weighs more than the rest of the app
// put together, so it loads in its own chunk for this route alone. ClientOnly
// keeps the dynamic import out of SSR; Suspense covers the download.
const EventMap = lazy(() => import('#/components/event-map'))

// Hoisted: a fallback element is rebuilt on every render of the page that holds
// it, and the widths are what make this the same two lines tall as the counts.
const COUNT_LINES = ['w-64', 'w-80']

// Filters come from the same URL params, the same control bar and the same stored
// location as the event list, so switching between the two keeps where as well
// as what.
export const Route = createFileRoute('/map')({
  validateSearch: toUrlFilters,
  // Same legacy-coordinate scrub as /events, before the session read, so a
  // redirecting document never waits on one it would throw away.
  beforeLoad: async ({ context, location }) => {
    scrubLocationParams('/map', location.search)
    return { user: await context.userPromise }
  },
  loaderDeps: ({ search }) => search,
  // Not awaited: this was the slowest first byte in the app at 2.2–2.5s, every byte
  // of it a document waiting for pin coordinates the heading, the filter bar and
  // the map frame have no need of.
  // Still ensureQueryData: it fetches an empty entry and leaves a filled one alone,
  // which is what a preload on hover wants. Fire-and-forget is safe because the
  // read that renders is MapCounts', and a rejection surfaces there.
  // Primed under the located filters, the entry MapCounts suspends on: the stored
  // selection is read from the request's cookie here and document.cookie in the
  // component, so the two agree.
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
  const t = useTranslate()
  const router = useRouter()
  return (
    <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
      <p>{t('map.loadError')}</p>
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

// Only the two count lines stream. The map is outside the boundary because a
// suspended re-read per filter change would tear the WebGL context down and
// rebuild it; the filter bar because a suspended boundary hides its subtree and
// drops the caret out of the search box.
// Both read the same cache entry through one non-suspense observer, so the split
// costs no extra fetch — and the fallback is the same two lines tall as the text
// it replaces.
function MapPage() {
  const t = useTranslate()
  const search = Route.useSearch()
  // What the pins are read under: these filters, searched where the stored
  // selection says. A location picked in the header arrives as a store change
  // rather than a navigation.
  const filters = useLocatedFilters(search)
  const navigate = useNavigate({ from: Route.fullPath })
  const viewerDid = useLoaderData({ from: rootRouteId })?.did ?? null
  const [typing, setTyping] = useState(false)
  // Non-suspense, deliberately: a background refetch failure leaves the pins
  // already on screen instead of unmounting the map.
  // keepPreviousData is what makes that true across a *filter* change too: without
  // it `pins` is empty for the length of the read, and EventMap fits its camera to
  // the pins it is given, so the map would ease out to the world view and back on
  // every filter. Observer-level, so the entry MapCounts suspends on is untouched.
  const { data, isPlaceholderData } = useQuery({
    ...mapEventsQuery(viewerDid, filters),
    placeholderData: keepPreviousData,
  })
  // Held off the hydration render, so the needs-location note below is absent from
  // the SSR markup and the first client render agrees with it.
  const hydrated = useHydrated()
  const timeZone = useViewerTimeZone()
  // The open pin, tagged with the filter state it was opened under. Derived rather
  // than reset by an effect: a pin filtered away and brought back by clearing the
  // filter would otherwise re-open its card unprompted.
  const [selected, setSelected] = useState<{
    token: string
    key: string
  } | null>(null)

  // Only the URL's half of a patch reaches the URL: a patch of the location alone
  // has already changed the filters by writing the store.
  // `prev` goes through the same sieve, because it is not the validated search: the
  // router hands over the raw params merged with the validated ones, so a stray geo
  // param would be re-emitted.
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
  // Wrapped so filter use is reported once per real change, by every control that
  // narrows this feed rather than the raw navigate above. On the located filters:
  // an `events filtered` event reports where as well as what.
  const { apply } = useTrackedFilters(filters, navigateApply)

  // Not a tracked filter change, because the viewer did not pick a filter. The
  // grant is a location selection like the header's Near Me, so it persists the
  // same way and reaches this page's read through the store.
  // Gated on the filters in force, so a filter chosen while the browser prompt was
  // open wins over a late grant. The only way here is a press of the button below,
  // and a press *is* the viewer replacing their Anywhere.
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
  // Nothing on this page asks unprompted: the explainer lives in the header
  // control, which is on this page too, so a silent ask here would race it and the
  // browser's prompt would land on top of the sentence explaining it.

  const pins = data?.pins ?? []
  // Identity of the filter state, so the map refits its camera when the viewer
  // changes what they asked for — the location included, which is why this is the
  // located filters — and not when a refetch shifts the data underneath them.
  // Stable because validateSearch normalizes the params into a fixed key order.
  const fitToken = useMemo(() => JSON.stringify(filters), [filters])
  const selectedKey = selected?.token === fitToken ? selected.key : null
  // A filter change can drop the pin that was open; looking it up every render
  // means the card closes itself instead of needing an effect to chase it.
  const selectedPin = pins.find((pin) => pin.key === selectedKey) ?? null

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-1 pt-2">
        <h1 className="font-display text-3xl font-bold tracking-tight">
          {t('map.title')}
        </h1>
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
          off the bottom of the fold. */}
      <div className={MAP_FRAME}>
        {/* Not mounted until there are pins to frame: EventMap's first fit is
            instant and every later one animates, so mounting it empty would
            spend that free fit on the world view. Only the first read can be
            in this state, so the map still never unmounts. */}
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
          // Top-left: the zoom controls own the top-right, and a card pinned to the
          // bottom of a viewport-tall map is the first thing to fall below the fold.
          // The frame spans the whole map so the card has a definite width to size
          // itself against, pointer-events-none keeps the map draggable everywhere
          // the card isn't, and items-start keeps the card its natural height.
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
// Suspends on the same entry MapPage observes, so the SSR response carries both
// without the document having waited for them.
function MapCounts({
  viewerDid,
  search,
}: {
  viewerDid: string | null
  search: Filters
}) {
  const t = useTranslate()
  const { data } = useSuspenseQuery(mapEventsQuery(viewerDid, search))
  const filtered = hasActiveFilters(search)
  return (
    <>
      <p className="text-sm text-muted-foreground">
        {mapScopeNote(t, data, filtered)}
      </p>
      <p className="text-sm text-muted-foreground">
        {data.scope === 'needs-location'
          ? t('map.needsLocation')
          : mapCoverageNote(t, data, filtered)}
      </p>
    </>
  )
}

// Over the empty map, for a viewer with no followed events and no filter: the way
// back to the browser's own prompt, and what explains the map if they dismiss it.
function LocationPrompt({
  locating,
  error,
  onLocate,
}: {
  locating: boolean
  error: string | null
  onLocate: () => void
}) {
  const t = useTranslate()
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
      <div className="pointer-events-auto flex max-w-sm flex-col items-center gap-3 rounded-lg border bg-card p-6 text-center shadow-sm">
        <p className="font-semibold">{t('map.shareLocation')}</p>
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {error ?? t('map.orPickCity')}
        </p>
        <Button onClick={onLocate} disabled={locating}>
          {locating ? t('map.findingYou') : t('map.useMyLocation')}
        </Button>
      </div>
    </div>
  )
}

function MapPlaceholder() {
  const t = useTranslate()
  return (
    <div className="flex size-full items-center justify-center bg-card">
      <LoaderCircleIcon
        className="size-6 animate-spin text-muted-foreground"
        aria-hidden
      />
      <span className="sr-only">{t('map.loading')}</span>
    </div>
  )
}
