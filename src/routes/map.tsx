import { useQuery } from '@tanstack/react-query'
import {
  ClientOnly,
  createFileRoute,
  useNavigate,
  useRouter,
} from '@tanstack/react-router'
import { Suspense, lazy, useCallback, useMemo, useState } from 'react'
import { LoaderCircleIcon } from 'lucide-react'
import { EventFilters } from '#/components/event-filters'
import { MapPinCard } from '#/components/map-pin-card'
import { Button } from '#/components/ui/button'
import { hasActiveFilters, toEventFilters } from '#/lib/events/filter'
import { mapCoverageNote } from '#/lib/map/coverage'
import { mapEventsQuery } from '#/lib/map/queries'
import { useViewerTimeZone } from '#/lib/use-viewer-timezone'
import type { ErrorComponentProps } from '@tanstack/react-router'
import type { EventFilters as Filters } from '#/lib/events/types'

// maplibre only exists in the browser and weighs more than the rest of the
// app put together, so it loads in its own chunk, on demand, for this route
// alone. ClientOnly keeps the dynamic import from being reached during SSR;
// Suspense covers the download.
const EventMap = lazy(() => import('#/components/event-map'))

// Map view per App View v0's desktop nav. Filters come from the same URL
// params and the same control bar as the event list, so switching between the
// two keeps the query intact.
export const Route = createFileRoute('/map')({
  validateSearch: toEventFilters,
  loaderDeps: ({ search }) => search,
  loader: async ({ deps, context }) => {
    await context.queryClient.ensureQueryData(mapEventsQuery(deps))
  },
  component: MapPage,
  errorComponent: MapError,
})

function MapError({ reset }: ErrorComponentProps) {
  const router = useRouter()
  return (
    <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
      <p>The map couldn’t be loaded right now.</p>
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

function MapPage() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  // The loader primed this; useQuery (not suspense) so a background refetch
  // failure leaves the pins already on screen instead of unmounting the map.
  const { data } = useQuery(mapEventsQuery(search))
  const timeZone = useViewerTimeZone()
  // The open pin, tagged with the filter state it was opened under. Derived
  // rather than reset by an effect: a pin filtered away and then brought back
  // by clearing the filter would otherwise re-open its card unprompted.
  const [selected, setSelected] = useState<{
    token: string
    key: string
  } | null>(null)

  const apply = useCallback(
    (patch: Partial<Filters>) => {
      void navigate({
        search: (prev: Filters): Filters => ({ ...prev, ...patch }),
      })
    },
    [navigate],
  )
  const clear = useCallback(() => void navigate({ search: {} }), [navigate])

  const pins = data?.pins ?? []
  const total = data?.total ?? 0
  const filtered = hasActiveFilters(search)
  // Identity of the filter state, so the map refits its camera when the
  // viewer changes what they asked for and not when a refetch shifts the
  // data underneath them. Stable because validateSearch normalizes the
  // params into a fixed key order.
  const fitToken = useMemo(() => JSON.stringify(search), [search])
  const selectedKey = selected?.token === fitToken ? selected.key : null
  // A filter change can drop the pin that was open; looking it up every
  // render means the card closes itself instead of needing an effect to
  // chase the selection.
  const selectedPin = pins.find((pin) => pin.key === selectedKey) ?? null

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-1 pt-2">
        <h1 className="font-display text-3xl font-bold tracking-tight">Map</h1>
        <p className="text-sm text-muted-foreground">
          {total} events aggregated from the open social web.
          {filtered && data ? ` ${data.matched} match these filters.` : ''}
        </p>
        {data ? (
          <p className="text-sm text-muted-foreground">
            {mapCoverageNote(data, filtered)}
          </p>
        ) : null}
      </section>

      <EventFilters
        search={search}
        modes={data?.modes ?? []}
        showFacets={total > 0}
        onApply={apply}
        onClear={clear}
      />

      {/* Sized against the viewport rather than a fixed height: the heading
          and filter bar above it are tall enough that a plain 70vh map hangs
          off the bottom of the fold, taking the pin card with it. */}
      <div className="relative h-[clamp(22rem,calc(100vh-24rem),44rem)] overflow-hidden rounded-lg ring-1 ring-border">
        <ClientOnly fallback={<MapPlaceholder />}>
          <Suspense fallback={<MapPlaceholder />}>
            <EventMap
              pins={pins}
              fitToken={fitToken}
              selectedKey={selectedKey}
              onSelect={(key) =>
                setSelected(key ? { token: fitToken, key } : null)
              }
              className="size-full"
            />
          </Suspense>
        </ClientOnly>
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
