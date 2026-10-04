import { useEffect, useRef, useState } from 'react'
import {
  LoaderCircleIcon,
  LocateFixedIcon,
  SearchIcon,
  XIcon,
} from 'lucide-react'
import { FacetCombobox } from '#/components/facet-combobox'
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
  coordParam,
  effectiveRadiusKm,
  hasFilterParams,
} from '#/lib/events/filter'
import { cleanParam } from '#/lib/search'
import type { FacetOption } from '#/lib/events/filter'
import type { EventFilters as Filters } from '#/lib/events/types'

const RADIUS_OPTIONS = [10, 25, 50, 100, 250]

// The set filter params the search form has to carry through a pre-hydration
// native submit: everything present except `q`, which the text input owns.
// Derived from the object rather than a hand-kept list of names, so a filter
// added later is carried through without anyone having to remember.
//
// The cast is the honest type: Object.entries drops `undefined` from the
// value type of optional properties, but toEventFilters writes every key
// explicitly, so absent filters really do arrive as undefined at runtime.
function filterParamEntries(search: Filters): [string, string | number][] {
  const entries = Object.entries(search) as [
    string,
    string | number | undefined,
  ][]
  return entries.filter((entry): entry is [string, string | number] => {
    const [name, value] = entry
    return name !== 'q' && value !== undefined
  })
}

// The one filter layer, shared by the event list and the map so the two can
// never drift in what they offer or how they normalize it. The component owns
// only transient input state (the search box, an in-flight geolocation
// request); the filters themselves live in the URL, and the route hands down
// `onApply`/`onClear` bound to its own navigate.
export function EventFilters({
  search,
  modes,
  showFacets,
  onApply,
  onClear,
}: {
  search: Filters
  // Options for the mode picker, from the current match set.
  modes: string[]
  // Whether to offer the facet pickers at all — an empty index has nothing
  // to pick from.
  showFacets: boolean
  onApply: (patch: Partial<Filters>) => void
  onClear: () => void
}) {
  const [query, setQuery] = useState(search.q ?? '')
  const [locating, setLocating] = useState(false)
  const [geoError, setGeoError] = useState<string | null>(null)

  const geoActive = search.lat !== undefined && search.lng !== undefined
  // The radius the feed actually applied, not the raw param — see
  // effectiveRadiusKm.
  const radiusKm = effectiveRadiusKm(search)

  // As-you-type search: push the query into the URL (and thus the loader)
  // shortly after the user stops typing. lastAppliedQ remembers the last
  // value this component itself pushed, so the resync effect below can tell
  // our own navigations apart from external ones.
  // The debounce reads onApply through a ref so an inline callback from a
  // caller can't restart the timer on every render and stop the query from
  // ever being applied.
  const lastAppliedQ = useRef(search.q)
  const applyRef = useRef(onApply)
  useEffect(() => {
    applyRef.current = onApply
  }, [onApply])

  // The geolocation prompt outlives the component: the viewer can open it,
  // navigate to another tab, and only then grant permission. Without this
  // guard the late callback navigates them back to the page they left.
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  useEffect(() => {
    const next = cleanParam(query)
    if (next === search.q) {
      lastAppliedQ.current = search.q
      return
    }
    // Already pushed this value and the URL hasn't caught up yet. Scheduling
    // another push would merge `q` into a search object that is about to be
    // replaced — after Clear, that resurrects every filter just dropped.
    if (next === lastAppliedQ.current) return
    const t = setTimeout(() => {
      lastAppliedQ.current = next
      applyRef.current({ q: query })
    }, 300)
    return () => clearTimeout(t)
  }, [query, search.q])

  // When the URL changes under us (back/forward navigation, a shared link),
  // reset the input to match instead of letting the debounce above re-apply
  // the stale query and override the navigation.
  useEffect(() => {
    if (search.q !== lastAppliedQ.current) {
      lastAppliedQ.current = search.q
      setQuery(search.q ?? '')
    }
  }, [search.q])

  function clearGeo() {
    setGeoError(null)
    onApply({
      lat: undefined,
      lng: undefined,
      radius: undefined,
      city: undefined,
    })
  }

  function applyCity(option: FacetOption | undefined) {
    if (!option || option.lat === undefined || option.lng === undefined) {
      clearGeo()
      return
    }
    setGeoError(null)
    onApply({
      lat: coordParam(option.lat),
      lng: coordParam(option.lng),
      city: option.value,
    })
  }

  function locateMe() {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setGeoError('Location is not available in this browser.')
      return
    }
    setLocating(true)
    setGeoError(null)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!mountedRef.current) return
        setLocating(false)
        onApply({
          lat: coordParam(pos.coords.latitude),
          lng: coordParam(pos.coords.longitude),
          city: undefined,
        })
      },
      () => {
        if (!mountedRef.current) return
        setLocating(false)
        setGeoError('Could not get your location — check browser permissions.')
      },
      { maximumAge: 60_000, timeout: 10_000 },
    )
  }

  return (
    <>
      <form
        className="flex flex-col gap-3 sm:flex-row sm:items-center"
        onSubmit={(e) => {
          e.preventDefault()
          onApply({ q: query })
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
        {/* A submit before hydration is a native GET, which rebuilds the
            query string from this form's named controls alone — without
            these, pressing Enter on /map?city=Berlin&lat=…&lng=… would land
            on /map?q=… and silently drop the location. Read off `search`
            rather than a list of param names, so a filter added later is
            carried through here without anyone having to remember. */}
        {filterParamEntries(search).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={String(value)} />
        ))}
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
        {showFacets ? (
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
                value={String(radiusKm)}
                onValueChange={(radius) => onApply({ radius: Number(radius) })}
              >
                <SelectTrigger className="w-full rounded-full sm:w-36">
                  <SelectValue placeholder="Radius">
                    Within {radiusKm} km
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {RADIUS_OPTIONS.map((r) => (
                    <SelectItem key={r} value={String(r)}>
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
              onSelect={(option) => onApply({ location: option?.value })}
            />
            <FacetCombobox
              facet="tag"
              placeholder="Tag"
              value={search.tag}
              onSelect={(option) => onApply({ tag: option?.value })}
            />
            <FacetCombobox
              facet="artist"
              placeholder="Artist"
              value={search.artist}
              onSelect={(option) => onApply({ artist: option?.value })}
            />
            {/* Also rendered while a mode param is active with no matching
                options, so the filter stays clearable from its own control. */}
            {modes.length > 0 || search.mode ? (
              <Select
                value={search.mode ?? 'all'}
                onValueChange={(v) =>
                  onApply({ mode: v === 'all' ? undefined : v })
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
        {hasFilterParams(search) ? (
          <Button
            variant="ghost"
            onClick={() => {
              // Reset the box synchronously, and record the cleared query as
              // already pushed: the debounce above would otherwise see a
              // stale `search.q` while this navigation is still in flight and
              // schedule a patch that merges `q` back into the filters we are
              // dropping.
              setQuery('')
              setGeoError(null)
              lastAppliedQ.current = undefined
              onClear()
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
    </>
  )
}
