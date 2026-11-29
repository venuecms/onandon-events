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

// The facet endpoint's own ceiling.
const SEARCH_TAG_LIMIT = 50
const SEARCH_TAG_PAGE = 25

export function useSearchTags(): { tags: string[]; pending: boolean } {
  // `hidden` stops paint, not mount. Latched, so crossing the breakpoint can't
  // re-arm the fetch.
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
    // An unknown viewport counts as waiting: the effect hasn't answered yet.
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
