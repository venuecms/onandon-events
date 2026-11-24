import { EVENT_IMAGE_BYTES_MAX } from '@onandon-events/contracts/primitives'
import type { EventCover } from '@onandon-events/contracts'

// What a composed cover is published at. A phone camera's 4000px original is
// several megabytes and nothing on this site draws a cover above ~800 CSS px,
// so the picked file is re-encoded rather than sent: at this edge a cover
// lands well inside EVENT_IMAGE_BYTES_MAX, which the compose request has to
// respect — it travels base64 inside a JSON body.
export const COVER_MAX_EDGE = 1600
const COVER_QUALITY = 0.82
const COVER_TYPE = 'image/jpeg'

/** The box an image of this size is drawn into, longest edge capped. */
export function scaledSize(
  width: number,
  height: number,
  maxEdge: number = COVER_MAX_EDGE,
): { width: number; height: number } {
  const longest = Math.max(width, height)
  if (!Number.isFinite(longest) || longest <= 0) return { width: 1, height: 1 }
  if (longest <= maxEdge) {
    return { width: Math.round(width), height: Math.round(height) }
  }
  const scale = maxEdge / longest
  // A panorama's short edge rounds to 0 at any useful cap, and a canvas of
  // zero height encodes to nothing.
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

// btoa takes a binary string, and spreading a megabyte of bytes into one call
// overflows the argument limit. The chunk is a size the engine takes, not a
// meaningful boundary.
const BTOA_CHUNK = 0x8000

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += BTOA_CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + BTOA_CHUNK))
  }
  return btoa(binary)
}

/**
 * Why a picked file could not become a cover. Reasons rather than sentences:
 * the dialog translates them, and this module must not hold copy.
 */
export type CoverFailure = 'unreadable' | 'tooLarge'

export type CoverResult =
  { ok: true; cover: EventCover } | { ok: false; reason: CoverFailure }

/**
 * Re-encode a picked file as the cover a compose request carries.
 *
 * Browser-only: the decode, the canvas and base64 are all the platform's.
 * `scaledSize` and `bytesToBase64` carry what is worth testing on its own.
 */
export async function readCover(file: File): Promise<CoverResult> {
  try {
    return await encodeCover(file)
  } catch {
    // Every step below can fail on a file the browser will not decode — a PDF
    // renamed .jpg, a truncated download — or on a canvas the device cannot
    // allocate, and they are one answer to the viewer: pick another file. The
    // catch is here rather than per step because the caller has nowhere to put
    // a rejection; it reaches the page as an unhandled one.
    return { ok: false, reason: 'unreadable' }
  }
}

async function encodeCover(file: File): Promise<CoverResult> {
  const bitmap = await createImageBitmap(file)
  const size = scaledSize(bitmap.width, bitmap.height)
  const canvas = document.createElement('canvas')
  canvas.width = size.width
  canvas.height = size.height
  const context = canvas.getContext('2d')
  try {
    if (!context) return { ok: false, reason: 'unreadable' }
    // JPEG carries no alpha, so whatever the canvas starts as is what shows
    // through a transparent PNG — and a fresh canvas is transparent black.
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, size.width, size.height)
    context.drawImage(bitmap, 0, 0, size.width, size.height)
  } finally {
    bitmap.close()
  }
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, COVER_TYPE, COVER_QUALITY)
  })
  if (!blob) return { ok: false, reason: 'unreadable' }
  // The re-encode usually lands far below the cap, but a 1600px wall of noise
  // does not compress, and the schema would reject it after the upload had
  // already been typed, picked and waited for.
  if (blob.size > EVENT_IMAGE_BYTES_MAX) {
    return { ok: false, reason: 'tooLarge' }
  }
  return {
    ok: true,
    cover: {
      base64: bytesToBase64(new Uint8Array(await blob.arrayBuffer())),
      mimeType: COVER_TYPE,
      width: size.width,
      height: size.height,
    },
  }
}
