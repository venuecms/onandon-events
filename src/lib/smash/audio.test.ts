import { describe, expect, it } from 'vitest'
import { canPlayAudio, fillNoise, makeDistortionCurve } from './audio'

describe('makeDistortionCurve', () => {
  it('maps the whole sample range', () => {
    const curve = makeDistortionCurve(100, 512)
    expect(curve).toHaveLength(512)
    expect(curve[0]).toBeCloseTo(-1, 10)
    expect(curve[511]).toBeCloseTo(1, 10)
  })

  // A WaveShaper reads the curve as a lookup table over -1..1. A value
  // outside that range would clip hard, and an asymmetric curve adds the even
  // harmonics that make distortion sound like a fault rather than a pedal.
  it('stays in range and stays odd-symmetric', () => {
    const curve = makeDistortionCurve(160, 1024)
    for (const value of curve) {
      expect(Math.abs(value)).toBeLessThanOrEqual(1)
    }
    for (let i = 0; i < 1024; i++) {
      expect(curve[i]).toBeCloseTo(-curve[1023 - i], 10)
    }
  })

  it('never folds back on itself', () => {
    const curve = makeDistortionCurve(160, 256)
    for (let i = 1; i < curve.length; i++) {
      expect(curve[i]).toBeGreaterThan(curve[i - 1])
    }
  })

  it('is a straight wire at zero', () => {
    const curve = makeDistortionCurve(0, 101)
    expect(curve[50]).toBeCloseTo(0, 10)
    expect(curve[75]).toBeCloseTo(0.5, 10)
  })

  it('lifts a quiet sample harder the more drive it is given', () => {
    const quiet = (amount: number) => makeDistortionCurve(amount, 101)[63]
    expect(quiet(40)).toBeGreaterThan(quiet(0))
    expect(quiet(160)).toBeGreaterThan(quiet(40))
  })
})

describe('fillNoise', () => {
  it('fills the channel with samples across the full range', () => {
    const channel = fillNoise(new Float32Array(4096))
    expect(Math.min(...channel)).toBeLessThan(-0.9)
    expect(Math.max(...channel)).toBeGreaterThan(0.9)
    for (const sample of channel) {
      expect(sample).toBeGreaterThanOrEqual(-1)
      expect(sample).toBeLessThan(1)
    }
  })

  // Noise with a DC offset in it would push the drums off centre and eat
  // headroom the limiter needs for the guitars.
  it('is centred on silence', () => {
    const channel = fillNoise(new Float32Array(1 << 16))
    const mean = channel.reduce((sum, s) => sum + s, 0) / channel.length
    expect(Math.abs(mean)).toBeLessThan(0.02)
  })

  it('returns the channel it filled', () => {
    const channel = new Float32Array(8)
    expect(fillNoise(channel, () => 0.5)).toBe(channel)
    expect([...channel]).toEqual(Array(8).fill(0))
  })
})

describe('canPlayAudio', () => {
  // The suite runs in node, which has no AudioContext — the same answer the
  // band needs from a browser that doesn't either.
  it('says no when the browser has no Web Audio', () => {
    expect(canPlayAudio()).toBe(false)
  })
})
