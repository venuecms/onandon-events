// PLACEHOLDER_POOL_SIZE drawings, generated one idle slice at a time after
// the first claim and dealt out in claim order, wrapping.

export const PLACEHOLDER_POOL_SIZE = 20

type RenderMask = (seed: number) => string | Promise<string>
type Schedule = (task: () => void) => void

const idleSchedule: Schedule = (task) => {
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(() => task())
  } else {
    setTimeout(task, 16)
  }
}

// The drawing code rides this import's lazy chunk rather than every page
// with a card on it.
const lazyRender: RenderMask = async (seed) =>
  (await import('./render')).renderPlaceholder(seed)

export type PlaceholderPool = {
  claim(): Promise<string | null>
  readonly dead: boolean
}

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
  let dead = false

  const generate = async (i: number) => {
    if (i >= PLACEHOLDER_POOL_SIZE) return
    try {
      resolvers[i](await render(seed + i * 7919))
    } catch (error) {
      // A render failure (a stale chunk 404ing after a deploy) settles every
      // remaining slot artless rather than stranding claims as promises that
      // can never resolve; `dead` lets the next claim start a fresh pool.
      dead = true
      for (let j = i; j < PLACEHOLDER_POOL_SIZE; j++) resolvers[j](null)
      console.error('placeholder pool stopped', error)
      return
    }
    schedule(() => void generate(i + 1))
  }

  return {
    get dead() {
      return dead
    },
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
  if (!pool || pool.dead) {
    pool = createPlaceholderPool(
      lazyRender,
      Math.floor(Math.random() * 2 ** 31),
    )
  }
  return pool.claim()
}
