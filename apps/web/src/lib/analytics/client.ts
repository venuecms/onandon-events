import { envAnalyticsSettings } from './config'
import type { AnalyticsSettings } from './config'
import type { AnalyticsEventMap, AnalyticsEventName } from './events'
import type { PostHogConfig } from 'posthog-js'

// Just the methods this app uses from the posthog-js singleton. Narrow on
// purpose: it is what makes the client testable without a browser (the suite
// has no DOM environment) and it documents that nothing here touches
// identify/alias/group — the calls cookieless tracking rules out.
export interface AnalyticsSink {
  init: (token: string, config: Partial<PostHogConfig>) => unknown
  capture: (name: string, properties?: Record<string, unknown>) => unknown
  captureException?: (error: unknown) => unknown
}

// A page that mounts the provider starts analytics immediately, so this only
// fills when the SDK is still in flight. 50 is far above any real count for
// that window and low enough to be irrelevant as memory; it exists so a page
// where `start()` is never reached (or where the load failed) cannot retain
// an unbounded list for its lifetime.
export const MAX_QUEUED_EVENTS = 50

export interface Analytics {
  // Idempotent: loads and initialises the SDK once, then drains anything
  // captured while it was loading. Never rejects — see onError.
  start: () => Promise<void>
  track: <TName extends AnalyticsEventName>(
    name: TName,
    properties: AnalyticsEventMap[TName],
  ) => void
  captureException: (error: unknown) => void
  // Events held pending the SDK's arrival. Exposed so the bounded-queue and
  // failed-load behaviour is assertable rather than taken on trust.
  pendingCount: () => number
}

export interface AnalyticsDeps {
  settings?: AnalyticsSettings | null
  load?: () => Promise<AnalyticsSink>
  onError?: (error: unknown) => void
}

type QueuedItem =
  | { type: 'event'; name: string; properties: Record<string, unknown> }
  | { type: 'exception'; error: unknown }

// Analytics must never be the reason a page breaks, so every failure path
// here ends in a swallowed error. In dev that would hide a real
// misconfiguration, so it goes to the console there and nowhere in
// production — there is no error-reporting sink in this app to send it to,
// and a failed capture is not worth a second network request.
function defaultOnError(error: unknown): void {
  if (import.meta.env.DEV) console.warn('[analytics]', error)
}

// posthog-js is ~100KB of JavaScript that nothing on screen depends on, so it
// is a dynamic import: a separate chunk, requested after hydration, off the
// path of anything the viewer is waiting for (VEN-860). It is also what keeps
// the SDK out of the server bundle — this module is only ever called from a
// mount effect.
function loadPostHog(): Promise<AnalyticsSink> {
  return import('posthog-js').then((module) => module.default)
}

export function createAnalytics(deps: AnalyticsDeps = {}): Analytics {
  const settings = deps.settings ?? null
  const load = deps.load ?? loadPostHog
  const onError = deps.onError ?? defaultOnError

  let sink: AnalyticsSink | null = null
  let queue: QueuedItem[] = []
  // Settled as "there will never be a sink" — no project key, or the load
  // failed. Distinct from `sink === null`, which is also the state while the
  // SDK is still arriving and events should be held.
  let disabled = false
  // The one in-flight (or settled) start, so concurrent callers and a
  // StrictMode double-effect share it rather than initialising twice.
  let starting: Promise<void> | null = null

  function send(name: string, properties: Record<string, unknown>): void {
    try {
      sink?.capture(name, properties)
    } catch (error) {
      // Reported, not rethrown: `track` is called from inside the save,
      // follow and RSVP handlers, where a throw would surface to the viewer
      // as their action having failed.
      onError(error)
    }
  }

  function sendException(error: unknown): void {
    try {
      sink?.captureException?.(error)
    } catch (captureError) {
      onError(captureError)
    }
  }

  function flush(): void {
    const pending = queue
    queue = []
    // The send helpers swallow per-item, so one bad payload cannot discard
    // the rest.
    for (const item of pending) {
      if (item.type === 'event') send(item.name, item.properties)
      else sendException(item.error)
    }
  }

  function start(): Promise<void> {
    if (starting) return starting
    starting = (async () => {
      if (!settings) {
        // Unconfigured is the normal local-dev state. Drop anything queued:
        // nothing will ever consume it.
        disabled = true
        queue = []
        return
      }
      try {
        const loaded = await load()
        loaded.init(settings.token, settings.config)
        sink = loaded
        flush()
      } catch (error) {
        // An ad blocker, a CSP rule, a bad token. The queue goes with it —
        // holding events for a sink that will never arrive is a leak, not a
        // retry.
        disabled = true
        queue = []
        onError(error)
      }
    })()
    return starting
  }

  return {
    start,
    track(name, properties) {
      if (sink) {
        send(name, properties)
        return
      }
      if (disabled) return
      // The SDK may still be arriving — hold it. Dropping the newest past
      // the cap rather than the oldest keeps the events nearest page load,
      // which are the ones this window is actually about.
      if (queue.length >= MAX_QUEUED_EVENTS) return
      queue.push({ type: 'event', name, properties })
    },
    captureException(error) {
      if (sink) {
        sendException(error)
        return
      }
      if (disabled || queue.length >= MAX_QUEUED_EVENTS) return
      queue.push({ type: 'exception', error })
    },
    pendingCount: () => queue.length,
  }
}

// The app's instance, configured from the build-time env.
const analytics = createAnalytics({ settings: envAnalyticsSettings() })

export function startAnalytics(): Promise<void> {
  return analytics.start()
}

// Captures errors owned by framework boundaries, which do not reach the
// browser's global error listeners. Safe before the lazy SDK has loaded.
export function captureException(error: unknown): void {
  analytics.captureException(error)
}

// The one call site for every event in the taxonomy. Safe to call from
// anywhere in the client at any time: before the SDK has loaded it queues,
// and with no project key configured it does nothing at all.
//
// It never throws, and that is a guarantee of *this* function rather than a
// property of what it happens to call. Its callers are the save, follow and
// RSVP handlers; a throw there would tell the viewer their action failed
// when it succeeded, and analytics is never worth that. The call sites also
// put it last, after the work the handler owes the viewer, so neither half
// of the protection depends on the other.
//
// The catch is defence against a later change rather than against anything
// reachable today, so no test covers it: the only throwing path inside
// `createAnalytics` is a failing `capture`, which that object already
// handles (and which client.test.ts asserts), and this module's singleton is
// disabled in tests because no project key is configured.
export function track<TName extends AnalyticsEventName>(
  name: TName,
  properties: AnalyticsEventMap[TName],
): void {
  try {
    analytics.track(name, properties)
  } catch (error) {
    defaultOnError(error)
  }
}
