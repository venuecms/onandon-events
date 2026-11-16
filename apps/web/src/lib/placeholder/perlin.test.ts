import { describe, expect, it } from 'vitest'
import { createPerlin2, mulberry32 } from './perlin'

describe('mulberry32', () => {
  it('replays the same sequence for the same seed', () => {
    const a = mulberry32(1121)
    const b = mulberry32(1121)
    for (let i = 0; i < 100; i++) expect(a()).toBe(b())
  })

  it('stays in [0, 1) and actually varies', () => {
    const rng = mulberry32(7)
    const values = Array.from({ length: 1000 }, rng)
    for (const v of values) {
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThan(1)
    }
    expect(new Set(values.map((v) => v.toFixed(6))).size).toBeGreaterThan(900)
  })

  it('diverges across seeds', () => {
    const a = Array.from({ length: 10 }, mulberry32(1))
    const b = Array.from({ length: 10 }, mulberry32(2))
    expect(a).not.toEqual(b)
  })
})

describe('createPerlin2', () => {
  it('is deterministic per seed', () => {
    const a = createPerlin2(42)
    const b = createPerlin2(42)
    for (let i = 0; i < 50; i++) {
      const x = i * 0.73
      const y = i * 1.31
      expect(a(x, y)).toBe(b(x, y))
    }
  })

  it('draws a different field from a different seed', () => {
    const a = createPerlin2(42)
    const b = createPerlin2(43)
    const samples = Array.from({ length: 20 }, (_, i) => [i * 0.61, i * 0.37])
    expect(samples.map(([x, y]) => a(x, y))).not.toEqual(
      samples.map(([x, y]) => b(x, y)),
    )
  })

  it('stays bounded in [-1, 1]', () => {
    const noise = createPerlin2(9)
    for (let i = 0; i < 2000; i++) {
      const v = noise(i * 0.137, i * 0.291)
      expect(v).toBeGreaterThanOrEqual(-1)
      expect(v).toBeLessThanOrEqual(1)
    }
  })

  it('is zero on the lattice and smooth off it', () => {
    const noise = createPerlin2(5)
    // Classic Perlin: every integer corner has value 0 by construction.
    expect(noise(3, 7)).toBe(0)
    // Smoothness is the property the cloud field depends on: a small step
    // cannot jump the field. The fade curve bounds a 0.01 step under 0.05.
    for (let i = 0; i < 500; i++) {
      const x = i * 0.173 + 0.005
      const y = i * 0.089 + 0.005
      expect(Math.abs(noise(x + 0.01, y) - noise(x, y))).toBeLessThan(0.05)
    }
  })
})
