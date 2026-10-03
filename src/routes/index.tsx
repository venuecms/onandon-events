import { useInfiniteQuery } from '@tanstack/react-query'
import { createFileRoute, useNavigate, useRouter } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  LoaderCircleIcon,
  LocateFixedIcon,
  SearchIcon,
  XIcon,
} from 'lucide-react'
import { EventCard } from '#/components/event-card'
import { FacetCombobox } from '#/components/facet-combobox'
import { groupByWhen } from '#/lib/display'
import { useViewerTimeZone } from '#/lib/use-viewer-timezone'
import { Button } from '#/components/ui/button'
import { Input } from '#/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select'
import {
  DEFAULT_RADIUS_KM,
  coordParam,
  toEventFilters,
} from '#/lib/events/filter'
import { dedupeByUri } from '#/lib/events/page'
import { eventsInfiniteQuery } from '#/lib/events/queries'
import { cleanParam } from '#/lib/search'
import type { ErrorComponentProps } from '@tanstack/react-router'
import type { FacetOption } from '#/lib/events/filter'
import type { EventFilters } from '#/lib/events/types'

type EventsSearch = EventFilters

const RADIUS_OPTIONS = ['10', '25', '50', '100', '250']

export const Route = createFileRoute('/')({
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
  const { total = 0, modes = [], matched = 0 } = pages[0] ?? {}
  const [query, setQuery] = useState(search.q ?? '')
  const [locating, setLocating] = useState(false)
  const [geoError, setGeoError] = useState<string | null>(null)

  const apply = useCallback(
    (patch: Partial<EventsSearch>) => {
      void navigate({
        search: (prev: EventsSearch): EventsSearch => ({ ...prev, ...patch }),
      })
    },
    [navigate],
  )

  // As-you-type search: push the query into the URL (and thus the loader)
  // shortly after the user stops typing. lastAppliedQ remembers the last
  // value this component itself pushed, so the resync effect below can tell
  // our own navigations apart from external ones.
  const lastAppliedQ = useRef(search.q)
  useEffect(() => {
    const next = cleanParam(query)
    if (next === search.q) {
      lastAppliedQ.current = search.q
      return
    }
    const t = setTimeout(() => {
      lastAppliedQ.current = next
      apply({ q: query })
    }, 300)
    return () => clearTimeout(t)
  }, [query, search.q, apply])

  // When the URL changes under us (back/forward navigation, a shared link),
  // reset the input to match instead of letting the debounce above re-apply
  // the stale query and override the navigation.
  useEffect(() => {
    if (search.q !== lastAppliedQ.current) {
      lastAppliedQ.current = search.q
      setQuery(search.q ?? '')
    }
  }, [search.q])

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

  const geoActive = Boolean(search.lat && search.lng)
  const radiusKm = search.radius ?? String(DEFAULT_RADIUS_KM)

  const clearGeo = () => {
    setGeoError(null)
    apply({
      lat: undefined,
      lng: undefined,
      radius: undefined,
      city: undefined,
    })
  }

  const applyCity = (option: FacetOption | undefined) => {
    if (!option || option.lat === undefined || option.lng === undefined) {
      clearGeo()
      return
    }
    setGeoError(null)
    apply({
      lat: coordParam(option.lat),
      lng: coordParam(option.lng),
      city: option.value,
    })
  }

  const locateMe = () => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setGeoError('Location is not available in this browser.')
      return
    }
    setLocating(true)
    setGeoError(null)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false)
        apply({
          lat: coordParam(pos.coords.latitude),
          lng: coordParam(pos.coords.longitude),
          city: undefined,
        })
      },
      () => {
        setLocating(false)
        setGeoError('Could not get your location — check browser permissions.')
      },
      { maximumAge: 60_000, timeout: 10_000 },
    )
  }

  const hasFilters = Boolean(
    search.q ||
    search.location ||
    search.mode ||
    search.tag ||
    search.artist ||
    search.city ||
    geoActive,
  )

  // SSR and first client render group in UTC so hydration matches the
  // server HTML structurally; the hook flips to the viewer's zone after
  // mount and the sections re-render once with local days.
  const timeZone = useViewerTimeZone()
  const sections = useMemo(() => {
    const groups = groupByWhen(events, new Date(), timeZone)
    return [
      { title: 'Today', items: groups.today },
      { title: 'This week', items: groups.thisWeek },
      { title: 'Upcoming', items: groups.later },
      { title: 'Earlier', items: groups.past },
    ].filter((s) => s.items.length > 0)
  }, [events, timeZone])

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-1 pt-2">
        <p className="text-sm text-muted-foreground">
          {total} events aggregated from the open social web.
          {hasFilters ? ` ${matched} match these filters.` : ''}
        </p>
      </section>

      <form
        className="flex flex-col gap-3 sm:flex-row sm:items-center"
        onSubmit={(e) => {
          e.preventDefault()
          apply({ q: query })
        }}
      >
        <div className="relative flex-1">
          <SearchIcon
            className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search events, artists, places…"
            className="rounded-full border-transparent bg-secondary pl-9"
            name="q"
          />
        </div>
        <Button type="submit" className="rounded-full">
          Search
        </Button>
      </form>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          className="rounded-full"
          onClick={locateMe}
          disabled={locating}
          aria-label="Find events near me"
        >
          {locating ? (
            <LoaderCircleIcon className="size-4 animate-spin" aria-hidden />
          ) : (
            <LocateFixedIcon className="size-4" aria-hidden />
          )}
          Near me
        </Button>
        {/* An empty index has nothing to pick from (mirrors the old selects,
            which hid themselves without options). */}
        {total > 0 ? (
          <>
            <FacetCombobox
              facet="city"
              placeholder="City"
              value={search.city}
              label={geoActive && !search.city ? 'Current location' : undefined}
              onSelect={applyCity}
            />
            {geoActive ? (
              <Select
                value={radiusKm}
                onValueChange={(radius) => apply({ radius })}
              >
                <SelectTrigger className="w-full rounded-full sm:w-36">
                  <SelectValue placeholder="Radius">
                    Within {radiusKm} km
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {RADIUS_OPTIONS.map((r) => (
                    <SelectItem key={r} value={r}>
                      Within {r} km
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
            <FacetCombobox
              facet="location"
              placeholder="Location"
              value={search.location}
              onSelect={(option) => apply({ location: option?.value })}
            />
            <FacetCombobox
              facet="tag"
              placeholder="Tag"
              value={search.tag}
              onSelect={(option) => apply({ tag: option?.value })}
            />
            <FacetCombobox
              facet="artist"
              placeholder="Artist"
              value={search.artist}
              onSelect={(option) => apply({ artist: option?.value })}
            />
            {/* Also rendered while a mode param is active with no matching
                options, so the filter stays clearable from its own control. */}
            {modes.length > 0 || search.mode ? (
              <Select
                value={search.mode ?? 'all'}
                onValueChange={(v) =>
                  apply({ mode: v === 'all' ? undefined : v })
                }
              >
                <SelectTrigger className="w-full rounded-full sm:w-44">
                  {/* Explicit children keep the label visible during SSR;
                      Radix only resolves item text after hydration. */}
                  <SelectValue placeholder="Mode">
                    {search.mode ?? 'Mode'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Mode</SelectItem>
                  {modes.map((m) => (
                    <SelectItem key={m} value={m}>
                      {m}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
          </>
        ) : null}
        {hasFilters ? (
          <Button
            variant="ghost"
            onClick={() => {
              setQuery('')
              setGeoError(null)
              void navigate({ search: {} })
            }}
          >
            <XIcon className="size-4" aria-hidden />
            Clear
          </Button>
        ) : null}
      </div>

      {geoActive ? (
        <p className="flex items-center gap-1 text-sm text-muted-foreground">
          Showing events within {radiusKm} km of{' '}
          {search.city ?? 'your location'}.
          <button
            type="button"
            onClick={clearGeo}
            className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:text-foreground"
          >
            <XIcon className="size-3" aria-hidden />
            Clear location
          </button>
        </p>
      ) : null}
      {geoError ? (
        <p className="text-sm text-destructive" role="alert">
          {geoError}
        </p>
      ) : null}

      {events.length === 0 ? (
        <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
          {hasFilters
            ? 'No events match these filters yet.'
            : 'No events in the index yet — check back soon.'}
        </div>
      ) : (
        <div className="flex flex-col gap-10">
          {sections.map((section) => (
            <section key={section.title} className="flex flex-col gap-4">
              <h2 className="font-display text-4xl font-bold tracking-tight sm:text-5xl">
                {section.title}
              </h2>
              <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {section.items.map((event) => (
                  <EventCard
                    key={event.uri}
                    event={event}
                    timeZone={timeZone}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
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
