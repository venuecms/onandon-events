import { envAnalyticsSettings } from './config'
import type { AnalyticsSettings } from './config'
import type { AnalyticsEventMap, AnalyticsEventName } from './events'
import type { PostHogConfig } from 'posthog-js'

// Narrowed to the methods used, so the client is testable without a DOM.
export interface AnalyticsSink {
  init: (token: string, config: Partial<PostHogConfig>) => unknown
  capture: (name: string, properties?: Record<string, unknown>) => unknown
  captureException?: (error: unknown) => unknown
}

// Bounds the queue held while the SDK loads, so a page whose load never
// finishes cannot grow it without limit.
export const MAX_QUEUED_EVENTS = 50

export interface Analytics {
  // Idempotent, and never rejects.
  start: () => Promise<void>
  track: <TName extends AnalyticsEventName>(
    name: TName,
    properties: AnalyticsEventMap[TName],
  ) => void
  captureException: (error: unknown) => void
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

// Analytics must never break a page: every failure is swallowed, logged in dev only.
function defaultOnError(error: unknown): void {
  if (import.meta.env.DEV) console.warn('[analytics]', error)
}

// Dynamic import keeps the ~100KB SDK off the critical path and out of the server bundle.
function loadPostHog(): Promise<AnalyticsSink> {
  return import('posthog-js').then((module) => module.default)
}

export function createAnalytics(deps: AnalyticsDeps = {}): Analytics {
  const settings = deps.settings ?? null
  const load = deps.load ?? loadPostHog
  const onError = deps.onError ?? defaultOnError

  let sink: AnalyticsSink | null = null
  let queue: QueuedItem[] = []
  // No sink will ever arrive (no key, or the load failed). Unlike `sink === null`,
  // which also means "still loading, hold events".
  let disabled = false
  let starting: Promise<void> | null = null

  function send(name: string, properties: Record<string, unknown>): void {
    try {
      sink?.capture(name, properties)
    } catch (error) {
      // Not rethrown: callers are user-action handlers, where a throw reads as their action failing.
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
    for (const item of pending) {
      if (item.type === 'event') send(item.name, item.properties)
      else sendException(item.error)
    }
  }

  function start(): Promise<void> {
    if (starting) return starting
    starting = (async () => {
      if (!settings) {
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
      // Past the cap, drop the newest: the events nearest page load matter most.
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

const analytics = createAnalytics({ settings: envAnalyticsSettings() })

export function startAnalytics(): Promise<void> {
  return analytics.start()
}

// For errors caught by framework boundaries, which never reach the global listeners.
export function captureException(error: unknown): void {
  analytics.captureException(error)
}

// Never throws: callers are save/follow/RSVP handlers, where a throw would
// tell the viewer their action failed. Queues until the SDK loads.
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
