import { createServerFn } from '@tanstack/react-start'
import {
  claimInputInputSchema,
  venueEventsRequestInputSchema,
  venueRefInputSchema,
} from '@onandon/events-contracts'
import { cache } from '@onandon/events-core/cache'
import { cachePublicly } from '#/lib/http/public-cache'
import { getSession } from '#/lib/auth/session'
import { getVenueEventsPage } from '@onandon/events-core/events/jetstream'
import { normalizePageRequest } from '#/lib/events/page'
import { fetchVenuePosts } from '@onandon/events-core/posts/author-feed'
import { fetchActorProfile } from '@onandon/events-core/venues/appview'
import {
  readVenueViewer,
  submitVenueClaim as writeVenueClaim,
} from '@onandon/events-core/venues/viewer'
import {
  loadVenueLabel,
  venueEventIdentities,
} from '@onandon/events-core/venues/label'
import type { EventVenueIdentity } from '@onandon/events-core/venues/label'
import { loadVenueIdentity } from '@onandon/events-core/venues/presence'
import type {
  VenueClaimResult,
  VenueEventsPayload,
  VenueNewsPayload,
  VenuePageViewer,
  VenueProfilePayload,
} from './types'

// The public half of a venue page — identity only, the same bytes for every
// viewer. Split from the viewer half (VEN-862) precisely so it can live in
// the shared query cache and carry a CDN cache-control: while the one payload
// carried a `viewer` field it could do neither, and the router's
// preload-on-intent paid for a second fetch of everything.
export const fetchVenueProfile = createServerFn({ method: 'GET' })
  .validator((data: unknown) => venueRefInputSchema.parse(data))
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
  .validator((data: unknown) => venueEventsRequestInputSchema.parse(data))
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
  .validator((data: unknown) => venueRefInputSchema.parse(data))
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
  .validator((data: unknown) => venueRefInputSchema.parse(data))
  .handler(({ data }): Promise<VenuePageViewer> =>
    readVenueViewer(getSession, data),
  )

// Identity-only slice of the venue page, for callers that link to a venue and
// need its label to name the same entity the link lands on (VEN-844). Wrapped
// in an object so a later caller can ask for more identity without changing
// the shape of this response.
export const fetchVenueLabel = createServerFn({ method: 'GET' })
  .validator((data: unknown) => venueRefInputSchema.parse(data))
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
  .validator((data: unknown) => claimInputInputSchema.parse(data))
  .handler(({ data }): Promise<VenueClaimResult> =>
    writeVenueClaim(getSession, data),
  )
