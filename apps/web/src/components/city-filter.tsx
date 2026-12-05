import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useRouter, useRouterState } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  CheckIcon,
  ChevronDownIcon,
  GlobeIcon,
  LoaderCircleIcon,
  LocateFixedIcon,
  XIcon,
} from 'lucide-react'
import { LocationConsentDialog } from '#/components/location-consent-dialog'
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
import { fetchFacetOptions } from '#/lib/events/api'
import {
  cityFilterLabel,
  cityFilterRoute,
  cityKey,
  explicitRadiusKm,
  geoFilterPatch,
  toUrlFilters,
  usableGridCoords,
} from '#/lib/events/filter'
import {
  locationSelectionOfRegion,
  saveLocationRadius,
  saveLocationSelection,
  withStoredLocation,
} from '#/lib/events/location-selection'
import { useStoredLocation } from '#/lib/events/use-stored-location'
import { shouldPromptForLocation } from '#/lib/location-prompt'
import {
  locationPromptSeen,
  markLocationPromptSeen,
} from '#/lib/onboarding/first-run'
import { PUBLIC_READ_STALE_TIME } from '#/lib/query-cache'
import { useDebouncedValue } from '#/lib/use-debounced-value'
import { useLocateMe } from '#/lib/use-locate-me'
import { cn } from '#/lib/utils'
import { useTranslate } from '#/lib/i18n/context'
import type { FacetOption } from '#/lib/events/filter'
import type { EventFilters } from '#/lib/events/types'

const HIDDEN_ON = ['/login', '/welcome']

// A cmdk value no facet string will be: the cities beside it are untrusted strings.
const NEAR_ME_VALUE = '__near_me__'

