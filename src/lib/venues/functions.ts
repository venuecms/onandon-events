import { createServerFn } from '@tanstack/react-start'
import { cachePublicly } from '#/lib/http/public-cache'
import { getSession } from '#/lib/auth/session'
import { isVenueFollowed } from '#/lib/curation/curation'
import { isObject } from '#/lib/utils'
import { isDid, safeHref } from '#/lib/url'
import { getEventsByDid } from '#/lib/events/jetstream'
import { cleanStr, startInstantMs } from '#/lib/events/parse'
import { addKnownRepo, setVenuePresence } from '#/lib/events/store'
import { fetchActorProfile } from './appview'
import { claimVenue } from './claim'
import { loadVenueLabel } from './label'
import { loadVenuePresence } from './presence'
import { sharedVenueName } from './profile'
import { PRESENCE_FIELD_MAX } from './types'
import type { VenuePagePayload, VenuePresence } from './types'

export type VenueRef = { did: string }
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

export const fetchVenuePage = createServerFn({ method: 'GET' })
  .validator(toVenueRef)
  .handler(async ({ data }): Promise<VenuePagePayload | null> => {
    const [events, presence, session] = await Promise.all([
      getEventsByDid(data.did),
      loadVenuePresence(data.did),
      getSession(),
    ])
    const venueEvents = [...events].sort(
      (a, b) => startInstantMs(a.startsAt) - startInstantMs(b.startsAt),
    )
    // A venue page exists only for DIDs that published events we indexed or
    // claimed a presence here. Gating before the appview call also keeps this
    // endpoint from being a profile-lookup proxy for arbitrary DIDs. The one
    // exception is the venue account itself: without it, an event-less venue
    // 404s before its owner can ever reach the claim form.
    const isOwner = session?.did === data.did
    if (venueEvents.length === 0 && !presence && !isOwner) return null
    const [profile, following] = await Promise.all([
      fetchActorProfile(data.did),
      // Follow state is decoration; a failing viewer PDS must not take the
      // public venue page down.
      session
        ? isVenueFollowed(session, data.did).catch(() => false)
        : Promise.resolve(false),
    ])
    return {
      did: data.did,
      profile,
      presence,
      eventVenueName: sharedVenueName(venueEvents),
      events: venueEvents,
      viewer: {
        signedIn: session !== null,
        following,
        isOwner,
      },
    }
  })

// Identity-only slice of the venue page, for callers that link to a venue and
// need its label to name the same entity the link lands on (VEN-844). Wrapped
// in an object so a later caller can ask for more identity without changing
// the shape of this response.
export const fetchVenueLabel = createServerFn({ method: 'GET' })
  .validator(toVenueRef)
  .handler(async ({ data }): Promise<{ label: string | null }> => {
    const label = await loadVenueLabel(data.did)
    // Public and session-free, unlike fetchVenuePage, which carries viewer
    // state and therefore must not be cached. The resolved identity of a repo
    // changes rarely, so the edge can answer repeats; an unresolved label
    // stays dynamic.
    if (label) cachePublicly()
    return { label }
  })

export const submitVenueClaim = createServerFn({ method: 'POST' })
  .validator(toClaimInput)
  .handler(async ({ data }): Promise<void> => {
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
    // even when the firehose never carries the commit (VEN-843). The writes
    // are independent, so they run in parallel; registration is best-effort
    // while a mirror failure surfaces to the caller — re-claiming is an
    // upsert, so retrying is safe. The caller reads the result back via
    // router invalidation, so there is nothing to return.
    await Promise.all([
      addKnownRepo(data.did).catch(() => undefined),
      setVenuePresence(data.did, JSON.stringify(record)),
    ])
  })
