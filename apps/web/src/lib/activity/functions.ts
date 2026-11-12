import { createServerFn } from '@tanstack/react-start'
import { isDid } from '#/lib/url'
import { getSession } from '#/lib/auth/session'
import { listFollowedDids } from '@atoll/core/curation/curation'
import { freshSocialActivity } from '@atoll/core/events/jetstream'
import { loadCardEventsByUris } from '@atoll/core/events/store'
import { cachedFollowedPublishers } from '@atoll/core/graph/follows'
import { detach } from '#/lib/utils'
import { fetchActorProfiles } from '@atoll/core/venues/appview'
import {
  ACTIVITY_LIMIT,
  activityActorDids,
  cutActivityPage,
  joinActivity,
  scopeActivity,
} from './feed'
import { resolveScopedActivity } from '@atoll/core/activity/scope'
import { degradedActivity } from './types'
import type { ActivityPayload } from './types'

// Standalone activity read for the /activity route. The For You page gets
// the same payload through fetchForYou, which shares one store read between
// the feed and the activity join.
export const fetchActivity = createServerFn({ method: 'GET' }).handler(
  async (): Promise<ActivityPayload> => {
    // Session restore can pay a redis read plus an OAuth token refresh; the
    // public store reads don't depend on it, so they must not wait for it.
    const sessionPromise = getSession().catch(() => null)
    try {
      // The cold-start sweep must complete before the log is read — racing
      // them would render a populated event grid beside a false
      // "no activity yet" on a fresh deploy — so the activity read queues
      // behind ensureFresh in one chain. The session restore rides beside
      // that chain rather than after it (VEN-1047): neither needs the other,
      // and serializing them put both round trips on the TTFB. Point lookups
      // after, never the whole index, to hydrate ≤ACTIVITY_LIMIT entries.
      const candidatesPromise = freshSocialActivity()
      // The follow walk needs only the session, so it starts the moment that
      // resolves instead of waiting out the activity read too — the same
      // overlap startForYouReads spells out, through the same deps seam.
      const followedPromise = detach(
        sessionPromise.then((s) => (s ? listFollowedDids(s) : [])),
      )
      // The warm followed-publishers answer, beside it (VEN-1086). Only the
      // cached one: here these DIDs order names on a mixed card, and paying the
      // appview batch for a decoration this page would then have to wait out is
      // not a trade this column makes. The For You page fills that cache.
      const publishersPromise = detach(
        sessionPromise.then((s) =>
          s ? cachedFollowedPublishers(s.did) : null,
        ),
      )
      // The chain is awaited first: sessionPromise can never reject, so it
      // can sit unawaited, where an unawaited rejection of this chain would
      // escape as an unhandled one.
      const candidates = await candidatesPromise
      const session = await sessionPromise
      // Scope resolution is shared with fetchForYou (VEN-869): what people
      // the viewer cares about are doing, network-wide only when signed
      // out. Its venue-follow walk decides what the feed contains, so its
      // failure throws through to the whole-payload degrade below. A missing
      // followed-publishers answer does not: it costs name ordering alone.
      const scoped = await resolveScopedActivity(
        session,
        candidates,
        ACTIVITY_LIMIT,
        {
          listFollowedDids: () => followedPromise,
          loadFollowedPublishers: () => publishersPromise,
        },
      )
      // A failed Bluesky follow walk means "friends unknown", and a page
      // missing friend items must say so rather than render as healthy —
      // nothing left to hydrate.
      if (scoped.degraded) {
        return degradedActivity(session !== null)
      }
      const { entries } = scoped
      // Actor identity is decoration with its own degradation (the appview
      // fetch resolves what it can); it rides alongside the event hydration
      // instead of serializing after it. Friends get a card's name slots
      // ahead of strangers (VEN-1017), so the walk's result is read twice
      // here: once to choose whose profile to resolve, once to attach them.
      const priority = {
        ...(session ? { viewerDid: session.did } : {}),
        friendDids: new Set(scoped.friendDids),
      }
      const [events, actorProfiles] = await Promise.all([
        loadCardEventsByUris(entries.map((e) => e.uri)),
        fetchActorProfiles(activityActorDids(entries, priority)),
      ])
      return {
        signedIn: session !== null,
        items: joinActivity(entries, events, { priority, actorProfiles }),
        degraded: false,
      }
    } catch {
      return degradedActivity((await sessionPromise) !== null)
    }
  },
)

// Junk params must throw here, not surface downstream: the DID is fed into
// store lookups, and the event page gates its column on the same isDid
// charset check the venue route 404s on.
function toAccountRef(data: unknown): { did: string } {
  const did =
    typeof data === 'object' && data !== null && 'did' in data ? data.did : null
  if (typeof did !== 'string' || !isDid(did)) {
    throw new Error('invalid account ref')
  }
  return { did }
}

// The event page's activity column (VEN-1037): one account's activity, the
// same for every viewer. Scoped by publisher DID rather than by the
// viewer's graph — the page is about this account, and a viewer-scoped
// payload filtered down to it would show a signed-in viewer *less* venue
// activity than a signed-out one (nothing at all unless they already
// follow the venue or someone attending). Skipping resolveScopedActivity
// also skips the Bluesky follow walk entirely, so this read is cheaper
// than the personal feed's and has no "friends unknown" degrade of its own.
export const fetchAccountActivity = createServerFn({ method: 'GET' })
  .validator(toAccountRef)
  .handler(async ({ data }): Promise<ActivityPayload> => {
    const sessionPromise = getSession().catch(() => null)
    try {
      // Same overlap as fetchActivity: freshness-then-log in one chain, the
      // session restore beside it (VEN-1047).
      const candidatesPromise = freshSocialActivity()
      // Chain first, like fetchActivity: sessionPromise can never reject.
      const candidates = await candidatesPromise
      const session = await sessionPromise
      // Cut only after scoping, like resolveScopedActivity: the candidate
      // set is the whole capacity-bounded social log, so a network-wide
      // RSVP burst can't push this account's items out of a page sized
      // before filtering.
      const entries = cutActivityPage(
        scopeActivity(candidates, {
          venueDids: new Set([data.did]),
          actorDids: new Set<string>(),
        }),
        ACTIVITY_LIMIT,
      )
      // The viewer still leads a card's name slots; friends go unresolved
      // here by construction rather than by failure, so their absence never
      // renders the column degraded.
      const priority = session ? { viewerDid: session.did } : {}
      const [events, actorProfiles] = await Promise.all([
        loadCardEventsByUris(entries.map((e) => e.uri)),
        fetchActorProfiles(activityActorDids(entries, priority)),
      ])
      return {
        signedIn: session !== null,
        items: joinActivity(entries, events, { priority, actorProfiles }),
        degraded: false,
      }
    } catch {
      return degradedActivity((await sessionPromise) !== null)
    }
  })
