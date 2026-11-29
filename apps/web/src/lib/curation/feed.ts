import { tagKey } from '#/lib/onboarding/first-run'
import type { Translator } from '#/lib/i18n/translate'

export * from '@onandon/events-core/curation/feed'

export const RAIL_TOPIC_PAGE = 100

// Active filters beyond `count` stay visible, so the way out of a filter never hides behind "show more".
export function visibleTopics(
  tags: readonly string[],
  count: number,
  activeTags: readonly string[],
): string[] {
  const active = new Set(activeTags.map(tagKey))
  return [
    ...tags.slice(0, count),
    ...tags.slice(count).filter((tag) => active.has(tagKey(tag))),
  ]
}

// "Some of", not an inventory: the legs fail independently, so a specific
// claim could be contradicted by cards right below it.
export function feedScopeNote(
  t: Translator,
  friendsDegraded: boolean,
): string | null {
  return friendsDegraded ? t('home.friendsDegraded') : null
}

// Must agree with feedScopeNote, or the hint contradicts the line above it.
export function feedEmptyHint(t: Translator, friendsDegraded: boolean): string {
  return friendsDegraded ? '' : t('home.friendsHint')
}
