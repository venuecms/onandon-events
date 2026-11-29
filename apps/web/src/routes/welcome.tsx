import {
  Link,
  createFileRoute,
  rootRouteId,
  useLoaderData,
  useNavigate,
  useRouter,
} from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AtSignIcon,
  CheckIcon,
  LoaderCircleIcon,
  LocateFixedIcon,
  UserPlusIcon,
} from 'lucide-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Button } from '#/components/ui/button'
import { LocationConsentDialog } from '#/components/location-consent-dialog'
import { PanelSkeleton } from '#/components/skeletons'
import { track } from '#/lib/analytics/client'
import { BRAND_NAME } from '#/lib/brand'
import {
  invalidateCuratedFeeds,
  patchFollowedVenues,
} from '#/lib/curation/queries'
import { venueAccentClass } from '#/lib/display'
import { DEFAULT_CITIES, defaultCityOptions } from '#/lib/events/cities'
import { cityKey, geoFilterPatch } from '#/lib/events/filter'
import {
  markLocationPromptSeen,
  markOnboarded,
  picksSearch,
  readInterests,
  readRegion,
  saveInterests,
  saveRegion,
} from '#/lib/onboarding/first-run'
import {
  clearLocationSelection,
  locationSelectionOfRegion,
  saveLocationSelection,
} from '#/lib/events/location-selection'
import { submitDiscoveryPrefs, submitFollowPack } from '#/lib/onboarding/api'
import { discoveryQuery } from '#/lib/onboarding/queries'
import { useLocateMe } from '#/lib/use-locate-me'
import { cn } from '#/lib/utils'
import type { OnboardingPayload } from '#/lib/onboarding/api'
import type { SavedRegion } from '#/lib/onboarding/first-run'
import type { FacetOption } from '#/lib/events/filter'
import type { StarterPack } from '@onandon/events-contracts'
import { useTranslate } from '#/lib/i18n/context'
import { isPlainMessageKey } from '#/lib/i18n/translate'
import type { Translator } from '#/lib/i18n/translate'

// The catch covers the transport, so a network blip degrades the options
// instead of unmounting the screen and the viewer's picks.
const TRANSPORT_FAILED: OnboardingPayload = {
  signedIn: false,
  packs: [],
  interestOptions: [],
  cityOptions: defaultCityOptions(DEFAULT_CITIES.length),
  followedDids: [],
  prefs: null,
  degraded: true,
}

export const Route = createFileRoute('/welcome')({
  // Through the shared entry the discovery rail also reads. The rejection is
  // swallowed because this route has no errorComponent.
  loader: async ({ context }) => {
    const user = await context.userPromise
    await context.queryClient
      .fetchQuery(discoveryQuery(user?.did ?? null))
      .catch(() => {})
  },
  // The feed links here; a preloadStaleTime of 0 would reload per hover.
  staleTime: 60_000,
  preloadStaleTime: 60_000,
  component: Welcome,
  pendingComponent: WelcomePending,
})

/** A stale payload can name a key this build lacks; it renders as itself. */
function packText(t: Translator, key: string): string {
  return isPlainMessageKey(key) ? t(key) : key
}

function WelcomePending() {
  return <PanelSkeleton label="skeleton.onboarding" width="max-w-2xl" />
}

// Split out so the body's hooks stay unconditional.
function Welcome() {
  const viewerDid = useLoaderData({ from: rootRouteId })?.did ?? null
  const { data, isPending } = useQuery(discoveryQuery(viewerDid))
  if (isPending) return <WelcomePending />
  return (
    <WelcomeBody payload={data ?? TRANSPORT_FAILED} viewerDid={viewerDid} />
  )
}

