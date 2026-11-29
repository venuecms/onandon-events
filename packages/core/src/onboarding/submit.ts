import { getAuthKv } from '../auth/oauth.ts'
import { requireSession } from '../auth/viewer.ts'
import { SignInRequiredError, SubjectNotFoundError } from '../errors.ts'
import { followVenues } from '../curation/curation.ts'
import { knownVenueDids } from '../venues/presence.ts'
import { resolvePrefsWrite, writeDiscoveryPrefs } from './prefs.ts'
import type { ReadViewerSession } from '../auth/viewer.ts'
import type { SessionUser } from '@onandon/events-contracts'
import type {
  DiscoveryPrefsPatch,
  FollowPackInput,
} from '@onandon/events-contracts'

/** Gated on the app session only: these preferences never touch the viewer's repo. */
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
  // Public endpoint: only DIDs the index knows may be written to the repo.
  const knownSet = await knownVenueDids(data.dids)
  const known = data.dids.filter((did) => knownSet.has(did))
  if (known.length === 0) throw new SubjectNotFoundError('Venue not found')
  await followVenues(session, known)
  return { followedDids: known }
}
