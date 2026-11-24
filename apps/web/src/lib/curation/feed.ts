// The feed's composition rules live in packages/core, re-exported from their
// old path because apps/web's browser code reads them too. What is left here
// is the rail's own copy and paging, which no response carries.

import { tagKey } from '#/lib/onboarding/first-run'
import type { Translator } from '#/lib/i18n/translate'

export * from '@onandon-events/core/curation/feed'

// How many tags the For You rail shows, and how many more each "show more" adds.
export const RAIL_TOPIC_PAGE = 100

// The first `count`, plus any active filter beyond them, so the way out of a
// filter never hides behind "show more".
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

// A healthy feed says nothing: the filter bar already says what is being shown.
// The copy says "some of" rather than inventorying what survived: the legs fail
// independently, so a line claiming the feed is down to saved events and
// followed venues can be contradicted by friend-badged cards right under it.
// Here rather than only in the activity column, which is `hidden lg:block`: a
// viewer on a phone never sees its degraded panel.
export function feedScopeNote(
  t: Translator,
  friendsDegraded: boolean,
): string | null {
  return friendsDegraded ? t('home.friendsDegraded') : null
}

// Off the same flag as the note above: promising that friends' events "show up
// here too" under a line that just said friend activity couldn't be loaded
// retracts itself.
export function feedEmptyHint(t: Translator, friendsDegraded: boolean): string {
  return friendsDegraded ? '' : t('home.friendsHint')
}
