import {
  keepPreviousData,
  useQuery,
  useSuspenseQuery,
} from '@tanstack/react-query'
import {
  ClientOnly,
  createFileRoute,
  Link,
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
import { hasActiveFilters, urlFilterPatch } from '#/lib/events/filter'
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
import { mapFitToken } from '#/lib/map/points'
import { mapEventsQuery } from '#/lib/map/queries'
import {
  mapFilters,
  mapScopeDid,
  mapScopeParams,
  mapScopeToggle,
  toMapSearch,
} from '#/lib/map/scope'
import { useHydrated } from '#/lib/use-hydrated'
import { useLocateMe } from '#/lib/use-locate-me'
import { useViewerTimeZone } from '#/lib/use-viewer-timezone'
import type { ErrorComponentProps } from '@tanstack/react-router'
import type { EventFilters as Filters } from '#/lib/events/types'
import type { MapSearch } from '#/lib/map/scope'

// maplibre is browser-only and heavy: its own chunk, kept out of SSR.
const EventMap = lazy(() => import('#/components/event-map'))

const COUNT_LINES = ['w-64', 'w-80']

// toMapSearch is toUrlFilters plus the scope flag, so the location still never
// reaches a URL (scope.test.ts holds it to that).
export const Route = createFileRoute('/map')({
  validateSearch: toMapSearch,
  // Before the session read, so a redirecting document never waits on it.
  beforeLoad: async ({ context, location }) => {
    scrubLocationParams('/map', location.search)
    return { user: await context.userPromise }
  },
  loaderDeps: ({ search }) => search,
  // Not awaited: nothing but the counts needs the pins, and awaiting held the
  // first byte for seconds.
  loader: ({ deps, context }) => {
    void context.queryClient.ensureQueryData(
      mapEventsQuery(
        mapScopeDid(deps, context.user?.did ?? null),
        withStoredLocation(mapFilters(deps), readStoredLocation()),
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

// Only the counts stream. A suspending map would tear down its WebGL context per
// filter change, and a suspending filter bar would drop the search box's caret.
function MapPage() {
  const t = useTranslate()
  const search = Route.useSearch()
  const urlFilters = useMemo(() => mapFilters(search), [search])
  const filters = useLocatedFilters(urlFilters)
  const navigate = useNavigate({ from: Route.fullPath })
  const viewerDid = useLoaderData({ from: rootRouteId })?.did ?? null
  const scopeDid = mapScopeDid(search, viewerDid)
  const [typing, setTyping] = useState(false)
  // Non-suspense with keepPreviousData, so a refetch failure or filter change
  // never empties the pins (EventMap would refit to the world and back).
  const { data, isPlaceholderData } = useQuery({
    ...mapEventsQuery(scopeDid, filters),
    placeholderData: keepPreviousData,
  })
  const hydrated = useHydrated()
  const timeZone = useViewerTimeZone()
  // Tagged with its filter state rather than reset by an effect, so a pin
  // filtered away and back doesn't reopen its card.
  const [selected, setSelected] = useState<{
    token: string
    key: string
  } | null>(null)

  // Only the URL's half of a patch reaches the URL. `prev` goes through the same
  // sieve because the router merges raw params into it.
  const navigateApply = useCallback(
    (patch: Partial<Filters>) => {
      const urlHalf = urlFilterPatch(patch)
      if (Object.keys(urlHalf).length === 0) return
      void navigate({
        // `following` is scope, not a filter: narrowing the followed map keeps
        // it followed, and spelled out so that isn't left to the sieve's
        // leftovers.
        search: (prev: MapSearch): MapSearch => ({
          ...urlFilterPatch(prev),
          ...urlHalf,
          following: prev.following,
        }),
      })
    },
    [navigate],
  )
  const { apply } = useTrackedFilters(filters, navigateApply)

  // Not a tracked filter change. Gated on the filters in force, so a filter
  // chosen while the prompt was open wins over a late grant.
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
  // Never ask unprompted: the header control's explainer is on this page too.

  const pins = data?.pins ?? []
  // Refits on a change of request (location and scope included), not on a refetch.
  const fitToken = useMemo(
    () => mapFitToken(scopeDid, filters),
    [scopeDid, filters],
  )
  const selectedKey = selected?.token === fitToken ? selected.key : null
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
            <MapCounts
              scopeDid={scopeDid}
              filters={filters}
              search={search}
              signedIn={viewerDid !== null}
            />
          </Suspense>
        )}
      </section>

      <EventFilters
        search={filters}
        onApply={apply}
        onTypingChange={setTyping}
        carryParams={mapScopeParams(search)}
      />

      <div className={MAP_FRAME}>
        {/* Not mounted until there are pins: the first fit is instant and later
    ones animate, so mounting empty would waste it on the world view. */}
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
          // Top-left: zoom controls own the top-right, and the bottom falls below the fold.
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

function MapCounts({
  scopeDid,
  filters,
  search,
  signedIn,
}: {
  scopeDid: string | null
  filters: Filters
  search: MapSearch
  signedIn: boolean
}) {
  const t = useTranslate()
  const { data } = useSuspenseQuery(mapEventsQuery(scopeDid, filters))
  const filtered = hasActiveFilters(filters)
  const toggle = mapScopeToggle(search, signedIn)
  return (
    <>
      {/* Inline rather than a flex row: the note is a sentence, and the link
          has to wrap with it on a phone. */}
      <p className="text-sm text-muted-foreground">
        {mapScopeNote(t, data, filtered)}{' '}
        {toggle ? (
          <Link
            to="/map"
            search={toggle.search}
            className="underline underline-offset-2 hover:text-foreground"
          >
            {t(toggle.labelKey)}
          </Link>
        ) : null}
      </p>
      <p className="text-sm text-muted-foreground">
        {data.scope === 'needs-location'
          ? t('map.needsLocation')
          : mapCoverageNote(t, data, filtered)}
      </p>
    </>
  )
}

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
