import { useEffect, useRef } from 'react'
import { LoaderCircleIcon } from 'lucide-react'
import { useTranslate } from '#/lib/i18n/context'

export function InfinitePager({
  hasNextPage,
  isFetchingNextPage,
  failed,
  fetchNextPage,
}: {
  hasNextPage: boolean
  isFetchingNextPage: boolean
  failed: boolean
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
        // flight.
        if (entries.some((e) => e.isIntersecting)) {
          fetchNextPage({ cancelRefetch: false })
        }
      },
      { rootMargin: '600px' },
    )
    observer.observe(el)
    return () => observer.disconnect()
    // `failed` remounts the sentinel, so the observer must be rebuilt on it.
  }, [hasNextPage, failed, fetchNextPage])

  // react-query also surfaces a refetch error on a fully-loaded list, where
  // Retry could load nothing.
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
