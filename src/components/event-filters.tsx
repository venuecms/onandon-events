import { useEffect, useRef, useState } from 'react'
import { SearchIcon, XIcon } from 'lucide-react'
import { Input } from '#/components/ui/input'
import {
  LOCATION_FILTER_KEYS,
  effectiveRadiusKm,
  geoClearPatch,
  hasGeoCoords,
  toggleTag,
} from '#/lib/events/filter'
import { saveLocationSelection } from '#/lib/events/location-selection'
import { cleanParam } from '#/lib/search'
import { useTranslate } from '#/lib/i18n/context'
import type { EventFilters as Filters } from '#/lib/events/types'
import type { PlainMessageKey } from '#/lib/i18n/messages'

// How much of a filter value a chip spells out. These come off the URL, which
// `cleanParam` does not length-cap. Trimmed in JS rather than by CSS so the cap
// reaches the accessible name too.
const CHIP_LABEL_MAX = 80

function chipLabel(value: string): string {
  // By code points, not UTF-16 units: cutting a surrogate pair in half leaves a
  // lone surrogate, which renders as U+FFFD and goes into the accessible name.
  const points = [...value]
  return points.length > CHIP_LABEL_MAX
    ? `${points.slice(0, CHIP_LABEL_MAX).join('')}…`
    : value
}

// Each with a message key of its own, so the accessible name reads "Remove tag
// filter drone" in the viewer's language rather than splicing a raw URL param
// into translated copy.
type FilterKind = 'tag' | 'artist' | 'location' | 'mode'

const FILTER_KIND_KEY = {
  tag: 'filters.kind.tag',
  artist: 'filters.kind.artist',
  location: 'filters.kind.location',
  mode: 'filters.kind.mode',
} as const satisfies Record<FilterKind, PlainMessageKey>

// One removable chip: which filter it belongs to, the value, and the patch that
// takes it back off.
type FacetChip = {
  key: string
  kind: FilterKind
  value: string
  patch: Partial<Filters>
}

// Returns a list so callers can spread it inline beside the tags. The patch is
// spelled out per name rather than built from a computed key, which would need a
// cast to land back in Partial<Filters>.
function singleChip(
  name: 'artist' | 'location' | 'mode',
  value: string | undefined,
): FacetChip[] {
  if (value === undefined) return []
  const patch: Partial<Filters> =
    name === 'artist'
      ? { artist: undefined }
      : name === 'location'
        ? { location: undefined }
        : { mode: undefined }
  return [{ key: name, kind: name, value, patch }]
}

// The set filter params a pre-hydration native submit has to carry: everything
// except `q`, which the text input owns. Derived from the object rather than a
// hand-kept list of names.
// The location is the one exception: these filters carry it, the URL must not,
// and a hidden input is exactly how it would get there. It needs no carrying —
// the page the submit lands on reads the store for itself.
// The cast is the honest type: Object.entries drops `undefined` from the value
// type of optional properties, but absent filters really do arrive as undefined.
// A list goes out as one entry per value, the repeated params a native submit can
// write, which the router reads back as that list.
function filterParamEntries(search: Filters): [string, string | number][] {
  const entries = Object.entries(search) as [
    string,
    string | number | string[] | undefined,
  ][]
  return entries.flatMap(([name, value]): [string, string | number][] => {
    if (name === 'q' || value === undefined) return []
    if ((LOCATION_FILTER_KEYS as readonly string[]).includes(name)) return []
    return Array.isArray(value)
      ? value.map((item): [string, string] => [name, item])
      : [[name, value]]
  })
}

