import { useEffect, useRef, useState } from 'react'
import { SearchIcon, XIcon } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { Input } from '#/components/ui/input'
import {
  effectiveRadiusKm,
  geoClearPatch,
  hasGeoCoords,
  hasFilterParams,
  hasLocationParams,
  toggleTag,
} from '#/lib/events/filter'
import { saveLocationSelection } from '#/lib/events/location-selection'
import { cleanParam } from '#/lib/search'
import type { EventFilters as Filters } from '#/lib/events/types'

// How much of a filter value a chip spells out. These come off the URL, which
// `cleanParam` length-caps not at all — `?tag=<50k chars>` is a URL anyone can
// type, and the pickers these chips replace were bounded by their own trigger
// (`truncate` inside `sm:w-44`). Trimmed in JS rather than by CSS alone so the
// cap reaches the accessible name too: `wrap-anywhere` would keep a 50k-char
// value on the page, just vertically, and hand the button a 50k-char label.
const CHIP_LABEL_MAX = 80

function chipLabel(value: string): string {
  // By code points, not UTF-16 units, as in activity/derive.ts: cutting a
  // surrogate pair in half leaves a lone surrogate, which renders as U+FFFD
  // in the label and goes into the accessible name as one too.
  const points = [...value]
  return points.length > CHIP_LABEL_MAX
    ? `${points.slice(0, CHIP_LABEL_MAX).join('')}…`
    : value
}

// One chip for a single-valued filter, or none when it isn't set. Returns a
// list so the callers can spread it inline beside the tags. The patch is
// spelled out per name rather than built from a computed key, which would
// need a cast to land back in Partial<Filters>.
function singleChip(
  name: 'artist' | 'location' | 'mode',
  value: string | undefined,
): { key: string; kind: string; value: string; patch: Partial<Filters> }[] {
  if (value === undefined) return []
  const patch: Partial<Filters> =
    name === 'artist'
      ? { artist: undefined }
      : name === 'location'
        ? { location: undefined }
        : { mode: undefined }
  return [{ key: name, kind: name, value, patch }]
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
// Where to search — the location and the radius that sizes it — is the
// header's CityFilter; this bar only names what that picked in its summary
// line and offers the way out of it.
//
// The one control is the text box. It had tag and artist pickers too until
// VEN-1081, which was a duplicate way to ask: `q` runs against a haystack that
// already holds tags and artist names (see eventTokens), so typing a genre or
// a performer finds the same events the picker would have filtered to, without
// the user having to guess which of the two inputs owns which word. Tags are
// still worth *offering* where there is room to browse them, which is the For
// You tag cloud (DiscoveryRail's FeedTopics), not a 44-wide pill in this row.
//
// Setting those filters is what went away, not carrying them: `?tag=`/`?artist=`
// still narrow the feed, so the cloud and shared links keep working, and the
// chips below name whichever is set and take it back off on its own.
export function EventFilters({
  search,
  onApply,
  onClear,
  onTypingChange,
}: {
  search: Filters
  onApply: (patch: Partial<Filters>) => void
  onClear: () => void
  // True from the keystroke that makes the box differ from the URL until the
  // URL catches up. The debounce below would otherwise leave the results looking
  // settled for its whole 300ms, so the route hides them from this instead.
  onTypingChange?: (typing: boolean) => void
}) {
  const [query, setQuery] = useState(search.q ?? '')

  const geoActive = hasGeoCoords(search)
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

  // Every narrowing filter this bar carries but nothing else on the page
  // names, as one list, so the markup below doesn't care that tags are a list
  // and the rest single values. `q` is the box's own, and the geo triple has
  // the summary line below; what is left is tag, artist, location and mode —
  // none of which has a control any more, so without these a value off a
  // shared link narrows the feed with nothing saying so.
  //
  // Derived during render rather than held in state: the URL is the source of
  // truth, and a copy here could disagree with it after a back navigation.
  const facetChips = [
    ...(search.tag ?? []).map((tag) => ({
      key: `tag:${tag}`,
      kind: 'tag',
      value: tag,
      // Through toggleTag so removing the last one leaves the param absent
      // rather than an empty list, which is what keeps the URL clean and
      // hasFilterParams honest about whether anything is still narrowing.
      patch: { tag: toggleTag(search.tag, tag) } satisfies Partial<Filters>,
    })),
    ...singleChip('artist', search.artist),
    ...singleChip('location', search.location),
    ...singleChip('mode', search.mode),
  ]

  function clearGeo() {
    // An explicit location clear is a selection of its own (VEN-1047):
    // stored as Anywhere, or the routes' beforeLoad restore would bounce
    // the persisted city straight back onto the URL this just cleaned.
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

      {/* The tag and artist filters, named and individually removable. The
          pickers used to be where an active one showed (as the trigger's
          summary) and where it came off (their "Clear tag" row), and with them
          gone a `?tag=` off a shared link would otherwise narrow the feed with
          nothing on the page saying so — and no way out but Clear, which also
          drops the query, the city and the radius.

          Not a substitute picker: these appear only for a filter already set,
          which is the same bargain the location line below strikes. The rail's
          cloud is not that safety net — it ticks a tag it happens to list, and
          deliberately hides one outside the feed's top-N (see visibleTopics).
          Values are untrusted strings off the URL, so `wrap-anywhere` for the
          same reason `city` needs it, and chipLabel for the length. */}
      {facetChips.length > 0 ? (
        <p className="flex flex-wrap items-center gap-2 text-sm wrap-anywhere text-muted-foreground">
          {facetChips.map(({ key, kind, value, patch }) => (
            <button
              key={key}
              type="button"
              onClick={() => onApply(patch)}
              // The accessible name names the filter as well as the value: the
              // chips sit in one row with nothing else distinguishing them, and
              // `?tag=online&mode=online` would otherwise be two buttons called
              // the same thing. The visible text is already beside the icon, so
              // the icon itself stays decorative.
              aria-label={`Remove ${kind} filter ${chipLabel(value)}`}
              className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:text-foreground"
            >
              <XIcon className="size-3 shrink-0" aria-hidden />
              {chipLabel(value)}
            </button>
          ))}
        </p>
      ) : null}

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
