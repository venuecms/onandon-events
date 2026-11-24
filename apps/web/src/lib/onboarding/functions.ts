import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import {
  followPackInputInputSchema,
  followSuggestionsInputInputSchema,
} from '@onandon-events/contracts'
import { cache } from '@onandon-events/core/cache'
import { getAppSessionUser, getSession } from '#/lib/auth/session'
import { listFollowedDids } from '@onandon-events/core/curation/curation'
import { loadFollowCandidateRows } from '@onandon-events/core/events/store'
import { loadOnboardingCatalog } from '@onandon-events/core/onboarding/catalog'
import { fetchActorProfiles } from '@onandon-events/core/venues/appview'
import { loadVenueLabels } from '@onandon-events/core/venues/label'
import {
  readViewerDiscoveryPrefs,
  toDiscoveryPrefsPatch,
} from '@onandon-events/core/onboarding/prefs'
import {
  submitDiscoveryPrefs as writeDiscoveryPrefs,
  submitFollowPack as followPack,
} from '@onandon-events/core/onboarding/submit'
import { FOLLOW_CANDIDATE_CAP, rankFollowCandidates } from './suggestions'
import type { OnboardingCatalogData } from '@onandon-events/core/onboarding/catalog'
import type { DiscoveryPrefs } from '@onandon-events/contracts'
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

export type { FollowPackInput } from '@onandon-events/contracts'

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
    const prefsPromise = readViewerDiscoveryPrefs(getRequest())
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
    const prefsPromise = readViewerDiscoveryPrefs(getRequest())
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

export const submitDiscoveryPrefs = createServerFn({ method: 'POST' })
  .validator(toDiscoveryPrefsPatch)
  .handler(async ({ data }): Promise<void> => {
    await writeDiscoveryPrefs(await getAppSessionUser(), data)
  })

export const submitFollowPack = createServerFn({ method: 'POST' })
  .validator((data: unknown) => followPackInputInputSchema.parse(data))
  .handler(({ data }): Promise<{ followedDids: string[] }> =>
    followPack(getSession, data),
  )
