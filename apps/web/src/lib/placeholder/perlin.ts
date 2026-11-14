// Seeded randomness for the generative placeholders: every drawing has to be
// reproducible from its seed, so nothing here touches Math.random.

/** mulberry32 — a tiny seeded PRNG returning floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const DIAG = Math.SQRT1_2
const GRADIENTS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [DIAG, DIAG],
  [-DIAG, DIAG],
  [DIAG, -DIAG],
  [-DIAG, -DIAG],
]

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/**
 * Classic 2D Perlin noise over a seeded permutation table. Returns a smooth
 * field bounded by ±√2/2 (unit gradients); same seed, same field.
 */
export function createPerlin2(seed: number): (x: number, y: number) => number {
  const rng = mulberry32(seed)
  const perm = new Uint8Array(512)
  const source = Array.from({ length: 256 }, (_, i) => i)
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[source[i], source[j]] = [source[j], source[i]]
  }
  for (let i = 0; i < 512; i++) perm[i] = source[i & 255]

  const grad = (hash: number, x: number, y: number) => {
    const [gx, gy] = GRADIENTS[hash & 7]
    return gx * x + gy * y
  }

  return (x, y) => {
    const X = Math.floor(x) & 255
    const Y = Math.floor(y) & 255
    const fx = x - Math.floor(x)
    const fy = y - Math.floor(y)
    const u = fade(fx)
    const v = fade(fy)
    const aa = perm[perm[X] + Y]
    const ab = perm[perm[X] + Y + 1]
    const ba = perm[perm[X + 1] + Y]
    const bb = perm[perm[X + 1] + Y + 1]
    return lerp(
      lerp(grad(aa, fx, fy), grad(ba, fx - 1, fy), u),
      lerp(grad(ab, fx, fy - 1), grad(bb, fx - 1, fy - 1), u),
      v,
    )
  }
}
