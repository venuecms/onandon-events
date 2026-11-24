import { MAX_PACK_VENUES } from '@onandon-events/contracts/primitives'
import type { LeanEvent, StarterPackVenue } from '@onandon-events/contracts'

// The curated definitions. A starter pack is curated as a *rule*, not a list
// of DIDs: the index is an open firehose whose publishers churn, so a
// hand-kept DID list would rot within weeks. Each pack's venues are resolved
// at request time by ranking publishers by how many of their indexed events
// match the selector — static curation of themes, live curation of membership
// (VEN-850).
//
// Themes are broad on purpose: the firehose carries everything from club
// nights to yoga courses, and a pack that resolves to nothing is dropped from
// the payload rather than shown empty — so a tag list here only has to be
// generous, not precise. The selector-less pack guarantees a sparse index
// still offers something to follow in one tap.
//
// `as const` so the key literals survive into StarterPackKey below.
const CURATED = [
  {
    slug: 'most-active',
    titleKey: 'pack.most-active.title',
    descriptionKey: 'pack.most-active.description',
  },
  {
    slug: 'music',
    titleKey: 'pack.music.title',
    descriptionKey: 'pack.music.description',
    tags: ['music', 'concert', 'live music', 'livemusic', 'dj', 'jazz', 'club'],
  },
  {
    slug: 'art',
    titleKey: 'pack.art.title',
    descriptionKey: 'pack.art.description',
    tags: ['art', 'exhibition', 'gallery', 'opening', 'film', 'screening'],
  },
  {
    slug: 'workshops',
    titleKey: 'pack.workshops.title',
    descriptionKey: 'pack.workshops.description',
    tags: ['workshop', 'class', 'course', 'education', 'talk', 'lecture'],
  },
  {
    slug: 'community',
    titleKey: 'pack.community.title',
    descriptionKey: 'pack.community.description',
    tags: ['community', 'meetup', 'yoga', 'meditation', 'wellness', 'social'],
  },
] as const

/**
 * The message keys a pack may name — the literals above, so apps/web's `t()`
 * is what rejects one its catalog has never carried. Core has no catalog of
 * its own, and the union is what carries the guarantee across the boundary.
 *
 * Keys, not words: resolved packs reach the client through a Redis-cached
 * payload, so a translated title would be written into a shared entry under
 * one viewer's language. Fields rather than derived from the slug, so a key
 * greps to both the catalog entry and this definition.
 */
export type StarterPackKey = (typeof CURATED)[number][
  'titleKey' | 'descriptionKey']

export type StarterPackDef = {
  slug: string
  titleKey: StarterPackKey
  descriptionKey: StarterPackKey
  // A venue qualifies through events carrying ANY of these tags
  // (case-insensitive). Combined with `city` as AND when both are set.
  tags?: readonly string[]
  // Match against any location's locality, case-insensitively.
  city?: string
}

// One venue inside a resolved pack, as the onboarding payload ships it.
// `label` is resolved the way the venue page titles itself; null when
// nothing but the DID identifies the publisher.
export type { StarterPackVenue } from '@onandon-events/contracts'

export type ResolvedStarterPack = {
  slug: string
  titleKey: StarterPackKey
  descriptionKey: StarterPackKey
  venues: StarterPackVenue[]
}

// In @onandon-events/contracts because followPackInputSchema enforces it; a second
// copy here would reject every "Follow all" the moment the two disagreed.
export { MAX_PACK_VENUES } from '@onandon-events/contracts/primitives'

export const STARTER_PACKS: readonly StarterPackDef[] = CURATED

export type PackVenueRef = { did: string; eventCount: number }

/**
 * The slice the packs may be resolved from: events published by accounts
 * holding a venue sidecar (com.venuecms.event.extras).
 *
 * The one rule the signed-in Follow Suggestions have always applied, now
 * also in front of onboarding (VEN-1046). The rail's "see all suggestions"
 * sends a viewer to /welcome for the same venues grouped by theme — and the
 * packs were resolved against the raw index, so the two disagreed: the panel
 * offered sidecar venues while the screen behind it offered whichever
 * publishers the firehose had been busiest with, most of them repos this app
 * found rather than venues that turned up.
 *
 * Filtered before ranking, not after: `rank` takes the top MAX_PACK_VENUES
 * of whatever it is given, so dropping non-sidecar venues from the result
 * would leave a pack with two rows where five offerable venues sat just
 * under the cut. A pack left with no venue at all is dropped by resolvePacks
 * as it always was, rather than shown empty.
 */
export function sidecarVenueEvents(
  events: readonly LeanEvent[],
  sidecarDids: ReadonlySet<string>,
): LeanEvent[] {
  return events.filter((event) => sidecarDids.has(event.did))
}

/** The distinct publishers in a slice — who to ask the gate above about. */
export function publisherDids(events: readonly LeanEvent[]): string[] {
  return [...new Set(events.map((event) => event.did))]
}

// Selectors lowercased once up front — matching runs per event, and
// re-lowercasing a static tag list inside that loop is pure waste.
type PackSelector = { tags: readonly string[] | null; city: string | null }

function compileSelector(def: StarterPackDef): PackSelector {
  return {
    // `?.length` on purpose: an empty tag list means "no tag constraint",
    // like the absent field — not "match nothing", which would silently
    // vanish the pack from onboarding.
    tags: def.tags?.length ? def.tags.map((t) => t.toLowerCase()) : null,
    city: def.city?.toLowerCase() ?? null,
  }
}

function rank(counts: Map<string, number>, max: number): PackVenueRef[] {
  return [...counts.entries()]
    .map(([did, eventCount]) => ({ did, eventCount }))
    .sort((a, b) => b.eventCount - a.eventCount || a.did.localeCompare(b.did))
    .slice(0, max)
}

export type ResolvedPackRefs = { def: StarterPackDef; refs: PackVenueRef[] }

// Publishers per pack, ranked by matching event count (ties broken by DID so
// the order is stable across requests), capped at `max` each; packs that
// match no venue are dropped rather than returned empty. One pass over the
// index however many packs there are, with each event's tag and locality
// keys lowercased once — not once per selector entry. Tag matching is
// lowercased equality, the same rule the feed's tag filter applies, so pack membership can't diverge from what the matching tag chip
// shows. Pure so the ranking is testable without a store; the server fn
// supplies labels on top.
export function resolvePacks(
  events: LeanEvent[],
  defs: readonly StarterPackDef[] = STARTER_PACKS,
  max: number = MAX_PACK_VENUES,
): ResolvedPackRefs[] {
  const selectors = defs.map(compileSelector)
  const counts = defs.map(() => new Map<string, number>())
  for (const event of events) {
    const tagKeys = new Set(event.tags.map((t) => t.toLowerCase()))
    const localityKeys = new Set(
      event.locations.flatMap((l) =>
        l.locality ? [l.locality.toLowerCase()] : [],
      ),
    )
    selectors.forEach((sel, i) => {
      if (sel.tags && !sel.tags.some((t) => tagKeys.has(t))) return
      if (sel.city && !localityKeys.has(sel.city)) return
      const c = counts[i]
      c.set(event.did, (c.get(event.did) ?? 0) + 1)
    })
  }
  return defs
    .map((def, i) => ({ def, refs: rank(counts[i], max) }))
    .filter(({ refs }) => refs.length > 0)
}