function WelcomeBody({
  payload,
  viewerDid,
}: {
  payload: OnboardingPayload
  viewerDid: string | null
}) {
  const t = useTranslate()
  const navigate = useNavigate()
  const router = useRouter()

  // The session this document was rendered for, not the payload's: its viewer
  // half degrades to signed-out, which would silently write picks to the browser.
  const signedIn = viewerDid !== null

  const [region, setRegion] = useState<SavedRegion | null>(null)
  // Packs overlap and followVenues is scan-then-create, so concurrent follows
  // could write duplicate records.
  const [followingPack, setFollowingPack] = useState<string | null>(null)
  const [consentOpen, setConsentOpen] = useState(false)
  const { locateMe, locating, geoError, cancelLocate } = useLocateMe(
    (coords) => {
      setRegion(geoFilterPatch(coords.latitude, coords.longitude))
      setConsentOpen(false)
    },
  )

  // Every press: a viewer who denied the permission can only retry from the dialog.
  function askForLocation() {
    markLocationPromptSeen()
    cancelLocate()
    setConsentOpen(true)
  }

  // Loaded after mount so SSR and hydration agree; localStorage wins over account
  // prefs. Seeded once per mount, or "Try again" would wipe in-progress picks.
  const [picksLoaded, setPicksLoaded] = useState(false)
  // By identity, so the write-back can tell a region change from its own seed and
  // a visit alone doesn't overwrite the header's location.
  const seededRegion = useRef<SavedRegion | null>(null)
  useEffect(() => {
    // Mirrored onto a fresh device once; this screen no longer shows interests.
    const accountInterests = payload.prefs?.interests ?? []
    if (readInterests().length === 0 && accountInterests.length > 0) {
      saveInterests(accountInterests)
    }
    const seeded = readRegion() ?? payload.prefs?.region ?? null
    seededRegion.current = seeded
    setRegion(seeded)
    setPicksLoaded(true)
  }, [])
  useEffect(() => {
    if (!picksLoaded) return
    saveRegion(region)
    if (region === seededRegion.current) return
    // Advance the baseline, or a later Clear after a null seed is skipped.
    seededRegion.current = region
    // Removing the chip clears to "never chose", not Anywhere.
    if (region === null) clearLocationSelection()
    else saveLocationSelection(locationSelectionOfRegion(region))
  }, [region, picksLoaded])

  // A restored region the curated list doesn't name leads the buttons, matched by cityKey.
  const cityButtons = useMemo(() => {
    const options = payload.cityOptions
    if (!region?.city) return options
    const key = cityKey(region.city)
    if (options.some((o) => cityKey(o.value) === key)) return options
    return [
      { value: region.city, count: 0, lat: region.lat, lng: region.lng },
      ...options,
    ]
  }, [payload.cityOptions, region])

  // Merged locally: a refetch per follow costs a store scan.
  const [justFollowed, setJustFollowed] = useState<string[]>([])
  const followed = useMemo(
    () => new Set([...payload.followedDids, ...justFollowed]),
    [payload.followedDids, justFollowed],
  )

  function pickCity(option: FacetOption) {
    if (option.lat === undefined || option.lng === undefined) return
    cancelLocate()
    setRegion(geoFilterPatch(option.lat, option.lng, option.value))
  }

  function finish() {
    markOnboarded()
    // The save effect only writes a region that differs from its seed, so commit here.
    if (region !== null) {
      saveLocationSelection(locationSelectionOfRegion(region))
    }
    const interests = readInterests()
    if (signedIn) {
      // Fire and forget. Empty interests go as null ("no opinion"), never [] (a clear).
      if (region !== null || interests.length > 0) {
        void submitDiscoveryPrefs({
          region,
          interests: interests.length > 0 ? interests : null,
        }).catch(() => {})
      }
      void navigate({ to: '/' })
      return
    }
    void navigate({
      to: '/events',
      search: picksSearch(interests.at(0)),
    })
  }

  // Hoisted: layout-overflow.test.ts registers this site by its expression's source text.
  const startingAround = t('welcome.startingAround', {
    city: region?.city ?? t('welcome.yourLocation'),
  })

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-10 pt-4">
      <section className="flex flex-col gap-1">
        <h1 className="font-display text-2xl font-bold tracking-tight">
          {t('welcome.title', { brand: BRAND_NAME })}
        </h1>
        <p className="text-sm text-muted-foreground">{t('welcome.subtitle')}</p>
      </section>

      {payload.degraded ? (
        <div className="flex items-center justify-between gap-4 rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          <p>{t('welcome.degraded')}</p>
          <Button variant="outline" onClick={() => void router.invalidate()}>
            {t('common.tryAgain')}
          </Button>
        </div>
      ) : null}

      {!signedIn ? (
        <section className="flex items-center gap-3 rounded-2xl border border-border/60 bg-card p-4">
          <AtSignIcon
            className="hidden size-5 shrink-0 text-muted-foreground sm:block"
            aria-hidden
          />
          <div className="min-w-0 flex-1">
            <p className="font-medium">{t('welcome.haveAccount')}</p>
            <p className="text-sm text-muted-foreground">
              {t('welcome.signInBody')}
            </p>
          </div>
          <Button className="shrink-0" asChild>
            <Link to="/login" search={{ returnTo: '/welcome' }}>
              {t('common.signIn')}
            </Link>
          </Button>
        </section>
      ) : null}

      <section className="flex flex-col gap-3">
        <StepHeading
          step={1}
          title={t('welcome.stepLocationTitle')}
          hint={t('welcome.stepLocationHint')}
        />
        <div className="flex flex-wrap items-center gap-2">
          {/* Through the explainer, not straight to the browser's prompt. */}
          <Button
            variant={region && !region.city ? 'default' : 'outline'}
            onClick={askForLocation}
            disabled={locating}
          >
            {locating ? (
              <LoaderCircleIcon className="size-4 animate-spin" aria-hidden />
            ) : (
              <LocateFixedIcon className="size-4" aria-hidden />
            )}
            {t('welcome.nearMe')}
          </Button>
          {cityButtons.map((option) => (
            <Button
              key={option.value}
              variant={
                region?.city && cityKey(region.city) === cityKey(option.value)
                  ? 'default'
                  : 'outline'
              }
              // Uncapped record value: it must be able to break, shrink and grow in height,
              // or it runs past <main>, which clips.
              className="whitespace-normal shrink wrap-anywhere h-auto min-h-9"
              onClick={() => pickCity(option)}
            >
              {option.value}
            </Button>
          ))}
        </div>
        {region ? (
          <p className="text-sm wrap-anywhere text-muted-foreground">
            {startingAround}{' '}
            <button
              type="button"
              className="underline underline-offset-2 hover:text-foreground"
              onClick={() => {
                cancelLocate()
                setRegion(null)
              }}
            >
              {t('common.clear')}
            </button>
          </p>
        ) : null}
        <LocationConsentDialog
          open={consentOpen}
          locating={locating}
          geoError={geoError}
          onConfirm={locateMe}
          onDismiss={() => {
            cancelLocate()
            setConsentOpen(false)
          }}
        />
      </section>

      <section className="flex flex-col gap-3">
        <StepHeading
          step={2}
          title={t('welcome.stepPacksTitle')}
          hint={t('welcome.stepPacksHint')}
        />
        {!signedIn && payload.packs.length > 0 ? (
          <p className="text-sm text-muted-foreground">
            <Link
              to="/login"
              search={{ returnTo: '/welcome' }}
              className="underline underline-offset-2 hover:text-foreground"
            >
              {t('common.signIn')}
            </Link>{' '}
            {t('welcome.signInToFollow')}
          </p>
        ) : null}
        {payload.packs.length === 0 && !payload.degraded ? (
          <p className="text-sm text-muted-foreground">
            {t('welcome.noPacks')}
          </p>
        ) : null}
        <div className="flex flex-col gap-3">
          {payload.packs.map((pack) => (
            <StarterPackCard
              key={pack.slug}
              pack={pack}
              viewerDid={viewerDid}
              signedIn={signedIn}
              followed={followed}
              locked={followingPack !== null && followingPack !== pack.slug}
              onPendingChange={(pending) =>
                setFollowingPack(pending ? pack.slug : null)
              }
              onFollowed={(dids) => {
                setJustFollowed((prev) => [...prev, ...dids])
                markOnboarded()
              }}
            />
          ))}
        </div>
      </section>

      <div className="flex items-center gap-3 pb-10">
        <Button onClick={finish}>{t('welcome.showMeEvents')}</Button>
        <p className="text-sm text-muted-foreground">
          {t('welcome.changeableLater')}
        </p>
      </div>
    </div>
  )
}

