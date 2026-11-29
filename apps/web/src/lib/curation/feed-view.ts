// A cookie, not localStorage: these surfaces are server-rendered, so the
// shape must be known on both sides of SSR. Not HttpOnly: a click handler writes it.

import { useCallback, useSyncExternalStore } from 'react'
import { FEED_VIEW_COOKIE, readFeedViewCookie } from './stored-feed-view'

export type FeedView = 'grid' | 'list'

export const DEFAULT_FEED_VIEW: FeedView = 'grid'

const FEED_VIEW_MAX_AGE = 60 * 60 * 24 * 365

export function parseFeedView(raw: string | null | undefined): FeedView {
  return raw === 'grid' || raw === 'list' ? raw : DEFAULT_FEED_VIEW
}

export function readFeedView(): FeedView {
  return parseFeedView(readFeedViewCookie())
}

// Never consulted on the server, where module state is shared across
// requests. Held because a cookie write can silently fail.
let documentView: FeedView | null = null

const currentFeedView = (): FeedView => (documentView ??= readFeedView())

// Plain callbacks: this module also loads in the server render, which has no DOM.
const watchers = new Set<() => void>()

export function subscribeToFeedView(onChange: () => void): () => void {
  watchers.add(onChange)
  return () => {
    watchers.delete(onChange)
  }
}

export function saveFeedView(view: FeedView): void {
  documentView = view
  try {
    document.cookie = `${FEED_VIEW_COOKIE}=${view}; max-age=${FEED_VIEW_MAX_AGE}; path=/; samesite=lax`
  } catch {
    // Nowhere to persist; the held pick serves this document.
  }
  // A copy, so a watcher unsubscribing in its callback can't skip the next one.
  for (const notify of [...watchers]) notify()
}

// Called only from sign-out, not on "no user": getCurrentUser also answers
// null during a session-store outage, which would wipe a signed-in viewer's setting.
export function clearFeedView(): void {
  const stored = readFeedViewCookie()
  const held = documentView
  documentView = null
  if (stored == null && (held === null || held === DEFAULT_FEED_VIEW)) return
  try {
    document.cookie = `${FEED_VIEW_COOKIE}=; max-age=0; path=/; samesite=lax`
  } catch {
    // Nowhere to clear; the reset above serves this document.
  }
  for (const notify of [...watchers]) notify()
}

export function useFeedView(): {
  view: FeedView
  setView: (view: FeedView) => void
} {
  // `readFeedView` as the server snapshot so hydration matches the server HTML.
  const view = useSyncExternalStore(
    subscribeToFeedView,
    currentFeedView,
    readFeedView,
  )
  const setView = useCallback((next: FeedView) => saveFeedView(next), [])
  return { view, setView }
}
