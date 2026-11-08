import { createServerFn } from '@tanstack/react-start'
import { cache } from '#/lib/cache'
import { getAuthKv } from '#/lib/auth/oauth'
import { getAppSessionUser, getSession } from '#/lib/auth/session'
import { followVenues, listFollowedDids } from '#/lib/curation/curation'
import {
  DEFAULT_CITIES,
  cityOptionsForQuery,
  defaultCityOptions,
} from '#/lib/events/cities'
import { collectFacetOptions } from '#/lib/events/filter'
import { ensureFresh } from '#/lib/events/jetstream'
import {
  didsWithExtras,
  facetCandidateEvents,
  loadFollowCandidateRows,
} from '#/lib/events/store'
import { isDid } from '#/lib/url'
import { isObject } from '#/lib/utils'
import { claimedVenueNames, knownVenueDids } from '#/lib/venues/presence'
import { fetchActorProfiles } from '#/lib/venues/appview'
import { loadVenueLabels } from '#/lib/venues/label'
import { parseRegion } from './first-run'
import {
  MAX_PACK_VENUES,
  publisherDids,
  resolvePacks,
  sidecarVenueEvents,
} from './packs'
import {
  readDiscoveryPrefs,
  toDiscoveryPrefs,
  writeDiscoveryPrefs,
} from './prefs'
import { FOLLOW_CANDIDATE_CAP, rankFollowCandidates } from './suggestions'
import type { FacetOption } from '#/lib/events/filter'
import type { LeanEvent } from '#/lib/events/types'
import type { ResolvedStarterPack, StarterPackVenue } from './packs'
import type { SavedRegion } from './first-run'
import type { DiscoveryPrefs } from './prefs'
import type { FollowSuggestionsPayload } from './suggestions'

// Interest options no longer render on /welcome (VEN-1068 removed that
// step); their consumer is the discovery rail's signed-out topic cloud on
// the landing page. Enough options to feel like a choice, few enough to
// stay a couple of rows of chips.
const INTEREST_OPTION_LIMIT = 12
// Both halves of step 1's list: the curated cities, and this many of the
// index's own localities under them. Derived rather than fixed so growing
// DEFAULT_CITIES can never squeeze the index's half out of a step that has
// no search box to find a city with instead.
const EXTRA_CITY_OPTIONS = 4
const CITY_OPTION_LIMIT = DEFAULT_CITIES.length + EXTRA_CITY_OPTIONS
// The browse slice packs and pickers are computed from — the same bound the
// facet endpoint uses (FACET_SCAN_CAP). The order index is feed-ordered, so
// this is the current window of the network, which is also what the packs
// promise ("busiest right now"): an unbounded scan would both haul the full
// index on the /welcome critical path and let a long-dead prolific
// publisher outrank every live venue.
const ONBOARDING_SCAN_CAP = 1000

// The half of the payload that depends on the event store, grouped so the
// degraded path can replace it wholesale instead of restating fields.
type OnboardingStoreFields = {
  // Curated packs resolved against the live index; packs that resolved to
  // no venues are dropped rather than shown empty.
  packs: ResolvedStarterPack[]
  // Top tags across the index (for the discovery rail's topic cloud — the
  // welcome screen no longer has an interests step), and the region step's
  // cities: curated ahead of the index's own (see DEFAULT_CITIES). Cities
  // keep their entry in the store half because that second part still comes
  // off the scan — the curated part alone would not need a round trip.
  interestOptions: FacetOption[]
  cityOptions: FacetOption[]
  degraded: boolean
}

export type OnboardingPayload = OnboardingStoreFields & {
  signedIn: boolean
  // DIDs the signed-in viewer already follows, so pack cards can show
  // "Following" instead of re-offering a no-op. A flaky viewer PDS degrades
  // this to [] without flagging the payload, the same trade fetchActivity
  // makes for the names on a card: it is decoration on a public page.
  followedDids: string[]
  // Discovery prefs saved to the account, so a signed-in viewer on a new
  // device starts from their saved picks instead of a blank screen. null
  // when signed out, never saved, or the read failed — the client never
  // writes empties over the account (finish() only saves actual picks), so
  // collapsing "unreadable" into "none" is safe.
  prefs: DiscoveryPrefs | null
}

