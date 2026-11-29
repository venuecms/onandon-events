import { requireSession } from '../auth/viewer.ts'
import { VenueNotOwnedError } from '../errors.ts'
import { isVenueFollowed } from '../curation/curation.ts'
import { awaitWithBudget } from '../events/jetstream.ts'
import {
  addKnownRepo,
  loadEventUrisByDids,
  setVenuePresence,
} from '../events/store.ts'
import { fetchActorProfile } from './appview.ts'
import { claimVenue } from './claim.ts'
import { venueEventIdentities } from './label.ts'
import { presenceFromRecord } from './profile.ts'
import { VENUE_NAME_SCAN_CAP } from './types.ts'
import type { EventVenueIdentity } from './label.ts'
import type { ReadViewerSession } from '../auth/viewer.ts'
import type {
  ClaimInput,
  VenueClaimResult,
  VenuePageViewer,
  VenueRef,
} from '@onandon/events-contracts'

// An abandoned mirror write is healed later by the firehose/resync.
const MIRROR_BUDGET_MS = 3_000

// Session-scoped: must never reach a shared cache.
export async function readVenueViewer(
  getSession: ReadViewerSession,
  data: VenueRef,
): Promise<VenuePageViewer> {
  const session = await getSession()
  if (!session) {
    return {
      signedIn: false,
      following: false,
      isOwner: false,
      ownerProfile: null,
    }
  }
  const isOwner = session.did === data.did
  const [following, ownerProfile] = await Promise.all([
    isVenueFollowed(session, data.did).catch(() => false),
    // The public half won't resolve an unknown DID; resolving your own profile isn't an open proxy.
    isOwner
      ? fetchActorProfile(data.did).catch(() => null)
      : Promise.resolve(null),
  ])
  return { signedIn: true, following, isOwner, ownerProfile }
}

export async function submitVenueClaim(
  getSession: ReadViewerSession,
  data: ClaimInput,
): Promise<VenueClaimResult> {
  const session = await requireSession(getSession, 'Sign in to claim a venue')
  if (session.did !== data.did) {
    throw new VenueNotOwnedError(
      'Only the venue account itself can claim this page',
    )
  }
  const record = await claimVenue(session, data.presence)
  // Best-effort: the repo write already succeeded, and firehose/resync heal a dropped mirror.
  await awaitWithBudget(
    Promise.all([
      addKnownRepo(data.did).catch(() => undefined),
      setVenuePresence(data.did, JSON.stringify(record)).catch(
        (err: unknown) => {
          console.error('venue presence mirror failed after claim', err)
        },
      ),
    ]),
    MIRROR_BUDGET_MS,
  )
  // Returned, not re-read: the public profile read is CDN-cached and would be stale.
  const presence = presenceFromRecord(record)
  // Not via loadVenueIdentity (its ensureFresh may backfill), and nothing past
  // the write may throw: the claim already succeeded.
  return {
    presence,
    eventVenueName: presence?.name ? null : await claimedEventName(data.did),
  }
}

async function claimedEventName(did: string): Promise<string | null> {
  try {
    const byDid = await loadEventUrisByDids([did], {
      perDidLimit: VENUE_NAME_SCAN_CAP,
    })
    return (await eventVenueIdentityOf(did, byDid.get(did) ?? [])).name
  } catch {
    return null
  }
}

async function eventVenueIdentityOf(
  did: string,
  uris: string[],
): Promise<EventVenueIdentity> {
  const identities = await venueEventIdentities(new Map([[did, uris]]))
  return identities.get(did) ?? { name: null, site: null, address: null }
}
