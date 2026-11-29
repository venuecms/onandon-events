import { MAX_PACK_VENUES } from '@onandon/events-contracts/primitives'
import type { LeanEvent, StarterPackVenue } from '@onandon/events-contracts'

// Packs are curated as rules, not DID lists: membership is resolved per
// request from the index, whose publishers churn. `as const` keeps the key
// literals for StarterPackKey.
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

/** Keys, not words: resolved packs land in a Redis entry shared across languages. */
export type StarterPackKey = (typeof CURATED)[number][
  'titleKey' | 'descriptionKey']

export type StarterPackDef = {
  slug: string
  titleKey: StarterPackKey
  descriptionKey: StarterPackKey
  // ANY of these tags, case-insensitive; ANDed with `city`.
  tags?: readonly string[]
  city?: string
}

export type { StarterPackVenue } from '@onandon/events-contracts'

export type ResolvedStarterPack = {
  slug: string
  titleKey: StarterPackKey
  descriptionKey: StarterPackKey
  venues: StarterPackVenue[]
}

// Shared with followPackInputSchema; a second copy could drift from it.
export { MAX_PACK_VENUES } from '@onandon/events-contracts/primitives'

export const STARTER_PACKS: readonly StarterPackDef[] = CURATED

export type PackVenueRef = { did: string; eventCount: number }

/** Filtered before ranking, so non-sidecar venues don't leave a pack short. */
export function sidecarVenueEvents(
  events: readonly LeanEvent[],
  sidecarDids: ReadonlySet<string>,
): LeanEvent[] {
  return events.filter((event) => sidecarDids.has(event.did))
}

export function publisherDids(events: readonly LeanEvent[]): string[] {
  return [...new Set(events.map((event) => event.did))]
}

type PackSelector = { tags: readonly string[] | null; city: string | null }

function compileSelector(def: StarterPackDef): PackSelector {
  return {
    // An empty tag list means no constraint, not "match nothing".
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

// Tag matching is lowercased equality, the feed tag filter's rule, so pack
// membership can't diverge from the matching tag chip.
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
