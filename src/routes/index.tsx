import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  LoaderCircleIcon,
  LocateFixedIcon,
  SearchIcon,
  XIcon,
} from 'lucide-react'
import { EventCard } from '#/components/event-card'
import { Button } from '#/components/ui/button'
import { Input } from '#/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select'
import { DEFAULT_RADIUS_KM } from '#/lib/events/filter'
import type { CityFacet } from '#/lib/events/filter'
import { fetchEvents, toEventFilters } from '#/lib/events/functions'
import { cleanParam } from '#/lib/search'
import type { EventFilters } from '#/lib/events/types'

type EventsSearch = EventFilters

const RADIUS_OPTIONS = ['10', '25', '50', '100', '250']

// Coordinates round-trip through the URL as fixed-precision strings so a
// selected city can be recognized again from the search params alone.
function coordParam(n: number): string {
  return n.toFixed(4)
}

export const Route = createFileRoute('/')({
  // toEventFilters is the single normalizer for filter params; it runs on
  // every navigation, so apply() below can patch the search object raw.
  validateSearch: toEventFilters,
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => fetchEvents({ data: deps }),
  component: Home,
})

function FacetSelect({
  placeholder,
  value,
  options,
  onChange,
}: {
  placeholder: string
  value: string | undefined
  options: string[]
  onChange: (value: string | undefined) => void
}) {
  if (options.length === 0) return null
  return (
    <Select
      value={value ?? 'all'}
      onValueChange={(v) => onChange(v === 'all' ? undefined : v)}
    >
      <SelectTrigger className="w-full sm:w-44">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">{placeholder}</SelectItem>
        {options.map((o) => (
          <SelectItem key={o} value={o}>
            {o}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function Home() {
  const { events, facets, total } = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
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

  const geoActive = Boolean(search.lat && search.lng)
  const activeCity = geoActive
    ? facets.cities.find(
        (c: CityFacet) =>
          coordParam(c.lat) === search.lat && coordParam(c.lng) === search.lng,
      )
    : undefined
  const radiusKm = search.radius ?? String(DEFAULT_RADIUS_KM)

  const applyCity = (name: string | undefined) => {
    setGeoError(null)
    if (!name) {
      apply({ lat: undefined, lng: undefined, radius: undefined })
      return
    }
    const city = facets.cities.find((c: CityFacet) => c.name === name)
    if (!city) return
    apply({ lat: coordParam(city.lat), lng: coordParam(city.lng) })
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
        })
      },
      () => {
        setLocating(false)
        setGeoError('Could not get your location — check browser permissions.')
      },
      { maximumAge: 60_000, timeout: 10_000 },
    )
  }

  const clearGeo = () => {
    setGeoError(null)
    apply({ lat: undefined, lng: undefined, radius: undefined })
  }

  const hasFilters = Boolean(
    search.q ||
    search.location ||
    search.mode ||
    search.tag ||
    search.artist ||
    geoActive,
  )

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2">
        <h1 className="text-3xl font-bold tracking-tight">Upcoming events</h1>
        <p className="text-muted-foreground">
          {total} events aggregated from the open social web.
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
            className="pl-9"
            name="q"
          />
        </div>
        <Button type="submit">Search</Button>
      </form>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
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
        {facets.cities.length > 0 ? (
          <Select
            value={activeCity?.name ?? 'all'}
            onValueChange={(v) => applyCity(v === 'all' ? undefined : v)}
          >
            <SelectTrigger className="w-full sm:w-44">
              <SelectValue placeholder="City" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">City</SelectItem>
              {facets.cities.map((c: CityFacet) => (
                <SelectItem key={c.name} value={c.name}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
        {geoActive ? (
          <Select
            value={radiusKm}
            onValueChange={(radius) => apply({ radius })}
          >
            <SelectTrigger className="w-full sm:w-36">
              <SelectValue placeholder="Radius" />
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
        <FacetSelect
          placeholder="Location"
          value={search.location}
          options={facets.locations}
          onChange={(location) => apply({ location })}
        />
        <FacetSelect
          placeholder="Tag"
          value={search.tag}
          options={facets.tags}
          onChange={(tag) => apply({ tag })}
        />
        <FacetSelect
          placeholder="Artist"
          value={search.artist}
          options={facets.artists}
          onChange={(artist) => apply({ artist })}
        />
        <FacetSelect
          placeholder="Mode"
          value={search.mode}
          options={facets.modes}
          onChange={(mode) => apply({ mode })}
        />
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
          {activeCity?.name ?? 'your location'}.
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
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {events.map((event) => (
            <EventCard key={event.uri} event={event} />
          ))}
        </div>
      )}
    </div>
  )
}
