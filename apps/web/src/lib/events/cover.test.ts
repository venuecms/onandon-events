import { describe, expect, it } from 'vitest'
import { base64Bytes, isBase64 } from '@onandon/events-contracts/primitives'
import { bytesToBase64, COVER_MAX_EDGE, scaledSize } from './cover'

describe('scaledSize', () => {
  it('leaves an image already inside the cap alone', () => {
    expect(scaledSize(800, 600)).toEqual({ width: 800, height: 600 })
  })

  it('caps the longest edge whichever one it is', () => {
    expect(scaledSize(4000, 3000)).toEqual({
      width: COVER_MAX_EDGE,
      height: 1200,
    })
    expect(scaledSize(3000, 4000)).toEqual({
      width: 1200,
      height: COVER_MAX_EDGE,
    })
  })

  // A canvas of zero height encodes to nothing, so the short edge of a
  // panorama has to survive the rounding.
  it('keeps a pixel of the short edge of an extreme panorama', () => {
    expect(scaledSize(20000, 3)).toEqual({ width: COVER_MAX_EDGE, height: 1 })
  })

  it('answers a usable box for a bitmap with no size', () => {
    expect(scaledSize(0, 0)).toEqual({ width: 1, height: 1 })
  })
})

describe('bytesToBase64', () => {
  it('encodes what the contract decodes', () => {
    expect(bytesToBase64(Uint8Array.from([1, 2, 3, 4]))).toBe('AQIDBA==')
  })

  it('encodes every padding length as the schema accepts it', () => {
    for (const length of [1, 2, 3, 4, 5]) {
      const encoded = bytesToBase64(new Uint8Array(length).fill(255))
      expect({
        length,
        base64: isBase64(encoded),
        bytes: base64Bytes(encoded),
      }).toEqual({ length, base64: true, bytes: length })
    }
  })

  // One btoa call per megabyte would overflow the argument limit, so the
  // encoder chunks — and a chunk boundary must not change the output.
  it('encodes past its own chunk boundary', () => {
    const bytes = Uint8Array.from({ length: 0x8000 * 2 + 7 }, (_, i) => i % 251)
    const encoded = bytesToBase64(bytes)
    expect({ base64: isBase64(encoded), bytes: base64Bytes(encoded) }).toEqual({
      base64: true,
      bytes: bytes.length,
    })
    expect(Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))).toEqual(
      bytes,
    )
  })
})
