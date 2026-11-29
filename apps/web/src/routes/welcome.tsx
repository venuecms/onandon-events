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

// The API already degrades store failures into this shape; the catch covers
// the transport, so a network blip degrades the options instead of unmounting
// the screen and the viewer's in-progress picks.
const TRANSPORT_FAILED: OnboardingPayload = {
  signedIn: false,
  packs: [],
  interestOptions: [],
  // Step 1 keeps its cities through this: they are curated, so they are in the
  // bundle rendering the fallback.
  cityOptions: defaultCityOptions(DEFAULT_CITIES.length),
  followedDids: [],
  prefs: null,
  degraded: true,
}

export const Route = createFileRoute('/welcome')({
  // Through the shared query entry rather than a direct read: the discovery
  // rail is built from this same payload and the two are a hover apart, so two
  // paths to it ran the 1000-event scan twice. The rejection is
  // swallowed here and re-derived in the component, since this is awaited and
  // must not reject a route with no errorComponent.
  loader: async ({ context }) => {
    const user = await context.userPromise
    await context.queryClient
      .fetchQuery(discoveryQuery(user?.did ?? null))
      .catch(() => {})
  },
  // The feed's nudge links here, so with the router's default preloadStaleTime
  // of 0 every hover over "Get started" would re-run the loader.
  staleTime: 60_000,
  preloadStaleTime: 60_000,
  component: Welcome,
  // The await stays: this payload is public, small and slow-churning, and the
  // route reuses the preloaded match. The skeleton is for the taps that skip
  // the hover.
  pendingComponent: WelcomePending,
})

/**
 * A pack's title or description, which travel as catalog keys.
 *
 * The keys are the curated ones in @onandon/events-core/onboarding/packs and
 * coverage.test.ts proves this app's catalog carries every one — but they
 * arrive as data, over HTTP and through two caches, so a payload written by
 * the deployment before a rename can name a key this build no longer has. Such
 * a key renders as itself, which is a bug report on the page rather than a
 * blank card.
 */
function packText(t: Translator, key: string): string {
  return isPlainMessageKey(key) ? t(key) : key
}

function WelcomePending() {
  return <PanelSkeleton label="skeleton.onboarding" width="max-w-2xl" />
}

