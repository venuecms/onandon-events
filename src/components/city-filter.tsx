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
import { fetchFacetOptions } from '#/lib/events/functions'
import {
  cityFilterLabel,
  cityFilterRoute,
  cityKey,
  explicitRadiusKm,
  geoFilterPatch,
  toUrlFilters,
  usableCoords,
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

// These two pick a location of their own: signing in has nothing to search
// yet, and /welcome has a region step.
const HIDDEN_ON = ['/login', '/welcome']

// A cmdk value no facet string will be: the option sits in the same list as the
// cities, which are untrusted strings.
const NEAR_ME_VALUE = '__near_me__'

// The top bar's location, and the only control that sets one: which city is
// being searched, or Near Me — with the radius that sizes it beside it while
// one is in force. The store holds both (VEN-1085), so this control and every
// feed in the app read one answer, on every page: this header outlives each
// route, and the location filters the three that have a feed whether or not
// the viewer is looking at one of them.
//
// The store, and not the URL, because coordinates in a query string are in
// every link the viewer shares. What that costs here is the one thing a
// navigation used to do for free: a write is not a route change, so it is a
// subscription to the store — useStoredLocation here, useLocatedFilters on
// the routes — that re-renders this control and the feed under it.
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

  // The stored selection, subscribed to. The selection itself and not just
  // the filters it produces, because this control is the one surface that has
  // to tell "never chose" from an explicit Anywhere — see the consent gate
  // below, which is the whole reason that distinction is stored.
  //
  // Read during render on both sides of the SSR boundary — the cookie rides
  // the request — so the server HTML and the first client render agree on the
  // location, where an after-mount read would have put "Anywhere" in the HTML
  // of every page and flipped it at hydration.
  const stored = useStoredLocation()
  // What this control reports and ticks, and what the feed under it is read
  // under: the URL's filters, located by the store. The same merge
  // useLocatedFilters performs for the routes — inlined only because the
  // selection itself is wanted above.
  const effective = useMemo(
    () => withStoredLocation(search, stored),
    [search, stored],
  )

  // Where a location pick leaves the viewer: on the feed it filters. The pick
  // itself has already gone into the store by the time this runs, so nothing
  // about the location rides along — this is a route hop and nothing else,
  // and on a page that already is that feed there is nothing to hop to. (The
  // URL's own filters are kept: toUrlFilters off `prev` is the same object
  // the route validated, minus anything that isn't a filter.)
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
  // On `effective`, because that is the filter state its applies change —
  // the store is where the location lives, so an intent lands when the store
  // says it did and not when a URL does.
  const { apply, clear } = useTrackedFilters(
    effective,
    navigateApply,
    navigateApply,
  )

  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const q = useDebouncedValue(query.trim(), 200)
  // The explainer in front of the browser's permission prompt (VEN-1063).
  // Nothing reaches navigator.geolocation from this control except through it.
  const [consentOpen, setConsentOpen] = useState(false)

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
        radiusKm: explicitRadiusKm(effective),
      })
      apply(geoFilterPatch(coords.latitude, coords.longitude))
      setConsentOpen(false)
      close()
    },
  )

  // Where an answer to the explainer would land. Asking only where that is
  // this very page keeps an unprompted modal off the pages a location does
  // not filter — an event someone followed a link to read, /saved,
  // /venues/<did> — where its primary button would navigate them away. It
  // subsumes HIDDEN_ON: /login and /welcome both route elsewhere.
  const asksHere = cityFilterRoute(pathname, signedIn) === pathname

  // Open the explainer when a viewer who has never told us where to search
  // arrives (VEN-1063). After mount, so the server render and the first
  // client render agree that nothing is open — the facts it turns on live in
  // a cookie and in localStorage, and SSR can read neither.
  //
  // Not a once-per-mount effect: this header outlives every navigation, so a
  // viewer who lands on /login (where the control is hidden) and then reaches
  // the feed would never be asked. What stops it re-firing is the pair below,
  // and it is a pair on purpose — the flag alone cannot carry it where
  // storage is denied (privacy mode, a blocked third-party context), and
  // there the modal would reappear on every filter the viewer typed.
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

  // Opening it is what counts as asked, on either path: a viewer who read it
  // here and picked Near Me must not meet it again as an arrival modal, and
  // one who dismissed it is answered either way. Set here rather than in the
  // effect so a press of Near Me on a device that cannot store the flag
  // still silences the arrival ask for the rest of the visit.
  function askForLocation() {
    askedThisSession.current = true
    markLocationPromptSeen()
    // Any request still out from an earlier ask is retired, and its error
    // with it: the dialog opens on the explainer, not on the last denial.
    cancelLocate()
    // The popover gives way rather than sitting under a focus trap.
    close()
    setConsentOpen(true)
  }

  // Escape, the overlay and Not now are one answer: no request is started,
  // and an unanswered browser prompt is retired so its late reply cannot
  // report an error into a dialog that is no longer up.
  function dismissConsent() {
    cancelLocate()
    setConsentOpen(false)
  }

  // No landing restore effect here any more, and no beforeLoad redirect
  // either (VEN-1085): the stored selection is merged into the filters every
  // feed reads, so there is nothing to restore onto a URL.

  // Another control changed the location while the permission prompt was open:
  // a late grant must not overwrite that choice.
  useEffect(() => {
    cancelLocate()
  }, [effective.lat, effective.lng, effective.city, cancelLocate])

  // No effect pulling the popover open on a failure any more: the request can
  // only have started from the consent dialog, which is still up to report it
  // (VEN-1063) — and is also where the retry lives, since a denied browser
  // will not re-ask on its own.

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
    // The city in force leads the unqueried list when it isn't already in it
    // — otherwise a city the
    // curated list doesn't name (typed once, or stored by an older version)
    // shows no tick anywhere and the control reads as though nothing is
    // picked. Its coordinates come from the stored selection, through the
    // same usableCoords gate saveLocationSelection applies: an option minted
    // from a 0,0 entry would tick but silently fail to persist when picked.
    const { city, lat, lng } = effective
    if (!city || lat === undefined || lng === undefined) return listed
    if (!usableCoords(lat, lng)) return listed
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
    // The radius in force survives a change of city.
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

  // The case, then the words for it (VEN-1096). `nearMe` is read off `kind`
  // rather than off the rendered string, which is what keeps the tick and the
  // icon right in every language.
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
              {/* Only over the whole list: under a typed search it would hold the
                default Enter highlight above the city being looked for. On the
                trimmed query, like the list itself — whitespace alone is not a
                search, and hiding this under it only took the row away. */}
              {typed === '' ? (
                // Every press opens the explainer rather than going straight
                // to the browser (VEN-1063). Deliberately every press, not
                // just the first: a viewer who denied the permission cannot
                // get the browser to ask again by itself, and this dialog is
                // the only place that says so and offers the retry.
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
                      // On cityKey, not a lowercase compare: the stored label
                      // and the curated one can differ by a diacritic alone
                      // ("Malmo" vs "Malmö") and are still the same pick.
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
                {t('filters.citiesError')}
              </p>
            ) : null}
            {/* No geolocation failure reported here any more: the request can
                only have started from the consent dialog, which is still up to
                report it and to offer the retry (VEN-1063). */}
            {/* Outside the list on purpose: it must not take the default
              Enter highlight from a typed match. */}
            {effective.city || nearMe ? (
              <button
                type="button"
                className="flex w-full items-center gap-2 border-t px-3 py-2 text-sm text-muted-foreground hover:text-foreground"
                onClick={() => {
                  cancelLocate()
                  // Anywhere is a choice of its own, and stored as one: the
                  // absence of an entry means "never chose", which is what
                  // the consent explainer is gated on.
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
      {/* The radius beside the location it sizes (VEN-1047 follow-up) — here
        because the two are one selection: this writes the store the location
        pick writes, so a return visit restores both together. */}
      <RadiusSelect
        search={effective}
        onChange={(km) => {
          // Persisted first, reported second — same order as a city pick, so
          // the report cannot outrun the write it is about. The coordinates
          // in force go along: they are what the radius was sized for, and
          // another tab may have moved the store since this render.
          saveLocationRadius(km, { lat: effective.lat, lng: effective.lng })
          apply({ radius: km })
        }}
      />
      {/* Inside the control that owns every location write, so the grant it
          returns persists and applies through exactly the same path a city
          pick does. It portals out of this row, so the header's layout is
          none of its business. */}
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
