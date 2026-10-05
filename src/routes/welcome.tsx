import {
  Link,
  createFileRoute,
  useNavigate,
  useRouter,
} from '@tanstack/react-router'
import { useEffect, useMemo, useState } from 'react'
import {
  CheckIcon,
  LoaderCircleIcon,
  LocateFixedIcon,
  UserPlusIcon,
} from 'lucide-react'
import { Button } from '#/components/ui/button'
import { TagChipButton } from '#/components/event-chrome'
import { venueAccentClass } from '#/lib/display'
import { geoFilterPatch } from '#/lib/events/filter'
import {
  MAX_INTERESTS,
  markOnboarded,
  readInterests,
  saveInterests,
  tagKey,
} from '#/lib/onboarding/first-run'
import { fetchOnboarding, submitFollowPack } from '#/lib/onboarding/functions'
import { cleanParam } from '#/lib/search'
import { useLocateMe } from '#/lib/use-locate-me'
import { cn } from '#/lib/utils'
import type { OnboardingPayload } from '#/lib/onboarding/functions'
import type { FacetOption } from '#/lib/events/filter'
import type { EventFilters } from '#/lib/events/types'
import type { ResolvedStarterPack } from '#/lib/onboarding/packs'

// The server fn already degrades store failures into this shape; the catch
// here covers the transport itself (the serverFn round trip), so a network
// blip during the loader degrades the options instead of unmounting the
// screen and the viewer's in-progress picks with it.
const TRANSPORT_FAILED: OnboardingPayload = {
  signedIn: false,
  packs: [],
  interestOptions: [],
  cityOptions: [],
  followedDids: [],
  degraded: true,
}

export const Route = createFileRoute('/welcome')({
  loader: () => fetchOnboarding().catch(() => TRANSPORT_FAILED),
  // The feed's nudge links here, so with the router's default
  // preloadStaleTime of 0 every hover over "Get started" would re-run the
  // loader — a full index read plus a label fan-out. Onboarding options
  // churn on ingestion timescales, not hover timescales.
  staleTime: 60_000,
  preloadStaleTime: 60_000,
  component: Welcome,
})

// The region the viewer picked: the feed's geo params, held locally until
// "Show me events" writes them into the URL.
type Region = ReturnType<typeof geoFilterPatch>

function Welcome() {
  const payload = Route.useLoaderData()
  const navigate = useNavigate()
  const router = useRouter()

  const [region, setRegion] = useState<Region | null>(null)
  const [interests, setInterests] = useState<string[]>([])
  // Packs overlap, and followVenues is scan-then-create: two packs followed
  // concurrently could both miss the overlap mid-flight and write duplicate
  // records, so one pack follow runs at a time.
  const [followingPack, setFollowingPack] = useState<string | null>(null)
  const { locateMe, locating, geoError, cancelLocate } = useLocateMe(
    (coords) => setRegion(geoFilterPatch(coords.latitude, coords.longitude)),
  )

  // Saved interests load after mount so SSR and the first client render
  // agree (same pattern as the feed's ActivityColumn preference). Once
  // loaded, every change writes straight back — selections must survive a
  // viewer who leaves through a pack's venue link instead of the finish
  // button.
  const [interestsLoaded, setInterestsLoaded] = useState(false)
  useEffect(() => {
    setInterests(readInterests())
    setInterestsLoaded(true)
  }, [])
  useEffect(() => {
    if (interestsLoaded) saveInterests(interests)
  }, [interests, interestsLoaded])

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

  // Finishing seeds the main feed: the chosen region goes into the URL (the
  // same params the filter bar writes); interests are already persisted by
  // the write-through effect above.
  function finish() {
    markOnboarded()
    const search: EventFilters = region ? { ...region } : {}
    void navigate({ to: '/', search })
  }

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-10 pt-4">
      <section className="flex flex-col gap-1">
        <h1 className="font-display text-2xl font-bold tracking-tight">
          Welcome to atoll.events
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
          <Button
            variant="outline"
            className="rounded-full"
            onClick={() => void router.invalidate()}
          >
            Try again
          </Button>
        </div>
      ) : null}

      <section className="flex flex-col gap-3">
        <StepHeading
          step={1}
          title="Where are you?"
          hint="Filters the feed to events around you."
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={region && !region.city ? 'default' : 'outline'}
            className="rounded-full"
            onClick={locateMe}
            disabled={locating}
          >
            {locating ? (
              <LoaderCircleIcon className="size-4 animate-spin" aria-hidden />
            ) : (
              <LocateFixedIcon className="size-4" aria-hidden />
            )}
            Near me
          </Button>
          {payload.cityOptions.map((option) => (
            <Button
              key={option.value}
              variant={region?.city === option.value ? 'default' : 'outline'}
              className="rounded-full"
              onClick={() => pickCity(option)}
            >
              {option.value}
            </Button>
          ))}
        </div>
        {geoError ? (
          <p className="text-sm text-destructive" role="alert">
            {geoError}
          </p>
        ) : null}
        {region ? (
          <p className="text-sm text-muted-foreground">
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
              className="underline underline-offset-2 hover:text-foreground"
            >
              Sign in
            </Link>{' '}
            to follow venues — your follows live in your own AT Protocol
            repo.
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
        <Button className="rounded-full" onClick={finish}>
          Show me events
        </Button>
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
  signedIn,
  followed,
  locked,
  onPendingChange,
  onFollowed,
}: {
  pack: ResolvedStarterPack
  signedIn: boolean
  followed: Set<string>
  // Another pack's follow is in flight; see the comment at followingPack.
  locked: boolean
  onPendingChange: (pending: boolean) => void
  // Reports the DIDs the server confirmed, so overlapping packs flip to
  // Following without re-fetching the payload.
  onFollowed: (dids: string[]) => void
}) {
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
          className="shrink-0 rounded-full"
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
