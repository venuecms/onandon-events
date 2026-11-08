import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useRouter, useRouterState } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  CheckIcon,
  ChevronDownIcon,
  GlobeIcon,
  LoaderCircleIcon,
  LocateFixedIcon,
  XIcon,
} from 'lucide-react'
import { RadiusSelect } from '#/components/radius-select'
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from '#/components/ui/command'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '#/components/ui/popover'
import { useTrackedFilters } from '#/lib/analytics/use-tracked-filters'
import { CITY_PICKER_LIMIT, cityOptionsForQuery } from '#/lib/events/cities'
import { fetchFacetOptions } from '#/lib/events/functions'
import {
  NEAR_ME_LABEL,
  cityFilterLabel,
  cityFilterRoute,
  cityKey,
  explicitRadiusKm,
  geoClearPatch,
  geoFilterPatch,
  toEventFilters,
  usableCoords,
} from '#/lib/events/filter'
import {
  locationSelectionOfRegion,
  saveLocationRadius,
  saveLocationSelection,
} from '#/lib/events/location-selection'
import { PUBLIC_READ_STALE_TIME } from '#/lib/query-cache'
import { useDebouncedValue } from '#/lib/use-debounced-value'
import { useLocateMe } from '#/lib/use-locate-me'
import { cn } from '#/lib/utils'
import type { FacetOption } from '#/lib/events/filter'
import type { EventFilters } from '#/lib/events/types'

// These two pick a location of their own: signing in has nothing to search
// yet, and /welcome has a region step.
const HIDDEN_ON = ['/login', '/welcome']

// A cmdk value no facet string will be: the option sits in the same list as the
// cities, which are untrusted strings.
const NEAR_ME_VALUE = '__near_me__'

