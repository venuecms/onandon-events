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
import { useTrackedFilters } from '#/lib/analytics/use-tracked-filters'
import { fetchFacetOptions } from '#/lib/events/functions'
import {
  NEAR_ME_LABEL,
  cityFilterLabel,
  cityFilterRoute,
  geoClearPatch,
  geoFilterPatch,
  hasLocationParams,
  toEventFilters,
} from '#/lib/events/filter'
import {
  locationSelectionOfRegion,
  readLocationSelection,
  saveLocationSelection,
  storedLocationPatch,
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
// searched, or Near Me. The URL holds it, so anything else that writes the geo
// params (the map's prompt, a shared link) shows up here with nothing to keep in
// sync.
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
    (patch: Partial<EventFilters>, opts?: { replace?: boolean }) => {
      void router.navigate({
        to: cityFilterRoute(pathname, signedIn),
        search: (prev: Record<string, unknown>): EventFilters => ({
          ...toEventFilters(prev),
          ...patch,
        }),
        replace: opts?.replace ?? false,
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
      // The grant's coordinates persist with the selection, so the next
      // visit filters near here immediately instead of re-prompting.
      saveLocationSelection(
        locationSelectionOfRegion({
          lat: coords.latitude,
          lng: coords.longitude,
        }),
      )
      apply(geoFilterPatch(coords.latitude, coords.longitude))
      close()
    },
  )

  // Re-apply the persisted selection on the landing feed (VEN-1047). /events
  // and /map restore in their beforeLoad — before their loaders run — but
  // `/` is For You only when signed in, which a beforeLoad cannot know, so
  // the one route left to this effect is the signed-in landing page
  // (cityFilterRoute('/', signedIn) === '/' exactly then). An explicit clear
  // stores Anywhere, which storedLocationPatch answers with null — so
  // clearing sticks and this can run on every location-less state rather
  // than guessing which ones are "first" visits. navigateApply rather than
  // `apply`: restoring a previous choice is not a filter change to track.
  // `replace`, so the location-less URL doesn't survive as a history entry
  // whose Back would immediately bounce forward again.
  const locationless = !hasLocationParams(search)
  // cityFilterRoute resolves to '/' exactly when this IS the signed-in
  // landing page, so the mapping stays the one source of the route decision.
  const applicableHere = cityFilterRoute(pathname, signedIn) === '/'
  useEffect(() => {
    if (!locationless || !applicableHere) return
    const patch = storedLocationPatch(readLocationSelection())
    if (patch) navigateApply(patch, { replace: true })
  }, [locationless, applicableHere, navigateApply])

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
    saveLocationSelection({
      kind: 'city',
      lat: option.lat,
      lng: option.lng,
      city: option.value,
    })
    apply(geoFilterPatch(option.lat, option.lng, option.value))
    close()
  }

  if (HIDDEN_ON.includes(pathname)) return null

  const label = cityFilterLabel(search)
  const nearMe = label === NEAR_ME_LABEL
  const Icon = locating ? LoaderCircleIcon : GlobeIcon

  return (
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
                // Anywhere is a choice of its own: stored, so the re-apply
                // effect above won't bounce the cleared city back.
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
  )
}
