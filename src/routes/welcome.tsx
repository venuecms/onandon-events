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
import { TagChipButton } from '#/components/event-chrome'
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
  MAX_INTERESTS,
  markLocationPromptSeen,
  markOnboarded,
  picksSearch,
  readInterests,
  readRegion,
  saveInterests,
  saveRegion,
  tagKey,
} from '#/lib/onboarding/first-run'
import {
  clearLocationSelection,
  locationSelectionOfRegion,
  saveLocationSelection,
} from '#/lib/events/location-selection'
import {
  submitDiscoveryPrefs,
  submitFollowPack,
} from '#/lib/onboarding/functions'
import { discoveryQuery } from '#/lib/onboarding/queries'
import { cleanParam } from '#/lib/search'
import { useLocateMe } from '#/lib/use-locate-me'
import { cn } from '#/lib/utils'
import type { OnboardingPayload } from '#/lib/onboarding/functions'
import type { SavedRegion } from '#/lib/onboarding/first-run'
import type { FacetOption } from '#/lib/events/filter'
import type { ResolvedStarterPack } from '#/lib/onboarding/packs'

// The server fn already degrades store failures into this shape; the catch
// here covers the transport itself (the serverFn round trip), so a network
// blip during the loader degrades the options instead of unmounting the
// screen and the viewer's in-progress picks with it.
const TRANSPORT_FAILED: OnboardingPayload = {
  signedIn: false,
  packs: [],
  interestOptions: [],
  // Step 1 keeps its cities through this too: they are curated (VEN-1061),
  // so they are in the bundle that is rendering the fallback — and the step's
  // only other option, Near me, is the one that a blip like this breaks.
  cityOptions: defaultCityOptions(DEFAULT_CITIES.length),
  followedDids: [],
  prefs: null,
  degraded: true,
}

export const Route = createFileRoute('/welcome')({
  // Through the shared query entry rather than straight at the server fn
  // (VEN-1032): the discovery rail on For You is built from this same
  // payload, and the two are a hover apart — the feed's nudge links here —
  // so two independent paths to it meant one desktop visit to `/` plus one
  // hover ran the 1000-event scan and the appview label fan-out twice.
  //
  // fetchQuery, not ensureQueryData, for the reason `/`'s loader spells
  // out: ensureQueryData hands back whatever is in the entry without
  // consulting its staleTime, which would make the five-minute window
  // decorative. fetchQuery still answers from cache inside it, and still
  // joins a hover's fetch that is already in flight.
  //
  // The viewer comes off the parent match, which the header resolves on
  // every document anyway — but awaiting it does order this read behind the
  // session restore, where the two used to overlap. That is the price of an
  // entry that cannot outlive a logout into the next viewer's session, and
  // this route already awaits a far heavier read.
  //
  // Primed and *not returned*, the rule `/` and `/events/` both follow:
  // router-ssr-query dehydrates every query the loader resolved into the
  // streamed document, so returning it too would put the whole onboarding
  // payload in the response twice. The component reads the same entry.
  //
  // The rejection is swallowed here and re-derived in the component, rather
  // than returned as TRANSPORT_FAILED: this is still awaited, so a failure
  // must not reject the loader — the route has no errorComponent, and the
  // degraded shell is a better answer than the router's error box.
  loader: async ({ context }) => {
    const user = await context.userPromise
    await context.queryClient
      .fetchQuery(discoveryQuery(user?.did ?? null))
      .catch(() => {})
  },
  // The feed's nudge links here, so with the router's default
  // preloadStaleTime of 0 every hover over "Get started" would re-run the
  // loader — a full index read plus a label fan-out. Onboarding options
  // churn on ingestion timescales, not hover timescales. (The query's own
  // window is the real backstop now; this keeps the router from re-entering
  // the loader at all.)
  staleTime: 60_000,
  preloadStaleTime: 60_000,
  component: Welcome,
  // The await stays: this payload is public, small and slow-churning, and the
  // route reuses the preloaded match outright, so the hover over "Get
  // started" has normally already paid for it. The skeleton is for the taps
  // that skip the hover.
  pendingComponent: WelcomePending,
})

