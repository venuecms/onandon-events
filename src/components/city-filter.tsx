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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '#/components/ui/select'
import { useTrackedFilters } from '#/lib/analytics/use-tracked-filters'
import { fetchFacetOptions } from '#/lib/events/functions'
import {
  NEAR_ME_LABEL,
  RADIUS_OPTIONS,
  cityFilterLabel,
  cityFilterRoute,
  effectiveRadiusKm,
  explicitRadiusKm,
  geoClearPatch,
  geoFilterPatch,
  hasGeoCoords,
  toEventFilters,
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

  const {
    data: options = [],
    isFetching,
    isError,
  } = useQuery({
    queryKey: ['facet-options', 'city', q],
    queryFn: () => fetchFacetOptions({ data: { facet: 'city', q } }),
    enabled: open,
    placeholderData: keepPreviousData,
    staleTime: PUBLIC_READ_STALE_TIME,
  })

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
  const geoActive = hasGeoCoords(search)

  // The display value goes through effectiveRadiusKm so a missing or
  // nonsensical ?radius= labels the circle actually searched.
  const radiusKm = effectiveRadiusKm(search)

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
            <CommandList className={cn(isFetching && 'opacity-60')}>
              <CommandEmpty>
                {isError
                  ? 'Couldn’t load cities — try again.'
                  : isFetching
                    ? 'Searching…'
                    : 'No matches.'}
              </CommandEmpty>
              {/* Only over the whole list: under a typed search it would hold the
                default Enter highlight above the city being looked for. */}
              {query === '' ? (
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
                      search.city?.toLowerCase() === option.value.toLowerCase()
                        ? 'opacity-100'
                        : 'opacity-0',
                    )}
                    aria-hidden
                  />
                </CommandItem>
              ))}
            </CommandList>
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
        pick writes, so a return visit restores both together. Only while
        coordinates are in force; a bare city label or no location at all
        gives a radius nothing to size. */}
      {geoActive ? (
        <Select
          // Controlled by the *explicit* radius, empty when only the default
          // is in force: Radix fires onValueChange only when the value
          // differs, so controlling with effectiveRadiusKm made "pick the
          // default on purpose" a silent no-op — the one choice that must be
          // written so it survives the default later changing. Empty also
          // keeps the item checkmarks honest: nothing is ticked until the
          // viewer has actually chosen. The trigger renders its own label, so
          // the displayed radius is still the effective one either way.
          value={String(explicitRadiusKm(search) ?? '')}
          onValueChange={(radius) => {
            const km = Number(radius)
            // Persisted first, applied second — same order as a city pick, so
            // the navigation can't outrun the write. The URL's coordinates go
            // along: a radius sized for a shared link's location must not be
            // grafted onto whatever different city the store holds.
            saveLocationRadius(km, { lat: search.lat, lng: search.lng })
            apply({ radius: km })
          }}
        >
          <SelectTrigger
            aria-label={`Search radius: ${radiusKm} km`}
            size="sm"
            // Restyled to sit in the header row like the location trigger
            // beside it: borderless, the row's own type size, no field chrome.
            className="h-auto gap-1 rounded-lg border-none bg-transparent p-1 text-sm font-medium shadow-none dark:bg-transparent dark:hover:bg-transparent"
          >
            {radiusKm} km
          </SelectTrigger>
          <SelectContent align="end">
            {RADIUS_OPTIONS.map((r) => (
              <SelectItem key={r} value={String(r)}>
                Within {r} km
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}
    </div>
  )
}