function StepHeading({
  step,
  title,
  hint,
}: {
  step: number
  title: string
  hint: string
}) {
  return (
    <div className="flex items-baseline gap-2">
      <span className="text-sm font-semibold text-muted-foreground">
        {step}.
      </span>
      <h2 className="font-display text-lg font-bold tracking-tight">{title}</h2>
      <span className="hidden text-sm text-muted-foreground sm:inline">
        {hint}
      </span>
    </div>
  )
}

type FollowState =
  | { k: 'idle' }
  | { k: 'pending' }
  | { k: 'error' }
  // Venues the server skipped as no longer known.
  | { k: 'done'; dropped: number }

function StarterPackCard({
  pack,
  viewerDid,
  signedIn,
  followed,
  locked,
  onPendingChange,
  onFollowed,
}: {
  pack: StarterPack
  viewerDid: string | null
  signedIn: boolean
  followed: Set<string>
  locked: boolean
  onPendingChange: (pending: boolean) => void
  onFollowed: (dids: string[]) => void
}) {
  const t = useTranslate()
  const queryClient = useQueryClient()
  // "done" is also derived from the shared followed-set, so an overlapping pack
  // can flip this card to Following.
  const [state, setState] = useState<FollowState>({ k: 'idle' })
  const allFollowed = pack.venues.every((v) => followed.has(v.did))
  const done = state.k === 'done' || allFollowed
  const dropped = state.k === 'done' ? state.dropped : 0

  async function followAll() {
    setState({ k: 'pending' })
    onPendingChange(true)
    try {
      // The server verifies these DIDs itself rather than re-resolving the pack.
      const res = await submitFollowPack({
        dids: pack.venues.map((v) => v.did),
      })
      setState({
        k: 'done',
        dropped: pack.venues.length - res.followedDids.length,
      })
      onFollowed(res.followedDids)
      // The discovery rail reads the same entry.
      patchFollowedVenues(queryClient, viewerDid, res.followedDids, true)
      invalidateCuratedFeeds(queryClient)
      // The server's confirmed count: it drops DIDs it can't verify.
      track('starter pack followed', {
        pack: pack.slug,
        venues: res.followedDids.length,
      })
    } catch {
      setState({ k: 'error' })
    } finally {
      onPendingChange(false)
    }
  }

  return (
    <div className="rounded-2xl border border-border/60 bg-card p-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 className="font-display font-bold">
            {packText(t, pack.titleKey)}
          </h3>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {packText(t, pack.descriptionKey)}
          </p>
        </div>
        <Button
          className="shrink-0"
          variant={done ? 'secondary' : 'default'}
          disabled={!signedIn || state.k === 'pending' || done || locked}
          onClick={() => void followAll()}
        >
          {state.k === 'pending' ? (
            <LoaderCircleIcon className="size-4 animate-spin" aria-hidden />
          ) : done ? (
            <CheckIcon className="size-4" aria-hidden />
          ) : (
            <UserPlusIcon className="size-4" aria-hidden />
          )}
          {!done
            ? t('welcome.followAll', { count: pack.venues.length })
            : dropped > 0
              ? t('welcome.followedSome', {
                  followed: pack.venues.length - dropped,
                  total: pack.venues.length,
                })
              : t('welcome.following')}
        </Button>
      </div>
      <ul className="mt-3 flex flex-col gap-1">
        {pack.venues.map((venue) => (
          <li key={venue.did} className="flex items-baseline gap-2 text-sm">
            <Link
              to="/venues/$did"
              params={{ did: venue.did }}
              className={cn(
                'truncate font-medium hover:underline',
                venueAccentClass(venue.label ?? venue.did),
              )}
            >
              {venue.label ?? venue.did}
            </Link>
            <span className="shrink-0 text-xs text-muted-foreground">
              {t('welcome.venueEvents', { count: venue.eventCount })}
            </span>
          </li>
        ))}
      </ul>
      {state.k === 'error' ? (
        <p className="mt-2 text-sm text-destructive" role="alert">
          {t('welcome.followError')}
        </p>
      ) : null}
      {dropped > 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">
          {t('welcome.droppedVenues', { count: dropped })}
        </p>
      ) : null}
    </div>
  )
}
