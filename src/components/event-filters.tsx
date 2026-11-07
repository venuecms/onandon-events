import { useEffect, useRef, useState } from 'react'
import { SearchIcon, XIcon } from 'lucide-react'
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
  effectiveRadiusKm,
  geoClearPatch,
  hasFilterParams,
  hasLocationParams,
  toggleTag,
} from '#/lib/events/filter'
import { saveLocationSelection } from '#/lib/events/location-selection'
import { cleanParam } from '#/lib/search'
import type { FacetsState } from '#/lib/events/filter'
import type { EventFilters as Filters } from '#/lib/events/types'

const RADIUS_OPTIONS = [10, 25, 50, 100, 250]

// The pickers' silhouette, at their own width (FacetCombobox's trigger is
// `w-full sm:w-44`) so the row wraps exactly as it will once they are real. Decoration: the page's own skeleton does the
// announcing, and a reader gains nothing from being told a filter bar is on
// its way.
function PendingFacets() {
  return (
    <>
      {[0, 1].map((i) => (
        <div
          key={i}
          aria-hidden
          className="h-9 w-full animate-pulse bg-foreground/10 sm:w-44"
        />
      ))}
    </>
  )
}

// The set filter params the search form has to carry through a pre-hydration
// native submit: everything present except `q`, which the text input owns.
// Derived from the object rather than a hand-kept list of names, so a filter
// added later is carried through without anyone having to remember.
//
// The cast is the honest type: Object.entries drops `undefined` from the
// value type of optional properties, but toEventFilters writes every key
// explicitly, so absent filters really do arrive as undefined at runtime.
//
// A list goes out as one entry per value, the repeated params a native submit
// can write, which the router reads back as that list.
function filterParamEntries(search: Filters): [string, string | number][] {
  const entries = Object.entries(search) as [
    string,
    string | number | string[] | undefined,
  ][]
  return entries.flatMap(([name, value]): [string, string | number][] => {
    if (name === 'q' || value === undefined) return []
    return Array.isArray(value)
      ? value.map((item): [string, string] => [name, item])
      : [[name, value]]
  })
}

// The one filter layer, shared by the event list and the map so the two can
// never drift in what they offer or how they normalize it. The component owns
// only the search box's transient state; the filters themselves live in the
// URL, and the route hands down `onApply`/`onClear` bound to its own navigate.
// Where to search is the header's CityFilter; this bar only narrows the radius
// around what that picked.
export function EventFilters({
  search,
  facets,
  feedOptions,
  onApply,
  onClear,
  onTypingChange,
}: {
  search: Filters
  // Whether to offer the facet pickers at all, and whether that is settled
  // yet — see FacetsState.
  facets: FacetsState
  // What the pickers list when the page has its own scope (For You's whole
  // feed). Absent, they look values up across the index.
  feedOptions?: { tag: string[]; artist: string[] }
  onApply: (patch: Partial<Filters>) => void
  onClear: () => void
  // True from the keystroke that makes the box differ from the URL until the
  // URL catches up. The debounce below would otherwise leave the results looking
  // settled for its whole 300ms, so the route hides them from this instead.
  onTypingChange?: (typing: boolean) => void
}) {
  const [query, setQuery] = useState(search.q ?? '')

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

  useEffect(() => {
    if (cleanParam(query) === search.q) onTypingChange?.(false)
  }, [query, search.q, onTypingChange])

  function clearGeo() {
    // An explicit location clear is a selection of its own (VEN-1047):
    // stored as Anywhere, or the restore (the routes' beforeLoad, the
    // header's landing effect) would bounce the persisted city straight
    // back onto the URL this just cleaned.
    saveLocationSelection({ kind: 'anywhere' })
    onApply(geoClearPatch())
  }

  return (
    <>
      <form
        className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center"
        onSubmit={(e) => {
          e.preventDefault()
          onApply({ q: query })
        }}
      >
        <div className="relative min-w-0 flex-1 sm:min-w-48">
          <SearchIcon
            className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              onTypingChange?.(cleanParam(e.target.value) !== search.q)
            }}
            placeholder="Search events, artists, places…"
            className="border-transparent bg-secondary pl-9"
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
          <input
            key={`${name}=${value}`}
            type="hidden"
            name={name}
            value={String(value)}
          />
        ))}
        {/* An empty index has nothing to pick from (mirrors the old selects,
            which hid themselves without options) — and until the first page
            says which it is, the row holds their shape so nothing in it moves
            when they arrive. */}
        {facets === 'pending' ? <PendingFacets /> : null}
        {facets === 'ready' ? (
          <>
            {geoActive ? (
              <Select
                value={String(radiusKm)}
                onValueChange={(radius) => onApply({ radius: Number(radius) })}
              >
                <SelectTrigger className="w-full sm:w-36">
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
              facet="tag"
              placeholder="Tag"
              values={search.tag ?? []}
              value={undefined}
              options={feedOptions?.tag}
              onSelect={(option) =>
                onApply({
                  tag: option ? toggleTag(search.tag, option.value) : undefined,
                })
              }
            />
            <FacetCombobox
              facet="artist"
              placeholder="Artist"
              value={search.artist}
              options={feedOptions?.artist}
              onSelect={(option) => onApply({ artist: option?.value })}
            />
          </>
        ) : null}
        {hasFilterParams(search) ? (
          <Button
            // Inside the form now: an untyped button is a submit, and Enter in
            // the search box would "click" it as the first one in the form.
            type="button"
            variant="ghost"
            onClick={() => {
              // Reset the box synchronously, and record the cleared query as
              // already pushed: the debounce above would otherwise see a
              // stale `search.q` while this navigation is still in flight and
              // schedule a patch that merges `q` back into the filters we are
              // dropping.
              setQuery('')
              lastAppliedQ.current = undefined
              // Clear drops the geo params with everything else, so when the
              // URL carried any location — a full pair, a bare city, a
              // half-specified coordinate — this is also a location clear,
              // same rule as clearGeo. Without one there is nothing being
              // cleared, and a stored city must survive an unrelated filter
              // reset.
              if (hasLocationParams(search)) {
                saveLocationSelection({ kind: 'anywhere' })
              }
              onClear()
            }}
          >
            <XIcon className="size-4" aria-hidden />
            Clear
          </Button>
        ) : null}
        <Button type="submit" className="sm:ml-auto">
          Search
        </Button>
      </form>

      {/* `city` comes off the URL with no length cap, and Clear location is a
          sibling flex item — unwrapped, a long value pushed the button out of
          <main>, which now clips rather than scrolls, so the only way to undo
          the filter went invisible. `flex-wrap` keeps it on screen even
          then. */}
      {geoActive ? (
        <p className="flex flex-wrap items-center gap-1 text-sm wrap-anywhere text-muted-foreground">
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
    </>
  )
}
