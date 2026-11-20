import { useQuery } from '@tanstack/react-query'
import { TopicChips } from '#/components/topic-cloud'
import { TopicCloudSkeleton } from '#/components/skeletons'
import { fetchFacetOptions } from '#/lib/events/api'
import { toggleTag } from '#/lib/events/filter'
import { SEARCH_TAGS_ASIDE, SEARCH_TAGS_MEDIA } from '#/lib/layout'
import { PUBLIC_READ_STALE_TIME } from '#/lib/query-cache'
import { useMediaQuery } from '#/lib/use-media-query'
import { useOnceOnScreen } from '#/lib/use-once-on-screen'
import type { EventFilters } from '#/lib/events/types'

// All Events' third column: the index's own tags, each one a filter on the
// grid beside it. Fetched rather than read off the feed because this list is
// what the whole index publishes, not what the current page happens to carry —
// a filter that narrows to nothing would otherwise take its own way out of the
// cloud with it.

// 50 is the facet endpoint's own ceiling (facetRequestInputSchema clamps to
// it), so asking for more would quietly be the same request. Two pages of it,
// rather than a third press that reveals ten.
const SEARCH_TAG_LIMIT = 50
const SEARCH_TAG_PAGE = 25

/**
 * Whether the column has anything to draw, and what. Separate from the
 * component because the page's second track is only worth reserving when it is
 * going to be filled — an empty one would leave a third of the row blank.
 */
export function useSearchTags(): { tags: string[]; pending: boolean } {
  // The gate that keeps this free below lg, where SEARCH_TAGS_ASIDE hides the
  // column: `hidden` stops it being painted, not mounted. Latched, so dragging
  // a window across the breakpoint cannot re-arm the fetch.
  const onScreen = useMediaQuery(SEARCH_TAGS_MEDIA, false)
  const screened = useOnceOnScreen(onScreen)
  const enabled = screened === true
  const { data, fetchStatus } = useQuery({
    queryKey: ['facet-options', 'tag', ''],
    queryFn: ({ signal }) =>
      fetchFacetOptions(
        { facet: 'tag', q: '', limit: SEARCH_TAG_LIMIT },
        { signal },
      ),
    enabled,
    staleTime: PUBLIC_READ_STALE_TIME,
  })
  return {
    tags: data?.map((option) => option.value) ?? [],
    // An unknown viewport counts as waiting rather than as no column: the
    // first client render has not run the effect that answers it yet.
    pending:
      data === undefined &&
      (screened === null || (enabled && fetchStatus !== 'idle')),
  }
}

export function SearchTags({
  tags,
  pending,
  tag,
  onApply,
}: {
  tags: readonly string[]
  pending: boolean
  tag?: string[]
  onApply: (patch: Partial<EventFilters>) => void
}) {
  return (
    <aside className={SEARCH_TAGS_ASIDE}>
      {pending ? (
        <TopicCloudSkeleton chip="h-7" />
      ) : (
        <TopicChips
          tags={tags}
          activeTags={tag ?? []}
          page={SEARCH_TAG_PAGE}
          onToggle={(pressed) => onApply({ tag: toggleTag(tag, pressed) })}
        />
      )}
    </aside>
  )
}
