// PLACEHOLDER_POOL_SIZE drawings, generated one idle slice at a time after
// the first claim and dealt as same-orientation pairs, wrapping. Each
// orientation's half is odd on purpose: an even half would deal identical
// pairs every wrap; an odd one shifts the pairing each lap.
const ORIENTATION_POOL_SIZE = 11
export const PLACEHOLDER_POOL_SIZE = ORIENTATION_POOL_SIZE * 2

type RenderMask = (seed: number, vertical: boolean) => string | Promise<string>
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
const lazyRender: RenderMask = async (seed, vertical) =>
  (await import('./render')).renderPlaceholder(seed, vertical)

// The halves interleave — vertical drawings fill the even slots — and claim
// n deals two adjacent slots of the half it alternates onto.
const verticalAt = (slot: number) => slot % 2 === 0
const slotOf = (half: number, k: number) =>
  (k % ORIENTATION_POOL_SIZE) * 2 + half
const pairSlots = (claim: number) => {
  const half = claim % 2
  return [slotOf(half, claim - half), slotOf(half, claim - half + 1)]
}

// Generation walks the slots in claim order, so a card's second plate lands
// one idle slice after its first instead of up to a lap away.
const GENERATION_ORDER: number[] = []
for (let claim = 0; GENERATION_ORDER.length < PLACEHOLDER_POOL_SIZE; claim++) {
  for (const slot of pairSlots(claim)) {
    if (!GENERATION_ORDER.includes(slot)) GENERATION_ORDER.push(slot)
  }
}

export type MaskPair = [Promise<string | null>, Promise<string | null>]

export type PlaceholderPool = { claimPair(): MaskPair }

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

  const generate = async (n: number) => {
    if (n >= PLACEHOLDER_POOL_SIZE) return
    const slot = GENERATION_ORDER[n]
    try {
      resolvers[slot](await render(seed + slot * 7919, verticalAt(slot)))
    } catch (error) {
      // One failure (a stale chunk 404ing after a deploy) settles every
      // remaining slot artless rather than stranding claims as promises
      // that can never resolve. No retry: the import would fail the same
      // way per claim for the rest of the session, and a plain card is the
      // designed fallback.
      for (let m = n; m < PLACEHOLDER_POOL_SIZE; m++) {
        resolvers[GENERATION_ORDER[m]](null)
      }
      console.error('placeholder pool stopped', error)
      return
    }
    schedule(() => void generate(n + 1))
  }

  return {
    claimPair() {
      if (!started) {
        started = true
        schedule(() => void generate(0))
      }
      const [a, b] = pairSlots(claims++)
      return [slots[a], slots[b]]
    },
  }
}

let pool: PlaceholderPool | null = null

/**
 * Two placeholder masks sharing one stripe orientation, or nulls when
 * drawing is impossible. The seed is drawn once per pool, not per event, so
 * the same event can wear a different pattern tomorrow.
 */
export function claimPlaceholderPair(): MaskPair {
  pool ??= createPlaceholderPool(
    lazyRender,
    Math.floor(Math.random() * 2 ** 31),
  )
  return pool.claimPair()
}