export type FollowPackInput = { dids: string[] }

export function toFollowPackInput(data: unknown): FollowPackInput {
  if (!isObject(data)) throw new Error('invalid pack input')
  // The client sends the DIDs its pack card displayed, so the viewer follows
  // exactly what they saw — a re-resolution here could follow publishers the
  // index ranked up after the card rendered. The handler still verifies each
  // DID against the index before any write.
  if (!Array.isArray(data.dids)) throw new Error('dids are required')
  const dids = [
    ...new Set(
      data.dids.filter((d): d is string => typeof d === 'string' && isDid(d)),
    ),
  ]
  if (dids.length === 0) throw new Error('dids are required')
  if (dids.length > MAX_PACK_VENUES) throw new Error('too many venues')
  return { dids }
}

async function storeFields(): Promise<OnboardingStoreFields> {
  let events: LeanEvent[]
  try {
    await ensureFresh()
    events = await facetCandidateEvents('', ONBOARDING_SCAN_CAP)
  } catch (error) {
    // A flaky store degrades the page to its static shell instead of
    // crashing the route. Step 1 survives it whole, though: its cities are
    // curated, so they never needed the read that just failed.
    console.error('onboarding store read failed', error)
    return {
      packs: [],
      interestOptions: [],
      cityOptions: defaultCityOptions(DEFAULT_CITIES.length),
      degraded: true,
    }
  }
  // The facet pickers need only the events already in hand; the packs
  // additionally touch the sidecar gate, presence and the appview. Caught
  // separately so a fault in any of those three empties the packs rather
  // than taking the city picker and the rail's topic cloud down with them —
  // and an empty-handed gate empties them honestly, since a pack of accounts
  // we cannot confirm hold a sidecar is the thing this leg exists to stop
  // offering.
  let packs: ResolvedStarterPack[] = []
  let degraded = false
  try {
    packs = await resolvePacksWithLabels(events)
  } catch (error) {
    console.error('onboarding pack resolution failed', error)
    degraded = true
  }
  return {
    packs,
    interestOptions: collectFacetOptions(
      events,
      'tag',
      '',
      INTEREST_OPTION_LIMIT,
    ),
    // Led by the curated list, like the header's picker (VEN-1061): on the
    // store's localities alone, step 1's buttons were at the mercy of
    // whoever publishes most — all-US in practice — and empty altogether on
    // a cold index, which is the one index a first run is most likely to
    // meet. The index's own cities stay offered underneath, because this
    // step has no search box: for a viewer outside the curated list they are
    // the only answer besides a geolocation grant.
    cityOptions: cityOptionsForQuery(
      collectFacetOptions(events, 'city', '', CITY_OPTION_LIMIT),
      '',
      CITY_OPTION_LIMIT,
    ),
    degraded,
  }
}

async function resolvePacksWithLabels(
  events: LeanEvent[],
): Promise<ResolvedStarterPack[]> {
  // Only accounts holding a venue sidecar are offerable, which is the gate
  // the signed-in Follow Suggestions apply (VEN-1046). Asked about this
  // slice's own publishers — a few hundred DIDs at ONBOARDING_SCAN_CAP — in
  // one query, and asked here rather than in storeFields because the facet
  // pickers above it are about the whole index's tags and cities, which no
  // sidecar gate belongs in front of.
  //
  // Eligibility now matches the rail's; the ranking still does not, and
  // cannot. A pack is "busiest right now", resolved inside this window of
  // the index, while the rail reads event_extras whole-table and orders by
  // distance — so a sidecar venue with nothing in the next
  // ONBOARDING_SCAN_CAP events can be offered there and absent here, and
  // on an index whose near-term calendar is all scraped repos these packs
  // can come back empty while the rail is full. Widening that would take a
  // second, sidecar-filtered scan on the /welcome critical path, which is
  // the cost this one read was shaped to avoid.
  const sidecar = await didsWithExtras(publisherDids(events))
  const resolved = resolvePacks(sidecarVenueEvents(events, sidecar))
  const dids = resolved.flatMap((p) => p.refs.map((r) => r.did))
  // Packs overlap (the most-active publishers also dominate the themed
  // packs); loadVenueLabels dedupes the DIDs, serves memo hits, and batches
  // the store and appview reads for the rest. claimedVenueNames dedupes in
  // the database and answers in one query, so the tick rides alongside the
  // label fan-out rather than behind it.
  //
  // `has`, not the name it carries: the rail titles a row from
  // loadVenueLabels — which resolves a claimed name first anyway, and falls
  // through to the appview handle where there is none — so the claim is all
  // this leg has to add. The card's version of the tick needs the name
  // because its line can fall back to a *room*, which a rail row never does.
  const [labels, claimed] = await Promise.all([
    loadVenueLabels(dids),
    claimedVenueNames(dids),
  ])
  return resolved.map(({ def, refs }) => ({
    slug: def.slug,
    title: def.title,
    description: def.description,
    venues: refs.map((ref): StarterPackVenue => ({
      ...ref,
      label: labels.get(ref.did) ?? null,
      claimed: claimed.has(ref.did),
    })),
  }))
}