// Split out so the body below keeps its hooks unconditional: the entry is warm
// by the time this renders, so `pending` is reachable only when that read
// failed.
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
  // Keys the cached onboarding entry this page was loaded through, so a
  // confirmed pack follow is written back into the right one — and says
  // whether anyone is signed in, which is what `signedIn` below reads.
  viewerDid: string | null
}) {
  const t = useTranslate()
  const navigate = useNavigate()
  const router = useRouter()

  // The session this document was rendered for, rather than the payload's own
  // answer. Its viewer half degrades to not-signed-in when that one read fails
  // — the catalog beside it is a separate request — and this screen's whole
  // purpose turns on the answer: read as signed out, a signed-in viewer gets
  // the sign-in prompt, unfollowable packs, and their picks written to this
  // browser instead of their account, silently. A write attempted on a session
  // that has since expired fails and says so, which is the better of the two
  // wrong answers.
  const signedIn = viewerDid !== null

  // Held locally until "Show me events" applies them.
  const [region, setRegion] = useState<SavedRegion | null>(null)
  // Packs overlap, and followVenues is scan-then-create: two followed
  // concurrently could both miss the overlap mid-flight and write duplicate
  // records.
  const [followingPack, setFollowingPack] = useState<string | null>(null)
  // The explainer in front of the browser's permission prompt, the same one the
  // header control shows. Local state: this step's grant lands in `region`.
  const [consentOpen, setConsentOpen] = useState(false)
  const { locateMe, locating, geoError, cancelLocate } = useLocateMe(
    (coords) => {
      setRegion(geoFilterPatch(coords.latitude, coords.longitude))
      setConsentOpen(false)
    },
  )

  // Every press, as in the header: a viewer who denied the permission cannot
  // make the browser ask again, and the dialog is where the retry lives.
  function askForLocation() {
    // Counts as asked for the header control too: it is the same explainer.
    markLocationPromptSeen()
    cancelLocate()
    setConsentOpen(true)
  }

  // Saved picks load after mount so SSR and the first client render agree.
  // localStorage wins over account prefs — it is this device's latest state —
  // and the account copy fills in whenever the device holds nothing. Seeded
  // exactly once per mount ([] deps): the degraded banner's "Try again" re-runs
  // the loader, and a mid-edit re-seed would wipe in-progress picks.
  const [picksLoaded, setPicksLoaded] = useState(false)
  // The value the seed effect installed, by identity: the write-back effect
  // must tell a viewer's region *change* apart from its own seed, or a mere
  // visit to /welcome would overwrite a location the header control picked.
  const seededRegion = useRef<SavedRegion | null>(null)
  useEffect(() => {
    // Interests lost their picker here, but picks made before that still drive
    // the feed's quick filters, so the account copy is mirrored onto a fresh
    // device once. Beyond this line the screen neither shows nor changes them.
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
    // Advance the baseline past the value just mirrored: without this a null
    // seed makes a later Clear compare equal to the seed and skip the clear
    // below.
    seededRegion.current = region
    // An explicit region pick is also the persisted location selection: a
    // viewer who tells onboarding where they are must find the feed there next
    // visit. Removing the chip clears it back to "never chose", not Anywhere.
    if (region === null) clearLocationSelection()
    else saveLocationSelection(locationSelectionOfRegion(region))
  }, [region, picksLoaded])

  // The restored region leads the city buttons when the curated list doesn't
  // name it: a selection the viewer cannot see can neither be recognized nor
  // removed. Identity is cityKey, so "Malmo" does not render beside curated
  // "Malmö".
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

  // Follows confirmed this visit merge into the loader's list locally — a
  // re-fetch per follow would cost another store scan and, on a blip, swap the
  // screen for the degraded shell mid-flow.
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

  // Signed in, the picks are saved to the account and the destination is For
  // You; signed out it is All Events, with the region in the location store
  // rather than in the URL it lands on.
  function finish() {
    markOnboarded()
    // The region this screen promised, committed to the store it is read from.
    // The save effect above writes it only when it *differs from the seed*, so
    // this is the commit and does not ask what changed.
    if (region !== null) {
      saveLocationSelection(locationSelectionOfRegion(region))
    }
    // The device's saved interests — this screen can no longer produce them,
    // only carry them.
    const interests = readInterests()
    if (signedIn) {
      // Fire and forget: the save must not be able to trap the viewer here. An
      // empty device submits interests as null — "no opinion", which the server
      // answers by keeping the account copy — never as [], which is an explicit
      // clear.
      if (region !== null || interests.length > 0) {
        void submitDiscoveryPrefs({
          region,
          interests: interests.length > 0 ? interests : null,
        }).catch(() => {})
      }
      void navigate({ to: '/' })
      return
    }
    // The feed filters by one tag at a time; a previously saved first tag makes
    // "filters applied" visible immediately.
    void navigate({
      to: '/events',
      search: picksSearch(interests.at(0)),
    })
  }

  // Hoisted out of the JSX: the city is an uncapped record value, and
  // layout-overflow.test.ts registers this site by the source text of the
  // expression that renders it, so it needs one stable name.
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

      {/* A degraded payload empties the packs but the steps stay usable:
          geolocation needs no store, and the city buttons are curated into the
          bundle. */}
      {payload.degraded ? (
        <div className="flex items-center justify-between gap-4 rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          <p>{t('welcome.degraded')}</p>
          <Button variant="outline" onClick={() => void router.invalidate()}>
            {t('common.tryAgain')}
          </Button>
        </div>
      ) : null}

      {/* Signing in first is what lets the rest of the flow stick: picks are
          saved to the account instead of this browser, and starter packs become
          followable. */}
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
          {/* Through the explainer, not straight to the browser. This step is
              excluded from the header control's arrival modal because it asks
              for a region itself. */}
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
              // A locality comes off a record verbatim, with no cap. The button
              // base is `shrink-0 whitespace-nowrap`, so it has to be allowed
              // to break *and* to shrink, or a long name runs past <main>,
              // which clips. `h-auto min-h-9` for the same reason: the
              // variant's fixed height does not grow with the extra lines.
              className="whitespace-normal shrink wrap-anywhere h-auto min-h-9"
              onClick={() => pickCity(option)}
            >
              {option.value}
            </Button>
          ))}
        </div>
        {/* No inline error here any more: a denial is reported inside the
            explainer, which is also the only place that can offer the retry. */}
        {/* The twin of the geo chip on the listing — same uncapped city. */}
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
                // Following a pack is the strongest "I've onboarded" signal there is.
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
  // `dropped`: displayed venues the server skipped as no longer known — the
  // card reports them instead of claiming the whole pack was followed.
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
  // Which cached onboarding entry the confirmed follow has to land in.
  viewerDid: string | null
  signedIn: boolean
  followed: Set<string>
  // Another pack's follow is in flight; see the comment at followingPack.
  locked: boolean
  onPendingChange: (pending: boolean) => void
  // Reports the DIDs the server confirmed, so overlapping packs flip to
  // Following without re-fetching the payload.
  onFollowed: (dids: string[]) => void
}) {
  const t = useTranslate()
  const queryClient = useQueryClient()
  // "done" is additionally derived from the shared followed-set, so an
  // overlapping pack's follow can flip this card to Following without it being
  // clicked.
  const [state, setState] = useState<FollowState>({ k: 'idle' })
  const allFollowed = pack.venues.every((v) => followed.has(v.did))
  const done = state.k === 'done' || allFollowed
  const dropped = state.k === 'done' ? state.dropped : 0

  async function followAll() {
    setState({ k: 'pending' })
    onPendingChange(true)
    try {
      // The DIDs the card displays are the DIDs that get followed — the server
      // verifies each against the index rather than re-resolving the pack,
      // whose membership may have shifted since this card rendered.
      const res = await submitFollowPack({
        dids: pack.venues.map((v) => v.did),
      })
      setState({
        k: 'done',
        dropped: pack.venues.length - res.followedDids.length,
      })
      onFollowed(res.followedDids)
      // Into the shared onboarding entry too: this screen and the discovery
      // rail read the same one, so without this both would go on offering a
      // followed pack.
      patchFollowedVenues(queryClient, viewerDid, res.followedDids, true)
      // Finishing onboarding lands straight on For You, so the entry a viewer
      // who had already opened that tab is holding has to be marked for the
      // read-through.
      invalidateCuratedFeeds(queryClient)
      // The confirmed count, not the card's: the server drops DIDs it can't
      // verify, so `pack.venues.length` would overstate it. `slug` rather than
      // `title` — a stable id, where the titles are editorial copy.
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
