import { useEffect, useRef, useState } from 'react'
import { SearchIcon, XIcon } from 'lucide-react'
import { Input } from '#/components/ui/input'
import {
  LOCATION_FILTER_KEYS,
  effectiveRadiusKm,
  geoClearPatch,
  hasGeoCoords,
  toggleTag,
  toUrlFilters,
} from '#/lib/events/filter'
import { saveLocationSelection } from '#/lib/events/location-selection'
import { cleanParam } from '#/lib/search'
import { useTranslate } from '#/lib/i18n/context'
import type { EventFilters as Filters } from '#/lib/events/types'
import type { PlainMessageKey } from '#/lib/i18n/messages'

// Trimmed in JS rather than CSS so the cap reaches the accessible name too.
const CHIP_LABEL_MAX = 80

function chipLabel(value: string): string {
  // By code points: halving a surrogate pair renders U+FFFD.
  const points = [...value]
  return points.length > CHIP_LABEL_MAX
    ? `${points.slice(0, CHIP_LABEL_MAX).join('')}…`
    : value
}

type FilterKind = 'tag' | 'artist' | 'location' | 'mode'

const FILTER_KIND_KEY = {
  tag: 'filters.kind.tag',
  artist: 'filters.kind.artist',
  location: 'filters.kind.location',
  mode: 'filters.kind.mode',
} as const satisfies Record<FilterKind, PlainMessageKey>

type FacetChip = {
  key: string
  kind: FilterKind
  value: string
  patch: Partial<Filters>
}

// Spelled out per name; a computed key would need a cast back to
// Partial<Filters>.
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

// Excludes `q` (the input owns it) and the location, which must not reach the URL.
// The cast: Object.entries drops `undefined`, but absent filters arrive as undefined.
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

// A page param may only add to the filters, never shadow one: the location is
// not its to put on a URL (VEN-1085), and a name the filters already use would
// be submitted twice. Derived from the normalizer, so a new filter is reserved
// as soon as that knows about it.
function carriedParamEntries(
  carryParams: Readonly<Record<string, string>> | undefined,
): [string, string][] {
  const reserved = new Set<string>([
    ...Object.keys(toUrlFilters({})),
    ...LOCATION_FILTER_KEYS,
  ])
  return Object.entries(carryParams ?? {}).filter(
    ([name]) => !reserved.has(name),
  )
}

export function EventFilters({
  search,
  onApply,
  onTypingChange,
  carryParams,
}: {
  search: Filters
  onApply: (patch: Partial<Filters>) => void
  // True while the box differs from the URL, so the route can hide stale
  // results.
  onTypingChange?: (typing: boolean) => void
  // Params that are not filters but belong to the page (the map's scope flag).
  // A native GET submit rebuilds the whole query from named controls, so
  // anything missing here is dropped by a search made before hydration.
  carryParams?: Readonly<Record<string, string>>
}) {
  const t = useTranslate()
  const [query, setQuery] = useState(search.q ?? '')
  const inputRef = useRef<HTMLInputElement>(null)

  const geoActive = hasGeoCoords(search)
  const radiusKm = effectiveRadiusKm(search)

  // The debounce reads onApply through a ref, so an inline callback can't
  // restart the timer every render.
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
    // Already pushed and the URL hasn't caught up: pushing again would merge
    // into a search about to be replaced.
    if (next === lastAppliedQ.current) return
    const timer = setTimeout(() => {
      lastAppliedQ.current = next
      applyRef.current({ q: query })
    }, 300)
    return () => clearTimeout(timer)
  }, [query, search.q])

  useEffect(() => {
    if (search.q !== lastAppliedQ.current) {
      lastAppliedQ.current = search.q
      setQuery(search.q ?? '')
    }
  }, [search.q])

  useEffect(() => {
    if (cleanParam(query) === search.q) onTypingChange?.(false)
  }, [query, search.q, onTypingChange])

  const facetChips: FacetChip[] = [
    ...(search.tag ?? []).map((tag): FacetChip => ({
      key: `tag:${tag}`,
      kind: 'tag',
      value: tag,
      patch: { tag: toggleTag(search.tag, tag) } satisfies Partial<Filters>,
    })),
    ...singleChip('artist', search.artist),
    ...singleChip('location', search.location),
    ...singleChip('mode', search.mode),
  ]

  // Recorded as already pushed, or the debounce wakes against the old
  // `search.q` and retypes it.
  function clearQuery() {
    setQuery('')
    lastAppliedQ.current = undefined
    onTypingChange?.(true)
    onApply({ q: undefined })
    inputRef.current?.focus()
  }

  // Held in a variable: layout-overflow.test.ts registers this child expression
  // by name.
  const geoSummary = t('filters.showingWithin', {
    radius: radiusKm,
    place: search.city ?? t('filters.yourLocation'),
  })

  // The location lives in a store, not the URL; still reported through onApply
  // for analytics.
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
        {/* Carries the filters through a pre-hydration native GET submit, which
            rebuilds the query from named controls. */}
        {[
          ...filterParamEntries(search),
          ...carriedParamEntries(carryParams),
        ].map(([name, value]) => (
          <input
            key={`${name}=${value}`}
            type="hidden"
            name={name}
            value={String(value)}
          />
        ))}
      </form>

      {facetChips.length > 0 ? (
        <p className="flex flex-wrap items-center gap-2 text-sm wrap-anywhere text-muted-foreground">
          {facetChips.map(({ key, kind, value, patch }) => (
            <button
              key={key}
              type="button"
              onClick={() => onApply(patch)}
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
