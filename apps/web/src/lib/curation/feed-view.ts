// The Images setting: whether an event surface draws its card grid or the
// Saved page's agenda list.
//
// A cookie rather than localStorage, for the reason the location selection is
// one (see events/location-selection.ts): these surfaces are server-rendered,
// so the shape is decided on both sides of the SSR boundary and localStorage
// exists in only one of them. Answering `grid` on the server would put a full
// card grid — cover images and all — in the HTML of every list viewer's page
// load, to be thrown away at hydration.
//
// Safe on the public routes it now also governs because nothing here sets a
// document-level Cache-Control: only server-fn responses are cached, so the
// HTML may vary by viewer. The theme's prefs stay in localStorage because they
// are applied before first paint, which no server read can do. Not HttpOnly, by
// design: the switch writes it from a click handler.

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

// The only control for this is in the account menu, so a viewer who signs out
// with images off has no way to undo it. Called from the sign-out path, beside
// the saved picks and the location selection.
//
// Only from there, and not from "the header has no user": getCurrentUser
// answers null for an unreachable store as well as for a signed-out viewer
// (see auth/session-query.ts), so that test would delete a signed-in viewer's
// setting during an outage. A session that lapses without a Sign out therefore
// keeps the cookie until they sign in again, which is the trade.
//
// Deletes the cookie rather than writing the default over it, like
// clearLocationSelection: a year-long cookie from the account that just left is
// not something to leave behind.
export function clearFeedView(): void {
  const stored = readFeedViewCookie()
  const held = documentView
  documentView = null
  // Nothing stored and nothing picked for this document: no cookie to delete,
  // and no subscriber whose answer would change.
  if (stored == null && (held === null || held === DEFAULT_FEED_VIEW)) return
  try {
    document.cookie = `${FEED_VIEW_COOKIE}=; max-age=0; path=/; samesite=lax`
  } catch {
    // Nowhere to clear. The reset above holds for this document.
  }
  for (const notify of [...watchers]) notify()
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
