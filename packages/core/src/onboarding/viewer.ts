import { listFollowedDids } from '../curation/curation.ts'
import { readViewerDiscoveryPrefs } from './prefs.ts'
import type { AuthRequest } from '../auth/request.ts'
import type { ReadViewerSession } from '../auth/viewer.ts'
import type { OnboardingViewer } from '@onandon/events-contracts'

/**
 * The viewer's half of the welcome screen and the discovery rail: whether they
 * are signed in, what they already follow, and the picks saved to the account.
 *
 * Its own read rather than a field on the catalog, which is public, shared
 * across viewers and cached — the two halves are fetched side by side and
 * joined by the client.
 *
 * Nothing here is allowed to fail the page it decorates. A session the store
 * could not restore reads as signed out, a follow walk the viewer's PDS
 * refused reads as no follows, and prefs collapse to null. Each is one panel's
 * worth of guidance, and `readViewerDiscoveryPrefs` already answers null for
 * its own failures.
 */
export async function readOnboardingViewer(
  getSession: ReadViewerSession,
  request: AuthRequest,
): Promise<OnboardingViewer> {
  const sessionPromise = getSession().catch(() => null)
  const followedPromise = sessionPromise.then((session) =>
    session ? listFollowedDids(session).catch(() => []) : [],
  )
  // Off the app session, so the KV read runs beside the restore above rather
  // than behind it.
  const prefsPromise = readViewerDiscoveryPrefs(request)
  const [session, followedDids, prefs] = await Promise.all([
    sessionPromise,
    followedPromise,
    prefsPromise,
  ])
  return { signedIn: session !== null, followedDids, prefs }
}