// The only control that sets a location. Kept in the store, not the URL, because coordinates in a query string
// end up in every link the viewer shares; a write is not a route change, so the store subscription re-renders.
export function CityFilter({ signedIn }: { signedIn: boolean }) {
  const t = useTranslate()
  const router = useRouter()
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })
  const rawSearch = useRouterState({
    select: (state) => state.location.search,
  })
  const search = useMemo(() => toUrlFilters(rawSearch), [rawSearch])

  // Read during render on both sides of SSR (the cookie rides the request) so server and first client render agree.
  const stored = useStoredLocation()
  // The same merge useLocatedFilters performs, inlined because the selection itself is wanted above.
  const effective = useMemo(
    () => withStoredLocation(search, stored),
    [search, stored],
  )

  // The pick is already in the store: this is a route hop only, and none on the feed it filters.
  const navigateApply = useCallback(() => {
    const to = cityFilterRoute(pathname, signedIn)
    if (to === pathname) return
    void router.navigate({
      to,
      search: (prev: Record<string, unknown>): EventFilters =>
        toUrlFilters(prev),
    })
  }, [router, pathname, signedIn])
  // Here rather than in a route: this control outlives every route it filters.
  const { apply, clear } = useTrackedFilters(
    effective,
    navigateApply,
    navigateApply,
  )

  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const q = useDebouncedValue(query.trim(), 200)
  // Nothing reaches navigator.geolocation from this control except through this explainer.
  const [consentOpen, setConsentOpen] = useState(false)

  const { locateMe, locating, geoError, cancelLocate } = useLocateMe(
    (coords) => {
      saveLocationSelection({
        ...locationSelectionOfRegion({
          lat: coords.latitude,
          lng: coords.longitude,
        }),
        radiusKm: explicitRadiusKm(effective),
      })
      apply(geoFilterPatch(coords.latitude, coords.longitude))
      setConsentOpen(false)
      close()
    },
  )

  // Only where an answer lands on this very page: elsewhere the modal's primary button would navigate away.
  const asksHere = cityFilterRoute(pathname, signedIn) === pathname

  // Opened after mount so SSR and hydration agree. Not once per mount (the header outlives navigations); the ref
  // guards re-firing where storage is denied and the flag cannot.
  const askedThisSession = useRef(false)
  useEffect(() => {
    if (askedThisSession.current) return
    if (
      !shouldPromptForLocation({
        selection: stored,
        seen: locationPromptSeen(),
        asksHere,
      })
    ) {
      return
    }
    askForLocation()
  }, [stored, asksHere])

  // Set here rather than in the effect, so Near Me silences the arrival ask even where the flag cannot be stored.
  function askForLocation() {
    askedThisSession.current = true
    markLocationPromptSeen()
    // Retires an earlier request and its error, so the dialog opens on the explainer, not the last denial.
    cancelLocate()
    close()
    setConsentOpen(true)
  }

  // Retires an unanswered browser prompt so its late reply cannot report into a closed dialog.
  function dismissConsent() {
    cancelLocate()
    setConsentOpen(false)
  }

  // A late grant must not overwrite a location another control set while the prompt was open.
  useEffect(() => {
    cancelLocate()
  }, [effective.lat, effective.lng, effective.city, cancelLocate])

  // Ahead of the debounce, so the curated half narrows per keystroke.
  const typed = query.trim()
  const {
    data: fetched = [],
    isFetching,
    isError,
  } = useQuery({
    queryKey: ['facet-options', 'city', q],
    queryFn: ({ signal }) =>
      fetchFacetOptions(
        { facet: 'city', q, limit: CITY_PICKER_LIMIT },
        { signal },
      ),
    // The unqueried list is DEFAULT_CITIES, already in the bundle.
    enabled: open && q !== '',
    placeholderData: keepPreviousData,
    staleTime: PUBLIC_READ_STALE_TIME,
  })
  const pending = isFetching || typed !== q

  const options = useMemo(() => {
    // Curated cities stay listed through a pending or failed request. `fetched` is ignored on an empty box, or
    // keepPreviousData would hold the last query's cities.
    const listed = cityOptionsForQuery(
      typed === '' ? [] : fetched,
      typed,
      CITY_PICKER_LIMIT,
    )
    if (typed !== '') return listed
    // The city in force leads the list when absent, or nothing shows a tick. Through the gate
    // saveLocationSelection stores by, so an option that grids onto 0,0 cannot tick and then fail to persist.
    const { city, lat, lng } = effective
    if (!city || lat === undefined || lng === undefined) return listed
    if (!usableGridCoords(lat, lng)) return listed
    if (listed.some((o) => cityKey(o.value) === cityKey(city))) return listed
    return [{ value: city, count: 0, lat, lng }, ...listed]
  }, [fetched, typed, effective])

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
      radiusKm: explicitRadiusKm(effective),
    })
    apply(geoFilterPatch(option.lat, option.lng, option.value))
    close()
  }

  if (HIDDEN_ON.includes(pathname)) return null

  // `nearMe` comes off `kind`, not the rendered string, so the tick and icon hold in every language.
  const shown = cityFilterLabel(effective)
  const nearMe = shown.kind === 'nearMe'
  const label =
    shown.kind === 'city'
      ? shown.city
      : shown.kind === 'nearMe'
        ? t('filters.nearMe')
        : t('filters.anywhere')
  const Icon = locating ? LoaderCircleIcon : GlobeIcon

  return (
    <div className="flex min-w-0 items-center gap-1">
      <Popover
        open={open}
        onOpenChange={(next) => (next ? setOpen(true) : close())}
      >
        <PopoverTrigger
          role="combobox"
          aria-expanded={open}
          aria-label={t('filters.locationLabel', { label })}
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
              placeholder={t('filters.citiesPlaceholder')}
            />
            <CommandList className={cn(pending && 'opacity-60')}>
              <CommandEmpty>
                {pending
                  ? t('filters.citiesSearching')
                  : t('filters.citiesNoMatches')}
              </CommandEmpty>
              {/* Only over the whole list: under a typed search it would take the default Enter highlight. */}
              {typed === '' ? (
                // Every press opens the explainer: a viewer who denied the permission cannot get the browser to re-ask.
                <CommandItem value={NEAR_ME_VALUE} onSelect={askForLocation}>
                  <LocateFixedIcon aria-hidden />
                  <span className="flex-1 truncate">{t('filters.nearMe')}</span>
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
                      // cityKey, not a lowercase compare: "Malmo" and "Malmö" are the same pick.
                      effective.city &&
                        cityKey(effective.city) === cityKey(option.value)
                        ? 'opacity-100'
                        : 'opacity-0',
                    )}
                    aria-hidden
                  />
                </CommandItem>
              ))}
            </CommandList>
            {/* Outside CommandEmpty, which paints only when the list is empty: curated cities would hide a failed search. */}
            {isError ? (
              <p
                className="border-t px-3 py-2 text-sm text-muted-foreground"
                role="status"
              >
                {t('filters.citiesError')}
              </p>
            ) : null}
            {/* Outside the list: it must not take the default Enter highlight from a typed match. */}
            {effective.city || nearMe ? (
              <button
                type="button"
                className="flex w-full items-center gap-2 border-t px-3 py-2 text-sm text-muted-foreground hover:text-foreground"
                onClick={() => {
                  cancelLocate()
                  // Stored explicitly: no entry means "never chose", which gates the consent explainer.
                  saveLocationSelection({ kind: 'anywhere' })
                  clear()
                  close()
                }}
              >
                <XIcon className="size-4" aria-hidden />
                {t('common.clearLocation')}
              </button>
            ) : null}
          </Command>
        </PopoverContent>
      </Popover>
      <RadiusSelect
        search={effective}
        onChange={(km) => {
          // Persisted before reported. The coordinates go along: another tab may have moved the store since this render.
          saveLocationRadius(km, { lat: effective.lat, lng: effective.lng })
          apply({ radius: km })
        }}
      />
      <LocationConsentDialog
        open={consentOpen}
        locating={locating}
        geoError={geoError}
        onConfirm={locateMe}
        onDismiss={dismissConsent}
      />
    </div>
  )
}