// The device's region comes from localStorage, so it is viewer input: parseRegion
// bounds and rounds it, which is also what keeps the cache keys few.
function toFollowSuggestionsInput(input: unknown): {
  region: SavedRegion | null
} {
  return { region: isObject(input) ? parseRegion(input.region) : null }
}

// How the rail's Follow Suggestions are chosen lives in ./suggestions. The ranked
// list is public, so it is shared across viewers; who it is filtered for stays
// out of the cache. The account must hold a venue sidecar for a row to appear,
// and a followed account never takes one of the rows.
export const fetchFollowSuggestions = createServerFn({ method: 'GET' })
  .validator(toFollowSuggestionsInput)
  .handler(async ({ data }): Promise<FollowSuggestionsPayload> => {
    const sessionPromise = getSession().catch(() => null)
    const followedPromise = sessionPromise.then((session) =>
      session ? listFollowedDids(session).catch(() => []) : [],
    )
    const prefsPromise = (async () => {
      const user = await getAppSessionUser()
      return user ? readDiscoveryPrefs(getAuthKv(), user.did) : null
    })().catch(() => null)
    try {
      const [session, followedDids, prefs] = await Promise.all([
        sessionPromise,
        followedPromise,
        prefsPromise,
      ])
      // The device first: it is the region picked most recently here, and the
      // account's copy is what covers a device that has none.
      const region = data.region ?? prefs?.region ?? null
      const near = region ? { lat: region.lat, lng: region.lng } : null
      const candidates = await cache({
        type: 'followCandidates',
        params: [near],
        keep: (found) => found.length > 0,
        fetch: () => loadFollowCandidateRows(near, FOLLOW_CANDIDATE_CAP),
      })
      const ranked = rankFollowCandidates(
        candidates,
        followedDids,
        session?.did ?? '',
      )
      const dids = ranked.map((candidate) => candidate.did)
      // One appview round trip for the avatars and the labels both.
      const profiles = await fetchActorProfiles(dids)
      const labels = await loadVenueLabels(dids, {
        fetchProfiles: () => Promise.resolve(profiles),
      })
      return {
        signedIn: session !== null,
        suggestions: ranked.map(({ did, city }) => ({
          did,
          label: labels.get(did) ?? null,
          avatar: profiles.get(did)?.avatar ?? null,
          city,
        })),
        degraded: false,
      }
    } catch (error) {
      console.error('follow suggestions failed', error)
      const session = await sessionPromise
      return { signedIn: session !== null, suggestions: [], degraded: true }
    }
  })

