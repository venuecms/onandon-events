import { createServerFn } from '@tanstack/react-start'
import { cache } from '@atoll/core/cache'
import { cachePublicly } from '#/lib/http/public-cache'
import { getSession } from '#/lib/auth/session'
import { isVenueFollowed } from '@atoll/core/curation/curation'
import { isObject } from '#/lib/utils'
import { isDid, safeHref } from '#/lib/url'
import {
  awaitWithBudget,
  getVenueEventsPage,
} from '@atoll/core/events/jetstream'
import { cleanParam, numberParam } from '#/lib/search'
import { cleanStr } from '#/lib/events/parse'
import { normalizePageRequest } from '#/lib/events/page'
import {
  addKnownRepo,
  loadEventUrisByDids,
  setVenuePresence,
} from '@atoll/core/events/store'
import { fetchVenuePosts } from '@atoll/core/posts/author-feed'
import { fetchActorProfile } from '@atoll/core/venues/appview'
import { claimVenue } from './claim'
import { loadVenueLabel, venueEventIdentities } from '@atoll/core/venues/label'
import type { EventVenueIdentity } from '@atoll/core/venues/label'
import { loadVenueIdentity } from '@atoll/core/venues/presence'
import { presenceFromRecord } from './profile'
import { PRESENCE_FIELD_MAX, VENUE_NAME_SCAN_CAP } from './types'
import type {
  VenueClaimResult,
  VenueEventsPayload,
  VenueNewsPayload,
  VenuePageViewer,
  VenuePresence,
  VenueProfilePayload,
} from './types'

// Longest a claim response waits on its store mirrors. Generous for a
// healthy store (two fast writes) while keeping a wedged one — redis or the
// VEN-972 Postgres leg — from pushing the whole server fn past its platform
// budget; an abandoned mirror either completes in the background or is
// healed by the firehose/resync.
const MIRROR_BUDGET_MS = 3_000

export type VenueRef = { did: string }
export type VenueEventsRequest = VenueRef & {
  cursor?: string
  limit?: number
}
export type ClaimInput = { did: string; presence: VenuePresence }

export function toVenueRef(data: unknown): VenueRef {
  if (!isObject(data)) throw new Error('invalid venue ref')
  const did = typeof data.did === 'string' ? data.did.trim() : ''
  // Rejecting non-DID strings up front keeps junk route params from turning
  // into appview lookups, and the shared charset gate keeps separators and
  // percent-escapes out of store keys and the appview query.
  if (!isDid(did)) throw new Error('a venue DID is required')
  return { did }
}

export function toVenueEventsRequest(data: unknown): VenueEventsRequest {
  if (!isObject(data)) throw new Error('invalid venue events request')
  return {
    ...toVenueRef(data),
    cursor: cleanParam(data.cursor),
    limit: numberParam(data.limit),
  }
}

function optionalField(
  value: unknown,
  label: string,
  max: number,
): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw new Error(`${label} must be a string`)
  const v = cleanStr(value)
  if (!v) return undefined
  if (v.length > max) throw new Error(`${label} is too long`)
  return v
}

export function toClaimInput(data: unknown): ClaimInput {
  if (!isObject(data)) throw new Error('invalid claim input')
  const { did } = toVenueRef(data)
  const presence: VenuePresence = {}
  const name = optionalField(data.name, 'name', PRESENCE_FIELD_MAX.name)
  if (name) presence.name = name
  const description = optionalField(
    data.description,
    'about',
    PRESENCE_FIELD_MAX.description,
  )
  if (description) presence.description = description
  const url = optionalField(data.url, 'link', PRESENCE_FIELD_MAX.url)
  if (url) {
    // The link renders as an anchor on a public page, so it must pass the
    // same scheme gate as every other untrusted href — here it is rejected
    // loudly instead of dropped so the venue knows it didn't save.
    if (!safeHref(url)) throw new Error('link must be an http(s) URL')
    presence.url = url
  }
  // An all-blank claim would write a record that parses back to null — the
  // page would treat the venue as unclaimed (and 404 it when it has no
  // events) while the saved form claims success. Refuse it loudly instead.
  if (!presence.name && !presence.description && !presence.url) {
    throw new Error('add a name, about, or link to claim this page')
  }
  return { did, presence }
}

// The public half of a venue page — identity only, the same bytes for every
// viewer. Split from the viewer half (VEN-862) precisely so it can live in
// the shared query cache and carry a CDN cache-control: while the one payload
// carried a `viewer` field it could do neither, and the router's
// preload-on-intent paid for a second fetch of everything.
export const fetchVenueProfile = createServerFn({ method: 'GET' })
  .validator(toVenueRef)
  .handler(async ({ data }): Promise<VenueProfilePayload> => {
    const unknown: VenueProfilePayload = {
      did: data.did,
      known: false,
      profile: null,
      presence: null,
      eventVenueName: null,
      eventVenueSite: null,
      eventVenueAddress: null,
    }
    // A venue page exists only for DIDs that published events we indexed or
    // claimed a presence here — the shared rule in presence.ts. Gating before
    // the appview call keeps this endpoint from being a profile-lookup proxy
    // for arbitrary DIDs. The venue account itself is the one caller allowed
    // past an unknown answer, and it reaches its own identity through
    // fetchVenueViewer, which is session-scoped and uncacheable.
    //
    // One order-index read for both the verdict and the event-implied name —
    // loadVenueIdentity exists so this page does not scan it once per question.
    const identity = await loadVenueIdentity(data.did)
    const { presence, known } = identity
    if (!known) return unknown
    const [profile, implied] = await Promise.all([
      fetchActorProfile(data.did),
      eventVenueIdentityOf(data.did, identity.uris),
    ])
    // Only once something actually identifies the venue: an appview blip on
    // an unclaimed venue would otherwise pin a page titled by bare DID at the
    // edge for the whole window.
    if (profile || presence) cachePublicly()
    return {
      did: data.did,
      known: true,
      profile,
      presence,
      eventVenueName: implied.name,
      eventVenueSite: implied.site,
      eventVenueAddress: implied.address,
    }
  })

