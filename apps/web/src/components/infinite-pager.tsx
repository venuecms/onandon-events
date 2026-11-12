import { useEffect, useRef } from 'react'
import { LoaderCircleIcon } from 'lucide-react'
import { useTranslate } from '#/lib/i18n/context'

// Tail of an infinitely-paged list, shared by the index feed and the venue
// page: an intersection sentinel that starts the next fetch before the viewer
// reaches the end, and an inline retry when one fails.
//
// Inline rather than at the route boundary on purpose — a failed
// fetchNextPage must not rethrow and unmount the pages already rendered, so
// the caller passes a non-suspense query's `error` through `failed` and keeps
// showing what it has.
export function InfinitePager({
  hasNextPage,
  isFetchingNextPage,
  failed,
  fetchNextPage,
}: {
  hasNextPage: boolean
  isFetchingNextPage: boolean
  failed: boolean
  // react-query's own fetchNextPage, narrowed to the one option used here.
  fetchNextPage: (opts?: { cancelRefetch?: boolean }) => unknown
}) {
  const t = useTranslate()
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const el = sentinelRef.current
    if (!el || !hasNextPage) return
    const observer = new IntersectionObserver(
      (entries) => {
        // cancelRefetch: false makes this a no-op while a page fetch is in
        // flight, so the observer doesn't need rebuilding per fetch cycle.
        if (entries.some((e) => e.isIntersecting)) {
          fetchNextPage({ cancelRefetch: false })
        }
      },
      // Start the fetch before the user actually reaches the end.
      { rootMargin: '600px' },
    )
    observer.observe(el)
    return () => observer.disconnect()
    // `failed` belongs here even though the effect never reads it: it decides
    // whether the sentinel is in the tree at all, so a failure followed by a
    // successful retry mounts a *new* node. Without the dep the observer stays
    // pointed at the detached one and infinite scroll dies silently, with the
    // Retry button gone too.
  }, [hasNextPage, failed, fetchNextPage])

  // `hasNextPage` as well as the failure: react-query surfaces the error of
  // *any* fetch for this query, including a window-focus refetch of a
  // fully-loaded list. Offering "Retry" there is a button that provably cannot
  // load anything, because there is no next page to load.
  if (failed && hasNextPage) {
    return (
      <p className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
        {t('event.loadMoreError')}
        <button
          type="button"
          onClick={() => fetchNextPage()}
          className="underline underline-offset-2 hover:text-foreground"
        >
          {t('common.retry')}
        </button>
      </p>
    )
  }
  if (!hasNextPage) return null
  return (
    <div ref={sentinelRef} className="flex justify-center py-6" aria-hidden>
      {isFetchingNextPage ? (
        <LoaderCircleIcon
          className="size-5 animate-spin text-muted-foreground"
          aria-hidden
        />
      ) : null}
    </div>
  )
}
