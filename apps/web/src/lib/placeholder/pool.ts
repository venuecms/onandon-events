// Eight: each drawing is a ~390KB string retained for the session (render.ts).
export const PLACEHOLDER_POOL_SIZE = 8

type RenderMask = (seed: number, variant: boolean) => string | Promise<string>
type Schedule = (task: () => void) => void

// A backgrounded tab may not run an untimed idle callback for minutes.
const idleSchedule: Schedule = (task) => {
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(() => task(), { timeout: 500 })
  } else {
    setTimeout(task, 16)
  }
}

const lazyRender: RenderMask = async (seed, variant) =>
  (await import('./render')).renderPlaceholder(seed, variant)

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
      // One failure (a stale chunk 404ing after a deploy) settles every remaining
      // slot artless rather than leaving claims that never resolve.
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

/** Null when drawing is impossible. Seeded per pool, not per event. */
export function claimPlaceholder(): Promise<string | null> {
  pool ??= createPlaceholderPool(
    lazyRender,
    Math.floor(Math.random() * 2 ** 31),
  )
  return pool.claim()
}
