import { createServerFn } from '@tanstack/react-start'
import {
  followPackInputInputSchema,
  followSuggestionsInputInputSchema,
} from '@atoll/contracts'
import { cache } from '@atoll/core/cache'
import { getAuthKv } from '@atoll/core/auth/oauth'
import { getAppSessionUser, getSession } from '#/lib/auth/session'
import { followVenues, listFollowedDids } from '@atoll/core/curation/curation'
import { loadFollowCandidateRows } from '@atoll/core/events/store'
import { loadOnboardingCatalog } from '@atoll/core/onboarding/catalog'
import { knownVenueDids } from '@atoll/core/venues/presence'
import { fetchActorProfiles } from '@atoll/core/venues/appview'
import { loadVenueLabels } from '@atoll/core/venues/label'
import {
  readViewerDiscoveryPrefs,
  resolvePrefsWrite,
  toDiscoveryPrefsPatch,
  writeDiscoveryPrefs,
} from './prefs'
import { FOLLOW_CANDIDATE_CAP, rankFollowCandidates } from './suggestions'
import type { OnboardingCatalogData } from '@atoll/core/onboarding/catalog'
import type { DiscoveryPrefs } from './prefs'
import type { FollowSuggestionsPayload } from './suggestions'

export type OnboardingPayload = OnboardingCatalogData & {
  signedIn: boolean
  // So pack cards can show "Following" instead of re-offering a no-op. A flaky
  // viewer PDS degrades this to [] without flagging the payload: it is
  // decoration on a public page.
  followedDids: string[]
  // null when signed out, never saved, or the read failed — the client never
  // writes empties over the account, so collapsing "unreadable" into "none" is
  // safe.
  prefs: DiscoveryPrefs | null
}

export type { FollowPackInput } from '@atoll/contracts'

// How the rail's suggestions are chosen lives in ./suggestions. The ranked list
// is public, so it is shared across viewers; who it is filtered for stays out
// of the cache.
export const fetchFollowSuggestions = createServerFn({ method: 'GET' })
  .validator((data: unknown) => followSuggestionsInputInputSchema.parse(data))
  .handler(async ({ data }): Promise<FollowSuggestionsPayload> => {
    const sessionPromise = getSession().catch(() => null)
    const followedPromise = sessionPromise.then((session) =>
      session ? listFollowedDids(session).catch(() => []) : [],
    )
    const prefsPromise = readViewerDiscoveryPrefs()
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
    // Same shape as fetchForYou: the public store reads must not wait on — or
    // fail with — session restore, and the viewer's follow list resolves
    // alongside them.
    const sessionPromise = getSession().catch(() => null)
    const followedPromise = sessionPromise.then((session) =>
      session ? listFollowedDids(session).catch(() => []) : [],
    )
    const prefsPromise = readViewerDiscoveryPrefs()
    const [fields, session, followedDids, prefs] = await Promise.all([
      // Public, so shared across viewers; the viewer's own fields stay
      // outside. In core because the API answers from this same cache entry,
      // which is keyed with no params — a second copy of the read here would
      // serve its shape under the other's key.
      loadOnboardingCatalog(),
      sessionPromise,
      followedPromise,
      prefsPromise,
    ])
    return { signedIn: session !== null, followedDids, prefs, ...fields }
  },
)

// "Save my filters": the region and interests the viewer picked, written to the
// account. Gated on the app session only — enough trust for app-side
// preferences, which never touch the viewer's repo; repo writes keep paying for
// getSession. The patch contract: null interests preserve the stored copy, []
// clears it, and the region writes through.
export const submitDiscoveryPrefs = createServerFn({ method: 'POST' })
  .validator(toDiscoveryPrefsPatch)
  .handler(async ({ data }): Promise<void> => {
    const user = await getAppSessionUser()
    if (!user) throw new Error('Sign in to save your picks')
    const kv = getAuthKv()
    await writeDiscoveryPrefs(
      kv,
      user.did,
      await resolvePrefsWrite(kv, user.did, data),
    )
  })

export const submitFollowPack = createServerFn({ method: 'POST' })
  .validator((data: unknown) => followPackInputInputSchema.parse(data))
  .handler(async ({ data }): Promise<{ followedDids: string[] }> => {
    const session = await getSession()
    if (!session) throw new Error('Sign in to follow venues')
    // Server fns are public endpoints: each DID must be one the index knows
    // before it can be written into the viewer's repo. A venue whose events
    // aged out between render and click drops out; only an entirely unknown set
    // is an error. The DIDs actually followed go back, so the client can update
    // its set without a re-fetch.
    const knownSet = await knownVenueDids(data.dids)
    const known = data.dids.filter((did) => knownSet.has(did))
    if (known.length === 0) throw new Error('Venue not found')
    await followVenues(session, known)
    return { followedDids: known }
  })
