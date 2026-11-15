// PLACEHOLDER_POOL_SIZE drawings, generated one idle slice at a time after
// the first claim and dealt out in claim order, wrapping.
//
// Odd on purpose: a card claims two adjacent slots, so an even pool would
// deal identical pairs every wrap; an odd one shifts the pairing each lap.
export const PLACEHOLDER_POOL_SIZE = 21

type RenderMask = (seed: number) => string | Promise<string>
type Schedule = (task: () => void) => void

// The timeout bounds the deferral: generation starts while cards are
// mounting — the least idle moment — and a backgrounded tab may not run an
// untimed idle callback for minutes.
const idleSchedule: Schedule = (task) => {
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(() => task(), { timeout: 500 })
  } else {
    setTimeout(task, 16)
  }
}

// The drawing code rides this import's lazy chunk rather than every page
// with a card on it.
const lazyRender: RenderMask = async (seed) =>
  (await import('./render')).renderPlaceholder(seed)

export type PlaceholderPool = { claim(): Promise<string | null> }

export function createPlaceholderPool(
  render: RenderMask,
  seed: number,
  schedule: Schedule = idleSchedule,
): PlaceholderPool {
  const resolvers: Array<(url: string | null) => void> = []
  const slots = Array.from(
    { length: PLACEHOLDER_POOL_SIZE },
    (_, i) =>
      new Promise<string | null>((resolve) => {
        resolvers[i] = resolve
      }),
  )
  let started = false
  let cursor = 0

  const generate = async (i: number) => {
    if (i >= PLACEHOLDER_POOL_SIZE) return
    try {
      resolvers[i](await render(seed + i * 7919))
    } catch (error) {
      // One failure (a stale chunk 404ing after a deploy) settles every
      // remaining slot artless rather than stranding claims as promises
      // that can never resolve. No retry: the import would fail the same
      // way per claim for the rest of the session, and a plain card is the
      // designed fallback.
      for (let j = i; j < PLACEHOLDER_POOL_SIZE; j++) resolvers[j](null)
      console.error('placeholder pool stopped', error)
      return
    }
    schedule(() => void generate(i + 1))
  }

  return {
    claim() {
      if (!started) {
        started = true
        schedule(() => void generate(0))
      }
      return slots[cursor++ % PLACEHOLDER_POOL_SIZE]
    },
  }
}

let pool: PlaceholderPool | null = null

/**
 * The next placeholder mask, dealt sequentially, or null when drawing is
 * impossible. The seed is drawn once per pool, not per event, so the same
 * event can wear a different pattern tomorrow.
 */
export function claimPlaceholder(): Promise<string | null> {
  pool ??= createPlaceholderPool(
    lazyRender,
    Math.floor(Math.random() * 2 ** 31),
  )
  return pool.claim()
}