function WelcomePending() {
  return <PanelSkeleton label="onboarding" width="max-w-2xl" />
}

// The gate the payload arrives through. Split out so the body below keeps
// its hooks unconditional: the entry is warm by the time this renders (the
// loader awaited it), so `pending` is reachable only when that read failed
// and a retry is in flight, and `undefined` when it failed outright — which
// is what the degraded shell is for.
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
  // confirmed pack follow is written back into the right one.
  viewerDid: string | null
}) {
  const navigate = useNavigate()
  const router = useRouter()

  // The region the viewer picked: the feed's geo params (geoFilterPatch
  // mints them, so they are already URL-rounded), held locally until
  // "Show me events" applies them.
  const [region, setRegion] = useState<SavedRegion | null>(null)
  const [interests, setInterests] = useState<string[]>([])
  // Packs overlap, and followVenues is scan-then-create: two packs followed
  // concurrently could both miss the overlap mid-flight and write duplicate
  // records, so one pack follow runs at a time.
  const [followingPack, setFollowingPack] = useState<string | null>(null)
  // The explainer in front of the browser's permission prompt (VEN-1063),
  // the same one the header control shows. Local state rather than shared:
  // the dialog is presentational, and this step's grant lands in `region`
  // instead of the URL.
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
    // Counts as asked for the header control too: it is the same explainer,
    // and a viewer who read it here must not meet it again on the feed.
    markLocationPromptSeen()
    cancelLocate()
    setConsentOpen(true)
  }

  // Saved picks load after mount so SSR and the first client render agree
  // (same pattern as the feed's ActivityColumn preference). localStorage
  // wins over account prefs — it is this device's latest state, including
  // picks made seconds ago while signed out before the sign-in round trip —
  // and the account copy fills in whenever the device holds nothing.
  // Seeded exactly once per mount ([] deps): the degraded banner's "Try
  // again" re-runs the loader, and a mid-edit re-seed would wipe
  // in-progress picks. Once loaded, every change writes straight back:
  // selections must survive a viewer who leaves through a pack's venue
  // link or the sign-in redirect instead of the finish button.
  const [picksLoaded, setPicksLoaded] = useState(false)
  // The value the seed effect below installed, by identity: the write-back
  // effect must tell a viewer's region *change* apart from its own seed —
  // mirroring the seed into the location selection would let a mere visit to
  // /welcome overwrite (or, with no saved region, wipe) a location the
  // header control picked.
  const seededRegion = useRef<SavedRegion | null>(null)
  useEffect(() => {
    const localInterests = readInterests()
    setInterests(
      localInterests.length > 0
        ? localInterests
        : (payload.prefs?.interests ?? []),
    )
    const region = readRegion() ?? payload.prefs?.region ?? null
    seededRegion.current = region
    setRegion(region)
    setPicksLoaded(true)
  }, [])
  useEffect(() => {
    if (picksLoaded) saveInterests(interests)
  }, [interests, picksLoaded])
  useEffect(() => {
    if (!picksLoaded) return
    saveRegion(region)
    if (region === seededRegion.current) return
    // Advance the baseline past the value just mirrored: without this, a
    // null seed makes a later Clear compare equal to the seed and skip the
    // clear below — leaving a city the viewer explicitly removed in the
    // cookie to be restored on their next visit.
    seededRegion.current = region
    // An explicit region pick is also the persisted location selection
    // (VEN-1047): a viewer who tells onboarding where they are must find the
    // feed there on their next visit, the same as a header pick. Removing
    // the chip clears it back to "never chose" — not Anywhere, which would
    // pin a choice they didn't make.
    if (region === null) clearLocationSelection()
    else saveLocationSelection(locationSelectionOfRegion(region))
  }, [region, picksLoaded])

  // Every selected interest must be visible as a chip, or it could neither
  // be seen nor removed: a previously saved tag that fell out of the index's
  // current top tags would otherwise silently count against the cap. Chip
  // identity is tagKey — the same key saveInterests dedupes by — and index
  // values pass through cleanParam first, so a padded tag can't render as a
  // second chip and a literal "all" (the pickers' clear sentinel, inert as
  // a filter) is never offered.
  const { interestChips, selectedKeys } = useMemo(() => {
    const chipByKey = new Map<string, string>()
    for (const raw of [
      ...payload.interestOptions.map((o) => o.value),
      ...interests,
    ]) {
      const value = cleanParam(raw)
      if (value && !chipByKey.has(tagKey(value))) {
        chipByKey.set(tagKey(value), value)
      }
    }
    return {
      interestChips: [...chipByKey.values()],
      selectedKeys: new Set(interests.map(tagKey)),
    }
  }, [payload.interestOptions, interests])
  const atCap = interests.length >= MAX_INTERESTS

  // The restored region leads the city buttons when the curated list doesn't
  // name it, for the reason interestChips merges its selection in: a viewer
  // who picked Gothenburg last visit would otherwise find step 1 with nothing
  // selected — Near me is not selected either, since the region has a city —
  // and read it as unanswered. Identity is cityKey, so "Malmo" restored does
  // not render a second button beside curated "Malmö". Its coordinates come
  // from the saved region, so the button re-picks rather than sitting dead.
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
  // re-fetch of the whole onboarding payload per follow would cost another
  // store scan and, on a network blip, swap the screen for the degraded
  // shell mid-flow.
  const [justFollowed, setJustFollowed] = useState<string[]>([])
  const followed = useMemo(
    () => new Set([...payload.followedDids, ...justFollowed]),
    [payload.followedDids, justFollowed],
  )

  function toggleInterest(tag: string) {
    setInterests((prev) => {
      const key = tagKey(tag)
      const next = prev.filter((t) => tagKey(t) !== key)
      if (next.length !== prev.length) return next
      return prev.length >= MAX_INTERESTS ? prev : [...prev, tag]
    })
  }

  function pickCity(option: FacetOption) {
    if (option.lat === undefined || option.lng === undefined) return
    cancelLocate()
    setRegion(geoFilterPatch(option.lat, option.lng, option.value))
  }

  // Finishing lands the viewer where their picks apply. Signed in, the picks
  // are saved to the account (so they survive this device) and the
  // destination is For You, the landing page. Signed out, the chosen region
  // goes into the All Events URL (the same params the filter bar writes);
  // interests are already persisted by the write-through effect above and
  // render as quick filters there.
  function finish() {
    markOnboarded()
    if (payload.signedIn) {
      // Fire and forget: the save must not be able to trap the viewer here
      // (a hung KV would otherwise pin the button on a spinner), and the
      // picks already live in localStorage either way. Empty picks are
      // never written: a blank form can mean a failed prefs read or a
      // device that was never seeded, and overwriting the account on those
      // paths would wipe picks the viewer never saw. The cost is that
      // deselecting everything leaves the account copy stale — recoverable;
      // a silent wipe is not.
      if (region !== null || interests.length > 0) {
        void submitDiscoveryPrefs({ data: { region, interests } }).catch(
          () => {},
        )
      }
      void navigate({ to: '/' })
      return
    }
    // The feed filters by one tag at a time; starting on the first pick
    // makes "filters applied" visible immediately, and the interest chips
    // row offers the rest one tap away.
    void navigate({
      to: '/events',
      search: picksSearch(region, interests.at(0)),
    })
  }

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-10 pt-4">
      <section className="flex flex-col gap-1">
        <h1 className="font-display text-2xl font-bold tracking-tight">
          Welcome to {BRAND_NAME}
        </h1>
        <p className="text-sm text-muted-foreground">
          Events across the open social web. A few picks here and the feed
          starts where you are, with what you like.
        </p>
      </section>

      {/* A degraded payload empties the pickers but the steps stay usable:
          geolocation needs no store, and saved interests render from
          localStorage. */}
      {payload.degraded ? (
        <div className="flex items-center justify-between gap-4 rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          <p>Some setup options couldn’t be loaded right now.</p>
          <Button variant="outline" onClick={() => void router.invalidate()}>
            Try again
          </Button>
        </div>
      ) : null}

      {/* Signing in first is what lets the rest of the flow stick: picks are
          saved to the account instead of this browser, and starter packs
          become followable. returnTo brings the viewer straight back here —
          region and interests reload from localStorage on the way back. */}
      {!payload.signedIn ? (
        <section className="flex items-center gap-3 rounded-2xl border border-border/60 bg-card p-4">
          <AtSignIcon
            className="hidden size-5 shrink-0 text-muted-foreground sm:block"
            aria-hidden
          />
          <div className="min-w-0 flex-1">
            <p className="font-medium">
              Have a Bluesky or AT Protocol account?
            </p>
            <p className="text-sm text-muted-foreground">
              Sign in to save your picks to your account and follow venues —
              you&apos;ll come right back here.
            </p>
          </div>
          <Button className="shrink-0" asChild>
            <Link to="/login" search={{ returnTo: '/welcome' }}>
              Sign in
            </Link>
          </Button>
        </section>
      ) : null}

      <section className="flex flex-col gap-3">
        <StepHeading
          step={1}
          title="Where are you?"
          hint="Filters the feed to events around you."
        />
        <div className="flex flex-wrap items-center gap-2">
          {/* Through the explainer, not straight to the browser (VEN-1063).
              This step is excluded from the header control's arrival modal
              because it asks for a region itself — which only holds if the
              asking it does carries the same copy. */}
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
            Near me
          </Button>
          {cityButtons.map((option) => (
            <Button
              key={option.value}
              variant={
                region?.city && cityKey(region.city) === cityKey(option.value)
                  ? 'default'
                  : 'outline'
              }
              // A locality comes off a record verbatim, with no cap. The
              // button base is `shrink-0 whitespace-nowrap`, so a wrap alone
              // would not help — it has to be allowed to break and to shrink,
              // or a long name runs past <main>, which now clips (VEN-990).
              // `h-auto min-h-9` for the same reason: the variant's fixed
              // height does not grow with the extra lines, so the label
              // painted outside its own pill (measured: 37px of text in a
              // 36px box).
              className="whitespace-normal shrink wrap-anywhere h-auto min-h-9"
              onClick={() => pickCity(option)}
            >
              {option.value}
            </Button>
          ))}
        </div>
        {/* No inline error here any more: a denial is reported inside the
            explainer (VEN-1063), which is also the only place that can offer
            the retry. */}
        {/* The twin of the geo chip on the listing — same uncapped city. */}
        {region ? (
          <p className="text-sm wrap-anywhere text-muted-foreground">
            Starting around {region.city ?? 'your location'}.{' '}
            <button
              type="button"
              className="underline underline-offset-2 hover:text-foreground"
              onClick={() => {
                cancelLocate()
                setRegion(null)
              }}
            >
              Clear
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
          title="What are you into?"
          hint="Saved as quick filters on the feed."
        />
        {interestChips.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No tags in the index yet — skip this one.
          </p>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              {interestChips.map((tag) => {
                const active = selectedKeys.has(tagKey(tag))
                return (
                  <TagChipButton
                    key={tag}
                    tag={tag}
                    active={active}
                    disabled={!active && atCap}
                    onClick={() => toggleInterest(tag)}
                  />
                )
              })}
            </div>
            {atCap ? (
              <p className="text-sm text-muted-foreground">
                Up to {MAX_INTERESTS} interests — remove one to add another.
              </p>
            ) : null}
          </>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <StepHeading
          step={3}
          title="Starter packs"
          hint="Follow a curated bundle of organizers in one tap."
        />
        {!payload.signedIn && payload.packs.length > 0 ? (
          <p className="text-sm text-muted-foreground">
            <Link
              to="/login"
              search={{ returnTo: '/welcome' }}
              className="underline underline-offset-2 hover:text-foreground"
            >
              Sign in
            </Link>{' '}
            to follow venues — your follows live in your own AT Protocol repo.
          </p>
        ) : null}
        {payload.packs.length === 0 && !payload.degraded ? (
          <p className="text-sm text-muted-foreground">
            No curated packs yet — the index is still filling up.
          </p>
        ) : null}
        <div className="flex flex-col gap-3">
          {payload.packs.map((pack) => (
            <StarterPackCard
              key={pack.slug}
              pack={pack}
              viewerDid={viewerDid}
              signedIn={payload.signedIn}
              followed={followed}
              locked={followingPack !== null && followingPack !== pack.slug}
              onPendingChange={(pending) =>
                setFollowingPack(pending ? pack.slug : null)
              }
              onFollowed={(dids) => {
                setJustFollowed((prev) => [...prev, ...dids])
                // Following a pack is the strongest "I've onboarded" signal
                // there is — a viewer who leaves through a venue link
                // afterwards shouldn't keep seeing the first-run nudge.
                markOnboarded()
              }}
            />
          ))}
        </div>
      </section>

      <div className="flex items-center gap-3 pb-10">
        <Button onClick={finish}>Show me events</Button>
        <p className="text-sm text-muted-foreground">
          Everything here can be changed later from the feed.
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
  pack: ResolvedStarterPack
  // Which cached onboarding entry the confirmed follow has to land in; see
  // patchFollowedVenues.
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
  const queryClient = useQueryClient()
  // One linear mutation lifecycle; "done" is additionally derived from the
  // shared followed-set so an overlapping pack's follow can flip this card
  // to Following without it being clicked.
  const [state, setState] = useState<FollowState>({ k: 'idle' })
  const allFollowed = pack.venues.every((v) => followed.has(v.did))
  const done = state.k === 'done' || allFollowed
  const dropped = state.k === 'done' ? state.dropped : 0

  async function followAll() {
    setState({ k: 'pending' })
    onPendingChange(true)
    try {
      // The DIDs the card displays are the DIDs that get followed — the
      // server verifies each against the index rather than re-resolving the
      // pack, whose membership may have shifted since this card rendered.
      const res = await submitFollowPack({
        data: { dids: pack.venues.map((v) => v.did) },
      })
      setState({
        k: 'done',
        dropped: pack.venues.length - res.followedDids.length,
      })
      onFollowed(res.followedDids)
      // Into the shared onboarding entry too (VEN-1032): this screen reads
      // through it now, and the discovery rail on For You reads the same
      // one — so without this, both would go on offering a pack the viewer
      // has already followed until the five-minute window turns over.
      patchFollowedVenues(queryClient, viewerDid, res.followedDids, true)
      // Finishing onboarding lands straight on For You, so the entry a viewer
      // who had already opened that tab is holding — "Nothing here yet", from
      // before they followed anything — has to be marked for the read-through
      // that navigation performs (VEN-860).
      invalidateCuratedFeeds(queryClient)
      // The confirmed count, not the card's: the server drops DIDs it can't
      // verify against the index, so `pack.venues.length` would overstate
      // what the viewer actually ended up following. `slug` rather than
      // `title` — a stable id, and the titles are editorial copy. Last, after
      // the invalidation this handler owes the viewer.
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
          <h3 className="font-display font-bold">{pack.title}</h3>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {pack.description}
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
            ? `Follow all (${pack.venues.length})`
            : dropped > 0
              ? `Followed ${pack.venues.length - dropped} of ${pack.venues.length}`
              : 'Following'}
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
              {venue.eventCount} {venue.eventCount === 1 ? 'event' : 'events'}
            </span>
          </li>
        ))}
      </ul>
      {state.k === 'error' ? (
        <p className="mt-2 text-sm text-destructive" role="alert">
          Couldn’t follow this pack — try again.
        </p>
      ) : null}
      {dropped > 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">
          {dropped} of these {dropped === 1 ? 'venue is' : 'venues are'} no
          longer in the index and {dropped === 1 ? 'was' : 'were'} skipped.
        </p>
      ) : null}
    </div>
  )
}
