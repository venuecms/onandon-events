// The viewer's own half of a venue page, and the claim write behind it. The
// public halves — profile, events, news, label — are session-free and belong
// with the cached reads; these two never are.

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

// Longest a claim response waits on its store mirrors. Generous for a
// healthy store (two fast writes) while keeping a wedged one — redis or the
// VEN-972 Postgres leg — from pushing the whole server fn past its platform
// budget; an abandoned mirror either completes in the background or is
// healed by the firehose/resync.
const MIRROR_BUDGET_MS = 3_000

// The viewer's own half of a venue page. Session-scoped, so it must never
// reach a shared cache — that is the whole reason the two halves are separate
// server fns rather than one payload.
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
    // Follow state is decoration; a failing viewer PDS must not take the
    // venue page down.
    isVenueFollowed(session, data.did).catch(() => false),
    // The venue account's own appview identity, so an event-less, unclaimed
    // venue does not reach its claim form as a bare DID — the public half
    // refuses to resolve a DID this app does not know yet, which is what
    // keeps it from being an open profile-lookup proxy. Resolving your own
    // profile is not that proxy.
    //
    // Unconditional for an owner, not gated on "did the public half decline"
    // (VEN-862): that gate dropped the header's avatar and handle the moment
    // the owner claimed the venue, since claiming is exactly what makes it
    // known. It also cost a whole-order-index scan per owner page view. The
    // price is that an owner of a *known* venue resolves their own profile
    // in both halves and the component uses the public one — one extra
    // appview getProfile, on your own page, in exchange for dropping an
    // index scan and a header that blanked itself on claim. A failure here
    // is cosmetic — the claim form does not depend on it.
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
  // The only control check that needs no out-of-band verification: you
  // claim a venue by being signed in as its DID (the venuecms model).
  if (session.did !== data.did) {
    throw new VenueNotOwnedError(
      'Only the venue account itself can claim this page',
    )
  }
  const record = await claimVenue(session, data.presence)
  // After the canonical repo write: mirror as a read-your-writes fast path
  // (the firehose keeps it in sync from here — see applyCommit), and
  // register the repo durably so the resync sweep can heal this mirror
  // even when the firehose never carries the commit (VEN-843). Both are
  // best-effort and budget-bounded: the claim already succeeded in the
  // canonical repo, the response below carries the presence without a
  // re-read, and the firehose/resync heal whichever mirror leg a store
  // outage drops — so neither a mirror failure nor a slow Postgres leg
  // (the dual-write of VEN-972) may fail or stall a claim the user's own
  // repo accepted.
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
  // Returned, not re-read: the public profile read carries this presence and is
  // publicly CDN-cached (VEN-862), so a refetch right after the write can
  // be answered from the edge with the pre-claim value for the length of
  // the window. The owner's read-your-writes has to come from the write
  // itself. Parsed through the same reader the mirror goes through, so the
  // form can never show a shape the page would not.
  const presence = presenceFromRecord(record)
  // The event-derived name travels with it, because the claim can change
  // it: loadVenueIdentity skips the index read entirely while a claimed
  // name is in place, so clearing that name makes a name the page had been
  // answering `null` for reachable again. Returning both keeps the caller's
  // cache patch total — a partial one would leave the header titled from a
  // value the server has already superseded.
  //
  // Read off the store directly rather than through loadVenueIdentity: that
  // path carries an ensureFresh, and a cold store would spend the rest of
  // this invocation on an inline backfill sweep *after* the PDS write has
  // already landed. The index is whatever it is; this name is derived from
  // events, which a claim does not touch.
  //
  // And nothing past the write may throw, for the same reason: both reads
  // are after the point of no return, so a store blip here would reject the
  // server fn and tell the owner "Could not save your venue page" about a
  // claim that fully succeeded. Degrading to null costs venueTitle's third
  // fallback for one render.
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

// The identity a venue's own events imply (name, site, address — VEN-1075),
// from URIs the caller already holds. Shared with the public profile read, so
// the name a claim hands back is the one that read would have produced.
async function eventVenueIdentityOf(
  did: string,
  uris: string[],
): Promise<EventVenueIdentity> {
  const identities = await venueEventIdentities(new Map([[did, uris]]))
  return identities.get(did) ?? { name: null, site: null, address: null }
}
