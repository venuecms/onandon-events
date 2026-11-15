// Which shape the For You feed draws in: the card grid it has always drawn, or
// the Saved page's agenda list (VEN-1117).
//
// A cookie rather than localStorage, for the reason the location selection is
// one (see events/location-selection.ts): the feed is server-rendered, so the
// shape is decided on both sides of the SSR boundary, and localStorage exists
// in only one of them. Answering `grid` on the server would put a full card
// grid — cover images and all — in the HTML of every list viewer's page load,
// to be thrown away at hydration.
//
// The theme's prefs stay in localStorage because they ride every page,
// including the publicly cached ones; this rides the signed-in feed, whose HTML
// is per-viewer already. Not HttpOnly, by design: the switch writes it from a
// click handler.

import { useCallback, useSyncExternalStore } from 'react'
import { FEED_VIEW_COOKIE, readFeedViewCookie } from './stored-feed-view'

export type FeedView = 'grid' | 'list'

export const DEFAULT_FEED_VIEW: FeedView = 'grid'

// A year, like the location selection's: how someone reads a feed is not a
// session artifact.
const FEED_VIEW_MAX_AGE = 60 * 60 * 24 * 365

// The stored value is untrusted — a hand-edited cookie, a shape this app no
// longer writes — so anything unrecognised reads as the default.
export function parseFeedView(raw: string | null | undefined): FeedView {
  return raw === 'grid' || raw === 'list' ? raw : DEFAULT_FEED_VIEW
}

export function readFeedView(): FeedView {
  return parseFeedView(readFeedViewCookie())
}

// The view as this document has it. Deliberately not consulted on the server,
// where this module is shared across requests and one viewer's pick would reach
// another's HTML — `readFeedView` is what React renders from there.
//
// Held on the client on two counts. Cookies are not always writable: a
// sandboxed iframe throws at the property itself, and a browser set to block
// site data accepts the assignment and stores nothing — and this is the only
// place the view lives, so a press there would be a control that does nothing
// observable at all. And this is a useSyncExternalStore snapshot, so it runs on
// every render of every subscriber.
let documentView: FeedView | null = null

const currentFeedView = (): FeedView => (documentView ??= readFeedView())

// Who to tell when the pick changes: a press is not a navigation, so nothing
// re-renders by itself. Plain callbacks, since the one subscriber is
// useSyncExternalStore below and this module is imported by the server render,
// which has no DOM to dispatch on.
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
    // Nowhere to persist. The pick above holds for this document.
  }
  // A copy, so a watcher unsubscribing in its own callback cannot skip the next
  // one.
  for (const notify of [...watchers]) notify()
}

// Signing out has to take it with the rest of the viewer's prefs: the only
// control for it is in the account menu, so a viewer who turned images off and
// signed out would be left reading text lists for a year with nothing on the
// page to undo it.
export function clearFeedView(): void {
  saveFeedView(DEFAULT_FEED_VIEW)
}

export function useFeedView(): {
  view: FeedView
  setView: (view: FeedView) => void
} {
  // `readFeedView` as the server snapshot, which React also uses for the
  // hydration render: it reads the same cookie the server did, so the first
  // client render agrees with the HTML instead of swapping shape under it.
  const view = useSyncExternalStore(
    subscribeToFeedView,
    currentFeedView,
    readFeedView,
  )
  const setView = useCallback((next: FeedView) => saveFeedView(next), [])
  return { view, setView }
}
