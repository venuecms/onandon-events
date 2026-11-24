import { getAuthKv } from '../auth/oauth.ts'
import { requireSession } from '../auth/viewer.ts'
import { SignInRequiredError, SubjectNotFoundError } from '../errors.ts'
import { followVenues } from '../curation/curation.ts'
import { knownVenueDids } from '../venues/presence.ts'
import { resolvePrefsWrite, writeDiscoveryPrefs } from './prefs.ts'
import type { ReadViewerSession } from '../auth/viewer.ts'
import type { SessionUser } from '@onandon-events/contracts'
import type {
  DiscoveryPrefsPatch,
  FollowPackInput,
} from '@onandon-events/contracts'

/**
 * "Save my filters": the region and interests the viewer picked, written to
 * the account.
 *
 * Gated on the app session only — enough trust for app-side preferences, which
 * never touch the viewer's repo; repo writes keep paying for a restored
 * session. The patch contract: null interests preserve the stored copy, []
 * clears it, and the region writes through.
 */
export async function submitDiscoveryPrefs(
  user: SessionUser | null,
  data: DiscoveryPrefsPatch,
): Promise<void> {
  if (!user) throw new SignInRequiredError('Sign in to save your picks')
  const kv = getAuthKv()
  await writeDiscoveryPrefs(
    kv,
    user.did,
    await resolvePrefsWrite(kv, user.did, data),
  )
}

export async function submitFollowPack(
  getSession: ReadViewerSession,
  data: FollowPackInput,
): Promise<{ followedDids: string[] }> {
  const session = await requireSession(getSession, 'Sign in to follow venues')
  // These are public endpoints: each DID must be one the index knows before it
  // can be written into the viewer's repo. A venue whose events aged out
  // between render and click drops out; only an entirely unknown set is an
  // error. The DIDs actually followed go back, so the client can update its
  // set without a re-fetch.
  const knownSet = await knownVenueDids(data.dids)
  const known = data.dids.filter((did) => knownSet.has(did))
  if (known.length === 0) throw new SubjectNotFoundError('Venue not found')
  await followVenues(session, known)
  return { followedDids: known }
}