// The one filter layer, shared by the event list and the map. The component owns
// only the search box's transient state; the filters are the route's.
// `search` is the *located* filter set — the URL's params plus the stored
// location — which is why the filter this bar clears is cleared by writing a
// store rather than patching a param.
// The text box is the only control: `q` runs against a haystack that already
// holds tags and artist names. `?tag=`/`?artist=` still narrow the feed, so the
// tag cloud and shared links keep working, and the chips below take them off.
// Clearing the query comes off the box's leading icon. It does not reset the
// rest: it lives inside the box, so it owns what is typed there.
export function EventFilters({
  search,
  onApply,
  onTypingChange,
}: {
  search: Filters
  onApply: (patch: Partial<Filters>) => void
  // True from the keystroke that makes the box differ from the URL until the URL
  // catches up, so the route can hide the results the debounce would otherwise
  // leave looking settled for 300ms.
  onTypingChange?: (typing: boolean) => void
}) {
  const t = useTranslate()
  const [query, setQuery] = useState(search.q ?? '')
  // Only so the clear press can hand focus back to the box it just emptied.
  const inputRef = useRef<HTMLInputElement>(null)

  const geoActive = hasGeoCoords(search)
  // The radius the feed actually applied, not the raw param — see
  const radiusKm = effectiveRadiusKm(search)

  // As-you-type search: push the query into the URL shortly after the user stops
  // typing. lastAppliedQ remembers the last value this component pushed, so the
  // resync effect below can tell our own navigations from external ones.
  // The debounce reads onApply through a ref, so an inline callback from a caller
  // can't restart the timer on every render and stop the query being applied.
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
    // Already pushed this value and the URL hasn't caught up: scheduling another
    // push would merge `q` into a search object about to be replaced — after Clear,
    // that resurrects every filter just dropped.
    if (next === lastAppliedQ.current) return
    const timer = setTimeout(() => {
      lastAppliedQ.current = next
      applyRef.current({ q: query })
    }, 300)
    return () => clearTimeout(timer)
  }, [query, search.q])

  // When the URL changes under us, reset the input to match instead of letting the
  // debounce re-apply the stale query and override the navigation.
  useEffect(() => {
    if (search.q !== lastAppliedQ.current) {
      lastAppliedQ.current = search.q
      setQuery(search.q ?? '')
    }
  }, [search.q])

  useEffect(() => {
    if (cleanParam(query) === search.q) onTypingChange?.(false)
  }, [query, search.q, onTypingChange])

  // Every narrowing filter this bar carries but nothing else on the page names, as
  // one list. None of tag, artist, location or mode has a control any more, so
  // without these a value off a shared link narrows the feed with nothing saying
  // so.
  // Derived during render rather than held in state: the URL is the source of
  // truth, and a copy here could disagree after a back navigation.
  const facetChips: FacetChip[] = [
    ...(search.tag ?? []).map((tag): FacetChip => ({
      key: `tag:${tag}`,
      kind: 'tag',
      value: tag,
      // Through toggleTag, so removing the last one leaves the param absent rather
      // than an empty list — which keeps hasActiveFilters honest.
      patch: { tag: toggleTag(search.tag, tag) } satisfies Partial<Filters>,
    })),
    ...singleChip('artist', search.artist),
    ...singleChip('location', search.location),
    ...singleChip('mode', search.mode),
  ]

  // Applied at once rather than through the debounce — a press is not a keystroke —
  // with the cleared query recorded as already pushed, or 300ms later that timer
  // wakes against a `search.q` this navigation has not replaced and retypes it.
  function clearQuery() {
    setQuery('')
    lastAppliedQ.current = undefined
    // The box and the URL now disagree, exactly as they do mid-typing, so the route
    // hides the stale results the same way.
    onTypingChange?.(true)
    onApply({ q: undefined })
    // Far more often the start of a different search than the end of searching, so
    // the cursor stays where the typing would go.
    inputRef.current?.focus()
  }

  // The geo line as one value rather than inline in the JSX: the city is uncapped
  // text, and layout-overflow.test.ts registers the child expression by name.
  const geoSummary = t('filters.showingWithin', {
    radius: radiusKm,
    place: search.city ?? t('filters.yourLocation'),
  })

  // An explicit location clear is a selection of its own, stored as Anywhere, which
  // is what the feeds re-read through their subscription — there is no location in
  // the URL to patch. Still reported through the route's own apply, for analytics.
  function clearGeo() {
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
          {/* One slot, two things: the glass while the box is empty, the way
              to empty it once it isn't. On `query` rather than `search.q`, so
              it answers for what is in the box now. Ahead of the input in the
              DOM because that is where it sits on screen, and sized to the
              whole icon gutter so the press target is the field's height. */}
          {query === '' ? (
            <SearchIcon
              className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
          ) : (
            <button
              type="button"
              onClick={clearQuery}
              aria-label={t('filters.clearSearch')}
              className="absolute left-0 top-0 flex h-full w-9 items-center justify-center rounded-l-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <XIcon className="size-4" aria-hidden />
            </button>
          )}
          <Input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              onTypingChange?.(cleanParam(e.target.value) !== search.q)
            }}
            placeholder={t('filters.searchPlaceholder')}
            className="border-transparent bg-secondary pl-9"
            name="q"
          />
        </div>
        {/* A submit before hydration is a native GET, which rebuilds the query
                   string from this form's named controls alone — without these,
                   Enter on /map?tag=drone would silently drop the tag. One field
                   blocks implicit submission, so Enter submits natively with no
                   button in the form (two or more would do nothing at all). */}
        {filterParamEntries(search).map(([name, value]) => (
          <input
            key={`${name}=${value}`}
            type="hidden"
            name={name}
            value={String(value)}
          />
        ))}
      </form>

      {/* The tag and artist filters, named and individually removable: with
          the pickers gone, a `?tag=` off a shared link would narrow the feed
          with nothing on the page saying so. Not a substitute picker — these
          appear only for a filter already set. Values are untrusted strings
          off the URL, so `wrap-anywhere` and chipLabel for the length. */}
      {facetChips.length > 0 ? (
        <p className="flex flex-wrap items-center gap-2 text-sm wrap-anywhere text-muted-foreground">
          {facetChips.map(({ key, kind, value, patch }) => (
            <button
              key={key}
              type="button"
              onClick={() => onApply(patch)}
              // The accessible name names the filter as well as the value: the chips
              // sit in one row, and `?tag=online&mode=online` would otherwise be two
              // buttons called the same thing.
              aria-label={t('filters.removeFilter', {
                kind: t(FILTER_KIND_KEY[kind]),
                value: chipLabel(value),
              })}
              className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:text-foreground"
            >
              <XIcon className="size-3 shrink-0" aria-hidden />
              {chipLabel(value)}
            </button>
          ))}
        </p>
      ) : null}

      {/* `city` is a stored string with no length cap and Clear location is a
          sibling flex item — unwrapped, a long value pushed the button out of
          <main>, which clips. `flex-wrap` keeps it on screen even then. */}
      {geoActive ? (
        <p className="flex flex-wrap items-center gap-1 text-sm wrap-anywhere text-muted-foreground">
          {geoSummary}
          <button
            type="button"
            onClick={clearGeo}
            className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:text-foreground"
          >
            <XIcon className="size-3" aria-hidden />
            {t('common.clearLocation')}
          </button>
        </p>
      ) : null}
    </>
  )
}
