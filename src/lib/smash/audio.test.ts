import { describe, expect, it } from 'vitest'
import {
  BASS_DISTORTION,
  BASS_DRIVE,
  CYMBAL_PARTIALS,
  DISTORTION,
  GUITAR_DRIVE,
  MASTER_GAIN,
  canPlayAudio,
  fillNoise,
  makeDistortionCurve,
} from './audio'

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

// VEN-1073 asked for more distorted, which is two settings and not one: how
// steep the curve is, and how hard it is hit.
describe('the tone it ships with', () => {
  it('ruins a quiet sample, which is what more distorted means', () => {
    // x = +0.02, a fiftieth of full scale, comes out above nine tenths of it.
    // At the 160 this shipped with it came out around three quarters.
    const curve = makeDistortionCurve(DISTORTION, 1001)
    expect(curve[510]).toBeCloseTo(
      ((1 + DISTORTION) * 0.02) / (1 + DISTORTION * 0.02),
      6,
    )
    expect(curve[510]).toBeGreaterThan(0.9)
    expect(makeDistortionCurve(160, 1001)[510]).toBeLessThan(0.8)
  })

  it('hits the curve harder than unity, or the steepness is wasted', () => {
    expect(GUITAR_DRIVE).toBeGreaterThan(1)
    expect(BASS_DRIVE).toBeGreaterThan(1)
  })

  // The bass is the only thing left holding the pitch together once the
  // guitars are this far gone, so it gets grit and not ruin.
  it('fuzzes the bass less than the guitar', () => {
    expect(BASS_DISTORTION).toBeGreaterThan(0)
    expect(BASS_DISTORTION).toBeLessThan(DISTORTION)
    expect(BASS_DRIVE).toBeLessThan(GUITAR_DRIVE)
  })

  // A clipper holds its output near full scale instead of following the
  // envelope down, so the same master gain that suited the old mix would
  // leave this one on the limiter for most of every bar.
  it('leaves headroom for a mix that is always near full scale', () => {
    expect(MASTER_GAIN).toBeGreaterThan(0)
    expect(MASTER_GAIN).toBeLessThan(0.22)
  })
})

// A cymbal is a lump of metal with no fundamental: struck, it rings in
// partials that belong to no harmonic series. Six squares at these ratios is
// how every drum machine has faked that, and getting the ratios wrong is the
// difference between metal and an organ chord.
describe('the cymbal partials', () => {
  it('rings enough partials to read as metal', () => {
    expect(CYMBAL_PARTIALS.length).toBeGreaterThanOrEqual(6)
    for (const partial of CYMBAL_PARTIALS) {
      expect(partial).toBeGreaterThan(0)
    }
  })

  it('shares no simple interval with itself, which is what inharmonic means', () => {
    for (const low of CYMBAL_PARTIALS) {
      for (const high of CYMBAL_PARTIALS) {
        if (high <= low) continue
        const ratio = high / low
        for (let n = 2; n <= 8; n++) {
          expect(Math.abs(ratio - n)).toBeGreaterThan(0.05)
        }
      }
    }
  })

  // One near-unison pair is deliberate: two partials a few Hz apart beat
  // against each other, and that shimmer is the tail of a real crash.
  it('keeps one pair close enough to beat', () => {
    const sorted = [...CYMBAL_PARTIALS].sort((a, b) => a - b)
    const gaps = sorted.slice(1).map((partial, i) => partial / sorted[i])
    expect(Math.min(...gaps)).toBeLessThan(1.1)
    expect(Math.min(...gaps)).toBeGreaterThan(1)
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