export const fetchOnboarding = createServerFn({ method: 'GET' }).handler(
  async (): Promise<OnboardingPayload> => {
    // Same shape as fetchForYou: the public store reads must not wait on —
    // or fail with — session restore, and the viewer's follow list (session
    // only) resolves alongside them rather than behind them.
    const sessionPromise = getSession().catch(() => null)
    const followedPromise = sessionPromise.then((session) =>
      session ? listFollowedDids(session).catch(() => []) : [],
    )
    // Prefs only need the viewer DID, which the app session already holds —
    // reading it through getAppSessionUser keeps the prefs GET off the full
    // session restore's critical path (lock, possible PDS token refresh)
    // and in parallel with it.
    const prefsPromise = (async () => {
      const user = await getAppSessionUser()
      return user ? readDiscoveryPrefs(getAuthKv(), user.did) : null
    })().catch(() => null)
    const [fields, session, followedDids, prefs] = await Promise.all([
      // Public, so shared across viewers; the viewer's own fields stay outside.
      cache({
        type: 'onboarding',
        fetch: storeFields,
        // Anything at all, where this demanded packs specifically
        // (VEN-1046). No pack is an answer now rather than evidence of a
        // bad read: the sidecar gate can empty them on an index whose
        // publishers hold no sidecar, and the selector-less "most active"
        // pack no longer keeps the list populated by construction. Left on
        // packs alone, that legitimate answer would never be cached and
        // every /welcome visit and rail mount would re-run ensureFresh plus
        // the 1000-event scan behind it.
        //
        // Still not a payload with nothing in it, which is what a cold or
        // backfilling index answers — no error, so `degraded` is false, and
        // caching it would blank the interest step and the packs for the
        // whole window as well.
        //
        // Only the two store-derived fields count towards "has something in
        // it". The cities are curated now (VEN-1061), so they are never
        // empty, and including them would make this predicate `!degraded` —
        // pinning exactly the cold-index payload it exists to let through.
        keep: ({ degraded, packs, interestOptions }) =>
          !degraded && (packs.length > 0 || interestOptions.length > 0),
      }),
      sessionPromise,
      followedPromise,
      prefsPromise,
    ])
    return { signedIn: session !== null, followedDids, prefs, ...fields }
  },
)

// "Save my filters": the region and interests the viewer picked, written to
// the account so finishing onboarding signed-in means the picks are not
// device-local. Gated on the app session only — enough trust for app-side
// preferences, which never touch the viewer's repo; repo writes
// (submitFollowPack) keep paying for the full getSession.
export const submitDiscoveryPrefs = createServerFn({ method: 'POST' })
  .validator(toDiscoveryPrefs)
  .handler(async ({ data }): Promise<void> => {
    const user = await getAppSessionUser()
    if (!user) throw new Error('Sign in to save your picks')
    const kv = getAuthKv()
    // Since the welcome screen lost its interests picker (VEN-1068), no UI
    // can produce — or deliberately clear — interests, so an empty submit
    // can only mean "this device held none": a fresh browser, or a prefs
    // read that degraded to null before the seed. Writing it through would
    // wipe picks made while the picker existed, permanently, since nothing
    // can re-enter them; the stored copy wins instead.
    await writeDiscoveryPrefs(
      kv,
      user.did,
      await preserveStoredInterests(data, () =>
        readDiscoveryPrefs(kv, user.did),
      ),
    )
  })

// Exported for its test: the merge rule above, decoupled from the KV.
export async function preserveStoredInterests(
  incoming: DiscoveryPrefs,
  readStored: () => Promise<DiscoveryPrefs | null>,
): Promise<DiscoveryPrefs> {
  if (incoming.interests.length > 0) return incoming
  const stored = await readStored()
  if (!stored || stored.interests.length === 0) return incoming
  return { ...incoming, interests: stored.interests }
}

export const submitFollowPack = createServerFn({ method: 'POST' })
  .validator(toFollowPackInput)
  .handler(async ({ data }): Promise<{ followedDids: string[] }> => {
    const session = await getSession()
    if (!session) throw new Error('Sign in to follow venues')
    // Server fns are public endpoints: each DID must be one the index knows
    // (knownVenueDids is the batch form of the isKnownVenue gate submitFollow
    // applies) before it can be written into the viewer's repo. A venue
    // whose events aged out between render and click just drops out; only an
    // entirely unknown set — a stale page or a forged request — is an error.
    // The DIDs actually followed go back so the client can update its
    // followed-set (and report skips) without re-fetching the whole payload.
    const knownSet = await knownVenueDids(data.dids)
    const known = data.dids.filter((did) => knownSet.has(did))
    if (known.length === 0) throw new Error('Venue not found')
    await followVenues(session, known)
    return { followedDids: known }
  })
