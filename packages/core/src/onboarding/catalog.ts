import { cache } from '../cache.ts'
import {
  DEFAULT_CITIES,
  cityOptionsForQuery,
  defaultCityOptions,
} from '../events/cities.ts'
import { collectFacetOptions } from '../events/filter.ts'
import { ensureFresh } from '../events/jetstream.ts'
import { didsWithExtras, facetCandidateEvents } from '../events/store.ts'
import { publisherDids, resolvePacks, sidecarVenueEvents } from './packs.ts'
import { loadVenueLabels } from '../venues/label.ts'
import { claimedVenueNames } from '../venues/presence.ts'
import type {
  LeanEvent,
  OnboardingCatalog,
  StarterPackVenue,
} from '@onandon/events-contracts'
import type { ResolvedStarterPack } from './packs.ts'

/**
 * The catalog as this process knows it: the wire shape, with the pack keys
 * still the literal union the curated definitions name. `OnboardingCatalog`
 * types `titleKey` as a plain string, which is all a client can be promised —
 * apps/web needs the narrower one, because `t(pack.titleKey)` is what proves
 * every curated key is one its message catalog carries.
 */
export type OnboardingCatalogData = Omit<OnboardingCatalog, 'packs'> & {
  packs: ResolvedStarterPack[]
}

// The welcome screen's store-derived half: the starter packs, the interests,
// and the cities. The same bytes for every viewer, so it is the half that
// caches — who is asking is read alongside it and never joins it.
//
// Here rather than in either caller because both apps/web's server fn and the
// Hono route answer from the one `onboarding` cache entry, which is keyed with
// no params at all. Two copies of these constants would share that key: edit
// one and the other service serves the first's shape for the whole TTL, which
// is exactly the mismatch CACHE_VERSION exists to make deliberate.

// Interest options no longer render on /welcome; their consumer is the
// discovery rail's signed-out topic cloud. Enough to feel like a choice, few
// enough to stay a couple of rows of chips.
const INTEREST_OPTION_LIMIT = 12

// Both halves of step 1's list: the curated cities, and this many of the
// index's own localities under them. Derived rather than fixed, so growing
// DEFAULT_CITIES cannot squeeze the index's half out of a step with no search
// box.
const EXTRA_CITY_OPTIONS = 4
const CITY_OPTION_LIMIT = DEFAULT_CITIES.length + EXTRA_CITY_OPTIONS

// The browse slice packs and pickers are computed from — the same bound the
// facet endpoint uses. Feed-ordered, so this is the current window of the
// network, which is also what the packs promise: an unbounded scan would haul
// the full index onto the /welcome critical path and let a dead publisher
// outrank live ones.
const ONBOARDING_SCAN_CAP = 1000

/**
 * Whether a catalog is worth holding — in redis, and at the CDN.
 *
 * Anything at all rather than packs specifically: the sidecar gate can empty
 * them, and left on packs alone that legitimate answer would never be kept.
 * Still not a payload with nothing in it, which is what a cold index answers
 * and what ingestion may fill seconds from now. Only the two store-derived
 * fields count — the cities are curated and never empty, so including them
 * would make this `!degraded`.
 */
export function worthKeeping({
  degraded,
  packs,
  interestOptions,
}: OnboardingCatalog): boolean {
  return !degraded && (packs.length > 0 || interestOptions.length > 0)
}

export function loadOnboardingCatalog(): Promise<OnboardingCatalogData> {
  return cache({ type: 'onboarding', fetch: readCatalog, keep: worthKeeping })
}

async function readCatalog(): Promise<OnboardingCatalogData> {
  let events: LeanEvent[]
  try {
    await ensureFresh()
    events = await facetCandidateEvents('', ONBOARDING_SCAN_CAP)
  } catch (error) {
    // A flaky store degrades the screen to its static shell instead of
    // failing the read. Step 1 survives it whole: its cities are curated.
    console.error('onboarding store read failed', error)
    return {
      packs: [],
      interestOptions: [],
      cityOptions: defaultCityOptions(DEFAULT_CITIES.length),
      degraded: true,
    }
  }
  // The facet pickers need only the events already in hand; the packs
  // additionally touch the sidecar gate, presence and the appview. Caught
  // separately so a fault in any of those three empties the packs rather than
  // the city picker — and an empty-handed gate empties them honestly.
  let packs: ResolvedStarterPack[] = []
  let degraded = false
  try {
    packs = await resolvePacksWithLabels(events)
  } catch (error) {
    console.error('onboarding pack resolution failed', error)
    degraded = true
  }
  return {
    packs,
    interestOptions: collectFacetOptions(
      events,
      'tag',
      '',
      INTEREST_OPTION_LIMIT,
    ),
    // Led by the curated list, like the header's picker: on the store's
    // localities alone, step 1's buttons were at the mercy of whoever
    // publishes most, and empty on a cold index. The index's own cities stay
    // offered underneath, because this step has no search box.
    cityOptions: cityOptionsForQuery(
      collectFacetOptions(events, 'city', '', CITY_OPTION_LIMIT),
      '',
      CITY_OPTION_LIMIT,
    ),
    degraded,
  }
}

async function resolvePacksWithLabels(
  events: LeanEvent[],
): Promise<ResolvedStarterPack[]> {
  // Only accounts holding a venue sidecar are offerable, the gate the
  // signed-in Follow Suggestions apply, asked about this slice's own
  // publishers in one query. Filtered before ranking, so a pack is not left
  // with two rows where five offerable venues sat just under the cut.
  const sidecar = await didsWithExtras(publisherDids(events))
  const resolved = resolvePacks(sidecarVenueEvents(events, sidecar))
  const dids = resolved.flatMap((p) => p.refs.map((r) => r.did))
  // Packs overlap, so loadVenueLabels dedupes the DIDs, serves memo hits and
  // batches the reads. claimedVenueNames dedupes in the database, so the tick
  // rides alongside the label fan-out rather than behind it.
  const [labels, claimed] = await Promise.all([
    loadVenueLabels(dids),
    claimedVenueNames(dids),
  ])
  return resolved.map(({ def, refs }) => ({
    slug: def.slug,
    // Keys, not words — this payload is cached and shared across languages.
    titleKey: def.titleKey,
    descriptionKey: def.descriptionKey,
    venues: refs.map((ref): StarterPackVenue => ({
      ...ref,
      label: labels.get(ref.did) ?? null,
      claimed: claimed.has(ref.did),
    })),
  }))
}
