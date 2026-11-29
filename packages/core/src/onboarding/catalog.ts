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

// Pack keys stay the literal union so apps/web's `t(pack.titleKey)` proves
// every curated key exists in its message catalog.
export type OnboardingCatalogData = Omit<OnboardingCatalog, 'packs'> & {
  packs: ResolvedStarterPack[]
}

// Shared by every caller: the `onboarding` cache key carries no params, so
// two copies of these constants would serve each other's shape.
const INTEREST_OPTION_LIMIT = 12

const EXTRA_CITY_OPTIONS = 4
const CITY_OPTION_LIMIT = DEFAULT_CITIES.length + EXTRA_CITY_OPTIONS

// Bounded like the facet endpoint: an unbounded scan would haul the whole
// index onto the /welcome critical path.
const ONBOARDING_SCAN_CAP = 1000

// Only the store-derived fields count: the cities are curated and never empty.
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
    console.error('onboarding store read failed', error)
    return {
      packs: [],
      interestOptions: [],
      cityOptions: defaultCityOptions(DEFAULT_CITIES.length),
      degraded: true,
    }
  }
  // Caught separately so a pack-resolution fault empties the packs, not the
  // city picker.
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
  // Gated before ranking, so a pack isn't left short where offerable venues
  // sat just under the cut.
  const sidecar = await didsWithExtras(publisherDids(events))
  const resolved = resolvePacks(sidecarVenueEvents(events, sidecar))
  const dids = resolved.flatMap((p) => p.refs.map((r) => r.did))
  const [labels, claimed] = await Promise.all([
    loadVenueLabels(dids),
    claimedVenueNames(dids),
  ])
  return resolved.map(({ def, refs }) => ({
    slug: def.slug,
    // Keys, not words: this payload is cached across languages.
    titleKey: def.titleKey,
    descriptionKey: def.descriptionKey,
    venues: refs.map((ref): StarterPackVenue => ({
      ...ref,
      label: labels.get(ref.did) ?? null,
      claimed: claimed.has(ref.did),
    })),
  }))
}
