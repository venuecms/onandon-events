import { getPostHogServerClient } from './server.ts'

// Request-scoped latency for the viewer-scoped feed reads, which fan out to
// the viewer's PDS, the appview, redis and Postgres at once. Those legs run
// concurrently, so the spans overlap by design: a span answers "what did this
// leg cost", and only `totalMs` is the request's wall clock. The gap between
// the slowest span and the total is the serial work around the gather.
export type Span = { name: string; ms: number; failed: boolean }

export type Timings = {
  track: <T>(name: string, work: Promise<T>) => Promise<T>
  spans: () => Span[]
  totalMs: () => number
}

export function createTimings(now: () => number = Date.now): Timings {
  const startedAt = now()
  const spans: Span[] = []
  const record = (name: string, began: number, failed: boolean) => {
    spans.push({ name, ms: now() - began, failed })
  }
  return {
    track: async <T>(name: string, work: Promise<T>): Promise<T> => {
      const began = now()
      try {
        const value = await work
        record(name, began, false)
        return value
      } catch (error) {
        // Recorded before it is rethrown: a leg that fails slowly is the shape
        // most worth seeing, and leaving it out reads as a leg that never ran.
        record(name, began, true)
        throw error
      }
    },
    spans: () => [...spans],
    totalMs: () => now() - startedAt,
  }
}

// PostHog charts one property at a time, so spans become sibling columns
// rather than a nested object no insight can break down by.
export function spanProperties(
  spans: readonly Span[],
): Record<string, number | boolean> {
  const properties: Record<string, number | boolean> = {}
  for (const span of spans) {
    properties[`${span.name}_ms`] = Math.round(span.ms)
    // Without this a leg that threw in 3ms is indistinguishable from a fast
    // one, and the average improves every time the PDS breaks.
    if (span.failed) properties[`${span.name}_failed`] = true
  }
  return properties
}

// Captures are anonymous: the client is configured for cookieless, profile-free
// analytics (lib/analytics/config.ts), and sending the viewer DID as the
// distinct id here would rebuild exactly the per-person record that posture
// avoids. `$process_person_profile` is how posthog is told so.
const SERVER_DISTINCT_ID = 'server'

export type LatencySink = Pick<
  NonNullable<ReturnType<typeof getPostHogServerClient>>,
  'capture'
>

// Fire and forget. The server client is built with `flushAt: 1` and no flush
// interval, so this starts the POST immediately, and awaiting its flush would
// bill the round trip to the very request being measured. A dropped sample
// costs less than that; exceptions, which must not be dropped, still flush in
// apps/web/src/start.ts.
export function captureServerLatency(
  event: string,
  properties: Record<string, number | boolean | string>,
  client: LatencySink | null = getPostHogServerClient(),
): void {
  if (!client) return
  try {
    client.capture({
      distinctId: SERVER_DISTINCT_ID,
      event,
      properties: { ...properties, $process_person_profile: false },
    })
  } catch (error) {
    console.error('[latency] capture failed', error)
  }
}
