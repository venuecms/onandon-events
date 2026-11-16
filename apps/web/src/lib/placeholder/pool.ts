// PLACEHOLDER_POOL_SIZE drawings, generated one idle slice at a time after
// the first claim and dealt in order, wrapping. Eight and not more because a
// drawing is a ~390KB string the pool retains for the session (render.ts),
// and a card wears one: eight distinct drawings for ~3MB is the trade the
// dot pitch leaves room for.
export const PLACEHOLDER_POOL_SIZE = 8

type RenderMask = (seed: number, variant: boolean) => string | Promise<string>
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
const lazyRender: RenderMask = async (seed, variant) =>
  (await import('./render')).renderPlaceholder(seed, variant)

// Alternating, so two slots dealt back to back draw from decorrelated fields
// rather than from one seed sequence.
const variantAt = (slot: number) => slot % 2 === 0

export type PlaceholderPool = { claim: () => Promise<string | null> }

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
  let claims = 0

  const generate = async (slot: number) => {
    if (slot >= PLACEHOLDER_POOL_SIZE) return
    try {
      resolvers[slot](await render(seed + slot * 7919, variantAt(slot)))
    } catch (error) {
      // One failure (a stale chunk 404ing after a deploy) settles every
      // remaining slot artless rather than stranding claims as promises
      // that can never resolve. No retry: the import would fail the same
      // way per claim for the rest of the session, and a plain card is the
      // designed fallback.
      for (let m = slot; m < PLACEHOLDER_POOL_SIZE; m++) resolvers[m](null)
      console.error('placeholder pool stopped', error)
      return
    }
    schedule(() => void generate(slot + 1))
  }

  return {
    claim() {
      if (!started) {
        started = true
        schedule(() => void generate(0))
      }
      return slots[claims++ % PLACEHOLDER_POOL_SIZE]
    },
  }
}

let pool: PlaceholderPool | null = null

/**
 * One placeholder mask, or null when drawing is impossible. The seed is
 * drawn once per pool, not per event, so the same event can wear a different
 * pattern tomorrow.
 */
export function claimPlaceholder(): Promise<string | null> {
  pool ??= createPlaceholderPool(
    lazyRender,
    Math.floor(Math.random() * 2 ** 31),
  )
  return pool.claim()
}