// The identity a venue's own events imply (name, site, address — VEN-1075),
// from URIs the caller already holds. Shared with submitVenueClaim so the
// name it hands back after a write is the one this read would have produced.
async function eventVenueIdentityOf(
  did: string,
  uris: string[],
): Promise<EventVenueIdentity> {
  const identities = await venueEventIdentities(new Map([[did, uris]]))
  return identities.get(did) ?? { name: null, site: null, address: null }
}

// One page of the venue's events, public and session-free like the feed's
// pages, so the first page is preloadable and edge-cacheable and the rest
// arrive as the viewer scrolls.
export const fetchVenueEvents = createServerFn({ method: 'GET' })
  .validator(toVenueEventsRequest)
  .handler(async ({ data }): Promise<VenueEventsPayload> => {
    // One clock for the whole scroll session, read off the cursor — see
    // fetchEvents, whose pages this shares its ordering and cursor with.
    const { resume, cursor, limit } = normalizePageRequest(data)
    const now = resume?.nowMs ?? Date.now()
    const page = await cache({
      type: 'venueEvents',
      params: [data.did, cursor, limit],
      remote: !cursor,
      keep: ({ events }) => events.length > 0,
      fetch: () => getVenueEventsPage(data.did, { cursor, limit }, now),
    })
    // Only a page that has events. Unlike the feed, "empty" here is a claim
    // about one DID, not about the store: a venue whose first event lands a
    // moment from now would otherwise be answered "no events" from the edge
    // for the whole window — saying "No events from this venue right now" and
    // hiding its Follow button — which is exactly the staleness
    // fetchVenueProfile refuses to cache for the same DID.
    if (page.events.length > 0) cachePublicly()
    return page
  })

// The venue account's own Bluesky posts, for the venue page's News rail
// (VEN-1075). Public and session-free like the profile and events halves —
// the feed read is the appview's public author feed, so the answer is the
// same for every viewer and can share their cache entries.
export const fetchVenueNews = createServerFn({ method: 'GET' })
  .validator(toVenueRef)
  .handler(async ({ data }): Promise<VenueNewsPayload> => {
    const posts = await cache({
      type: 'venueNews',
      params: [data.did],
      // An empty feed is not worth a cache window: like the events page's
      // "empty", no posts is a claim about one DID a first post should not
      // have to out-wait. A failed read (null) never reaches this — the
      // cache layer already refuses to keep a falsy answer — so the
      // degraded panel cannot be pinned for the TTL either.
      keep: (p) => p.length > 0,
      fetch: () => fetchVenuePosts(data.did),
    })
    // Degraded, not "no posts": the rail offers a retry on a feed it could
    // not read and an empty state on an account that posted nothing.
    if (posts === null) return { posts: [], degraded: true }
    // Gated on the same predicate as `keep`, like every sibling above: an
    // edge window around the empty answer would pin "No posts yet." for
    // longer than the server window the keep refuses, right across a
    // venue's first post.
    if (posts.length > 0) cachePublicly()
    return { posts, degraded: false }
  })

// The viewer's own half of a venue page. Session-scoped, so it must never
// reach a shared cache — that is the whole reason the two halves are separate
// server fns rather than one payload.
export const fetchVenueViewer = createServerFn({ method: 'GET' })
  .validator(toVenueRef)
  .handler(async ({ data }): Promise<VenuePageViewer> => {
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
  })

// Identity-only slice of the venue page, for callers that link to a venue and
// need its label to name the same entity the link lands on (VEN-844). Wrapped
// in an object so a later caller can ask for more identity without changing
// the shape of this response.
export const fetchVenueLabel = createServerFn({ method: 'GET' })
  .validator(toVenueRef)
  .handler(async ({ data }): Promise<{ label: string | null }> => {
    const label = await loadVenueLabel(data.did)
    // Public and session-free, unlike fetchVenueViewer, which carries viewer
    // state and therefore must not be cached. The resolved identity of a repo
    // changes rarely, so the edge can answer repeats; an unresolved label
    // stays dynamic.
    if (label) cachePublicly()
    return { label }
  })

export const submitVenueClaim = createServerFn({ method: 'POST' })
  .validator(toClaimInput)
  .handler(async ({ data }): Promise<VenueClaimResult> => {
    const session = await getSession()
    if (!session) throw new Error('Sign in to claim a venue')
    // The only control check that needs no out-of-band verification: you
    // claim a venue by being signed in as its DID (the venuecms model).
    if (session.did !== data.did) {
      throw new Error('Only the venue account itself can claim this page')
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
    // Returned, not re-read: fetchVenueProfile carries this presence and is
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
  })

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
