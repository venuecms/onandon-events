import { listFollowedDids } from '../curation/curation.ts'
import { readViewerDiscoveryPrefs } from './prefs.ts'
import type { AuthRequest } from '../auth/request.ts'
import type { ReadViewerSession } from '../auth/viewer.ts'
import type { OnboardingViewer } from '@onandon/events-contracts'

/**
 * Separate from the catalog, which is public and cached. Never fails the page:
 * each part degrades to signed out, no follows, or null prefs.
 */
export async function readOnboardingViewer(
  getSession: ReadViewerSession,
  request: AuthRequest,
): Promise<OnboardingViewer> {
  const sessionPromise = getSession().catch(() => null)
  const followedPromise = sessionPromise.then((session) =>
    session ? listFollowedDids(session).catch(() => []) : [],
  )
  const prefsPromise = readViewerDiscoveryPrefs(request)
  const [session, followedDids, prefs] = await Promise.all([
    sessionPromise,
    followedPromise,
    prefsPromise,
  ])
  return { signedIn: session !== null, followedDids, prefs }
}