// The top bar's location, and the only control that sets one: which city is being
// searched, or Near Me — with the radius that sizes it beside it while one is in
// force. The URL holds both, so anything else that writes the geo params (the
// map's prompt, a shared link) shows up here with nothing to keep in sync.
export function CityFilter({ signedIn }: { signedIn: boolean }) {
  const router = useRouter()
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })
  const rawSearch = useRouterState({
    select: (state) => state.location.search,
  })
  const search = useMemo(() => toEventFilters(rawSearch), [rawSearch])

  const navigateApply = useCallback(
    (patch: Partial<EventFilters>) => {
      void router.navigate({
        to: cityFilterRoute(pathname, signedIn),
        search: (prev: Record<string, unknown>): EventFilters => ({
          ...toEventFilters(prev),
          ...patch,
        }),
      })
    },
    [router, pathname, signedIn],
  )
  const clearLocation = useCallback(
    () => navigateApply(geoClearPatch()),
    [navigateApply],
  )
  // Here rather than in a route: this control outlives every route it filters.
  const { apply, clear } = useTrackedFilters(
    search,
    navigateApply,
    clearLocation,
  )

  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const q = useDebouncedValue(query.trim(), 200)

  const { locateMe, locating, geoError, cancelLocate } = useLocateMe(
    (coords) => {
      // The grant's coordinates persist with the selection — and the radius
      // already in force rides along (VEN-1047 follow-up) — so the next visit
      // filters near here, at this size, instead of re-prompting.
      saveLocationSelection({
        ...locationSelectionOfRegion({
          lat: coords.latitude,
          lng: coords.longitude,
        }),
        radiusKm: explicitRadiusKm(search),
      })
      apply(geoFilterPatch(coords.latitude, coords.longitude))
      close()
    },
  )

  // No landing restore effect here any more: every route the control filters
  // — `/` included, since the session moved into root beforeLoad context —
  // restores the persisted selection in its own beforeLoad, before its
  // loader runs (see location-restore.ts).

  // Another control changed the location while the permission prompt was open:
  // a late grant must not overwrite that choice.
  useEffect(() => {
    cancelLocate()
  }, [search.lat, search.lng, search.city, cancelLocate])

  // The popover can be closed while the prompt is up, and this is the only place
  // the failure is written.
  useEffect(() => {
    if (geoError) setOpen(true)
  }, [geoError])

  // What is in the box right now, ahead of the debounce. The curated half of
  // the list is filtered against this rather than `q`, so it narrows on the
  // keystroke instead of 200ms later, and an emptied box drops the last
  // query's results at once instead of leaving them under the full list.
  const typed = query.trim()
  const {
    data: fetched = [],
    isFetching,
    isError,
  } = useQuery({
    queryKey: ['facet-options', 'city', q],
    queryFn: () =>
      fetchFacetOptions({
        data: { facet: 'city', q, limit: CITY_PICKER_LIMIT },
      }),
    // Only a typed query needs the server: the unqueried list is
    // DEFAULT_CITIES, a constant this bundle already holds (VEN-1061), so
    // asking for it would buy a round-trip on every open and a picker with
    // no cities in it at all whenever that request failed.
    enabled: open && q !== '',
    placeholderData: keepPreviousData,
    staleTime: PUBLIC_READ_STALE_TIME,
  })
  // The box holds something the server hasn't been asked about yet. Reads as
  // loading rather than as "No matches": the curated half has already
  // narrowed, and the store's half is a keystroke behind.
  const pending = isFetching || typed !== q

  const options = useMemo(() => {
    // Merged here rather than taken from the server, because the curated
    // cities are in the bundle: they stay listed through a request that is
    // pending, failed, or offline. `fetched` is ignored while the box is
    // empty — keepPreviousData would otherwise hold the last query's cities
    // under the unqueried list.
    const listed = cityOptionsForQuery(
      typed === '' ? [] : fetched,
      typed,
      CITY_PICKER_LIMIT,
    )
    if (typed !== '') return listed
    // The city in force leads the unqueried list when it isn't already in it,
    // the same way FacetCombobox carries its selection — otherwise a city the
    // curated list doesn't name (typed, or arrived on a shared link) shows no
    // tick anywhere and the control reads as though nothing is picked. Its
    // coordinates come from the URL, through the same usableCoords gate
    // saveLocationSelection applies: an option minted from `?lat=0&lng=0`
    // would tick but silently fail to persist when picked.
    const { city, lat, lng } = search
    if (!city || lat === undefined || lng === undefined) return listed
    if (!usableCoords(lat, lng)) return listed
    if (listed.some((o) => cityKey(o.value) === cityKey(city))) return listed
    return [{ value: city, count: 0, lat, lng }, ...listed]
  }, [fetched, typed, search])

  function close() {
    setOpen(false)
    setQuery('')
  }

  function pickCity(option: FacetOption) {
    if (option.lat === undefined || option.lng === undefined) return
    cancelLocate()
    // The radius in force survives a change of city, in the URL (the patch
    // leaves the param alone) and in the store alike.
    saveLocationSelection({
      kind: 'city',
      lat: option.lat,
      lng: option.lng,
      city: option.value,
      radiusKm: explicitRadiusKm(search),
    })
    apply(geoFilterPatch(option.lat, option.lng, option.value))
    close()
  }

  if (HIDDEN_ON.includes(pathname)) return null

  const label = cityFilterLabel(search)
  const nearMe = label === NEAR_ME_LABEL
  const Icon = locating ? LoaderCircleIcon : GlobeIcon

  return (
    // Its own tight row: the header lays its children out at lg:gap-12, and
    // the radius is part of this control, not a neighbour of it.
    <div className="flex min-w-0 items-center gap-1">
      <Popover
        open={open}
        onOpenChange={(next) => (next ? setOpen(true) : close())}
      >
        <PopoverTrigger
          role="combobox"
          aria-expanded={open}
          aria-label={`Location: ${label}`}
          className="flex min-w-0 items-center gap-2 rounded-lg p-1 text-sm font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <Icon
            className={cn('size-4 shrink-0', locating && 'animate-spin')}
            aria-hidden
          />
          <span className="max-w-24 truncate sm:max-w-44">{label}</span>
          <ChevronDownIcon className="size-4 shrink-0" aria-hidden />
        </PopoverTrigger>
        <PopoverContent className="w-60 p-0" align="end">
          <Command shouldFilter={false}>
            <CommandInput
              value={query}
              onValueChange={setQuery}
              placeholder="Search cities…"
            />
            <CommandList className={cn(pending && 'opacity-60')}>
              <CommandEmpty>
                {pending ? 'Searching…' : 'No matches.'}
              </CommandEmpty>
              {/* Only over the whole list: under a typed search it would hold the
                default Enter highlight above the city being looked for. On the
                trimmed query, like the list itself — whitespace alone is not a
                search, and hiding this under it only took the row away. */}
              {typed === '' ? (
                <CommandItem value={NEAR_ME_VALUE} onSelect={locateMe}>
                  {locating ? (
                    <LoaderCircleIcon className="animate-spin" aria-hidden />
                  ) : (
                    <LocateFixedIcon aria-hidden />
                  )}
                  <span className="flex-1 truncate">{NEAR_ME_LABEL}</span>
                  <CheckIcon
                    className={cn(nearMe ? 'opacity-100' : 'opacity-0')}
                    aria-hidden
                  />
                </CommandItem>
              ) : null}
              {options.map((option) => (
                <CommandItem
                  key={option.value}
                  value={option.value}
                  onSelect={() => pickCity(option)}
                >
                  <GlobeIcon aria-hidden />
                  <span className="flex-1 truncate">{option.value}</span>
                  <CheckIcon
                    className={cn(
                      // On cityKey, not a lowercase compare: the stored label
                      // and the curated one can differ by a diacritic alone
                      // ("Malmo" vs "Malmö") and are still the same pick.
                      search.city &&
                        cityKey(search.city) === cityKey(option.value)
                        ? 'opacity-100'
                        : 'opacity-0',
                    )}
                    aria-hidden
                  />
                </CommandItem>
              ))}
            </CommandList>
            {/* Outside CommandEmpty, which only paints when the list is: the
                curated cities answer a typed query on their own now, so a
                dead facet request would otherwise leave a short list looking
                like the whole answer. The cities still listed are real, so
                this reports the search that failed rather than the list. */}
            {isError ? (
              <p
                className="border-t px-3 py-2 text-sm text-muted-foreground"
                role="status"
              >
                Couldn’t search cities — try again.
              </p>
            ) : null}
            {geoError ? (
              <p
                className="border-t px-3 py-2 text-sm text-destructive"
                role="alert"
              >
                {geoError}
              </p>
            ) : null}
            {/* Outside the list, as in FacetCombobox: it must not take the default
              Enter highlight from a typed match. */}
            {search.city || nearMe ? (
              <button
                type="button"
                className="flex w-full items-center gap-2 border-t px-3 py-2 text-sm text-muted-foreground hover:text-foreground"
                onClick={() => {
                  cancelLocate()
                  // Anywhere is a choice of its own: stored, so the routes'
                  // beforeLoad restore won't bounce the cleared city back.
                  saveLocationSelection({ kind: 'anywhere' })
                  clear()
                  close()
                }}
              >
                <XIcon className="size-4" aria-hidden />
                Clear location
              </button>
            ) : null}
          </Command>
        </PopoverContent>
      </Popover>
      {/* The radius beside the location it sizes (VEN-1047 follow-up) — here
        because the two are one selection: this writes the store the location
        pick writes, so a return visit restores both together. */}
      <RadiusSelect
        search={search}
        onChange={(km) => {
          // Persisted first, applied second — same order as a city pick, so
          // the navigation can't outrun the write. The URL's coordinates go
          // along: a radius sized for a shared link's location must not be
          // grafted onto whatever different city the store holds.
          saveLocationRadius(km, { lat: search.lat, lng: search.lng })
          apply({ radius: km })
        }}
      />
    </div>
  )
}
