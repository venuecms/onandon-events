import { describe, expect, it } from 'vitest'
import { captureScale, isOpaqueColor, pointInShot } from './capture'

describe('captureScale', () => {
  it('captures retina at retina', () => {
    expect(captureScale(2)).toBe(2)
  })

  it('never captures below 1:1', () => {
    expect(captureScale(1)).toBe(1)
    expect(captureScale(0.75)).toBe(1)
  })

  it('caps a dense phone screen at 2x', () => {
    expect(captureScale(3)).toBe(2)
    expect(captureScale(4)).toBe(2)
  })

  it('treats a missing devicePixelRatio as 1:1', () => {
    expect(captureScale(Number.NaN)).toBe(1)
    expect(captureScale(0)).toBe(1)
  })
})

describe('isOpaqueColor', () => {
  it('accepts a colour that paints', () => {
    for (const color of [
      'rgb(250, 250, 250)',
      '#fafafa',
      'black',
      'rgba(20, 20, 18, 1)',
      'hsl(0 0% 98%)',
      'rgba(0, 0, 0, 0.5)',
      'rgb(0 0 0 / 50%)',
    ]) {
      expect(isOpaqueColor(color)).toBe(true)
    }
  })

  it('does not mistake black for transparent', () => {
    expect(isOpaqueColor('rgb(0, 0, 0)')).toBe(true)
    expect(isOpaqueColor('hsl(0, 0%, 0%)')).toBe(true)
  })

  it('rejects a colour that does not', () => {
    for (const color of [
      '',
      '   ',
      'transparent',
      'none',
      'rgba(0, 0, 0, 0)',
      'rgba(255,255,255,0)',
      'hsla(0, 0%, 0%, 0.0)',
      'rgb(0 0 0 / 0)',
      'rgb(0 0 0 / 0%)',
    ]) {
      expect(isOpaqueColor(color)).toBe(false)
    }
  })
})

describe('pointInShot', () => {
  const SHOT = { width: 1200, height: 800 }

  it('maps a click to the pixel under it', () => {
    const rect = { left: 0, top: 0, width: 1200, height: 800 }
    expect(pointInShot(rect, SHOT, 600, 400)).toEqual({ x: 600, y: 400 })
  })

  it('takes the overlay offset off', () => {
    const rect = { left: 40, top: 20, width: 1200, height: 800 }
    expect(pointInShot(rect, SHOT, 640, 420)).toEqual({ x: 600, y: 400 })
  })

  it('rescales a click after the window was resized', () => {
    const rect = { left: 0, top: 0, width: 600, height: 400 }
    expect(pointInShot(rect, SHOT, 300, 200)).toEqual({ x: 600, y: 400 })
    expect(pointInShot(rect, SHOT, 0, 0)).toEqual({ x: 0, y: 0 })
    expect(pointInShot(rect, SHOT, 600, 400)).toEqual({ x: 1200, y: 800 })
  })

  it('answers the origin for a canvas with no size to divide by', () => {
    expect(pointInShot({ left: 0, top: 0, width: 0, height: 0 }, SHOT, 9, 9)) //
      .toEqual({ x: 0, y: 0 })
  })
})
