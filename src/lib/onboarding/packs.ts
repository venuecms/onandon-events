import type { PlainMessageKey } from '#/lib/i18n/messages'
import type { LeanEvent } from '#/lib/events/types'

// A starter pack is curated as a *rule*, not a list of DIDs: the index is an
// open firehose whose publishers churn, so a hand-kept DID list would rot
// within weeks. Each pack's venues are resolved at request time by ranking
// publishers by how many of their indexed events match the selector —
// static curation of themes, live curation of membership (VEN-850).
export type StarterPackDef = {
  slug: string
  // The pack's editorial copy as catalog keys, not words (VEN-1096).
  //
  // They had to stop being strings. Resolved packs reach the client through
  // fetchOnboarding, which is Redis-cached (lib/onboarding/functions.ts) — so
  // a translated title baked into that payload would be written into a shared
  // cache under one viewer's language and then served to every other. A key
  // is language-free: the payload caches once and the card translates it.
  //
  // Fields rather than something derived from the slug, which keeps the pair
  // total without a lookup table and keeps them greppable — searching for
  // 'pack.music.title' finds the catalog entry and this definition together.
  // Same shape as SignupProvider.blurbKey and the nav rows' labelKey.
  titleKey: PlainMessageKey
  descriptionKey: PlainMessageKey
  // A venue qualifies through events carrying ANY of these tags
  // (case-insensitive). Combined with `city` as AND when both are set.
  tags?: readonly string[]
  // Match against any location's locality, case-insensitively.
  city?: string
}

// One venue inside a resolved pack, as the onboarding payload ships it.
// `label` is resolved the way the venue page titles itself; null when
// nothing but the DID identifies the publisher.
export type StarterPackVenue = {
  did: string
  label: string | null
  eventCount: number
  // Whether the repo claimed its venue page, so the rows that offer it can
  // draw a verified tick (VEN-1032). Narrower than "the index knows this
  // publisher", which is true of everything in a pack by construction — see
  // claimedVenueDids.
  claimed: boolean
}

export type ResolvedStarterPack = {
  slug: string
  titleKey: PlainMessageKey
  descriptionKey: PlainMessageKey
  venues: StarterPackVenue[]
}

export const MAX_PACK_VENUES = 5

// The curated definitions. Themes are broad on purpose: the firehose carries
// everything from club nights to yoga courses, and a pack that resolves to
// nothing is dropped from the payload rather than shown empty — so a tag
// list here only has to be generous, not precise. The selector-less pack
// guarantees a sparse index still offers something to follow in one tap.
export const STARTER_PACKS: readonly StarterPackDef[] = [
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
]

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
