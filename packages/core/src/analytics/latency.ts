import { getPostHogServerClient } from './server.ts'

// Legs run concurrently, so spans overlap: only `totalMs` is wall clock.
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
        // Recorded before rethrowing: a slow failing leg is the one most worth seeing.
        record(name, began, true)
        throw error
      }
    },
    spans: () => [...spans],
    totalMs: () => now() - startedAt,
  }
}

// Flat sibling columns, since PostHog breaks down by one property at a time.
export function spanProperties(
  spans: readonly Span[],
): Record<string, number | boolean> {
  const properties: Record<string, number | boolean> = {}
  for (const span of spans) {
    properties[`${span.name}_ms`] = Math.round(span.ms)
    // Otherwise a fast failure improves the average every time the PDS breaks.
    if (span.failed) properties[`${span.name}_failed`] = true
  }
  return properties
}

// Anonymous on purpose: the viewer DID here would rebuild the per-person
// record the cookieless analytics posture avoids.
const SERVER_DISTINCT_ID = 'server'

export type LatencySink = Pick<
  NonNullable<ReturnType<typeof getPostHogServerClient>>,
  'capture'
>

// Fire and forget: awaiting the flush would bill the round trip to the request
// being measured.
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
