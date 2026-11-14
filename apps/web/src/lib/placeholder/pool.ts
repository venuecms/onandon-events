// The placeholder pool (VEN-1121): twenty drawings generated in the
// background after the first imageless card asks for one, then dealt out in
// mount order — card 21 gets drawing 1 again. One drawing per idle slice, so
// a feed of imageless cards never blocks the main thread on twenty canvases.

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

// The noise and canvas code ride this import's lazy chunk rather than every
// page with a card on it: nothing loads until a coverless card mounts.
const lazyRender: RenderMask = async (seed) =>
  (await import('./render')).renderPlaceholder(seed)

export type PlaceholderPool = { claim(): Promise<string> }

export function createPlaceholderPool(
  render: RenderMask,
  seed: number,
  schedule: Schedule = idleSchedule,
): PlaceholderPool {
  const resolvers: Array<(url: string) => void> = []
  const slots = Array.from(
    { length: PLACEHOLDER_POOL_SIZE },
    (_, i) =>
      new Promise<string>((resolve) => {
        resolvers[i] = resolve
      }),
  )
  let started = false
  let cursor = 0

  const generate = (i: number) => {
    if (i >= PLACEHOLDER_POOL_SIZE) return
    Promise.resolve()
      .then(() => render(seed + i * 7919))
      .then((url) => {
        resolvers[i](url)
        schedule(() => generate(i + 1))
      })
      .catch((error: unknown) => {
        // No 2d canvas, no placeholders: the unresolved slots leave every
        // card on its plain surface, which is what the feature degrades to.
        console.error('placeholder pool stopped', error)
      })
  }

  return {
    claim() {
      if (!started) {
        started = true
        schedule(() => generate(0))
      }
      return slots[cursor++ % PLACEHOLDER_POOL_SIZE]
    },
  }
}

let pool: PlaceholderPool | null = null

/**
 * The next placeholder mask, assigned sequentially. Fresh drawings every
 * page load: the seed is drawn once per pool, not per event, so the same
 * event can wear a different pattern tomorrow.
 */
export function claimPlaceholder(): Promise<string> {
  pool ??= createPlaceholderPool(
    lazyRender,
    Math.floor(Math.random() * 2 ** 31),
  )
  return pool.claim()
}
