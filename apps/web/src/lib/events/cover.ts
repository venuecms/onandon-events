import { EVENT_IMAGE_BYTES_MAX } from '@onandon/events-contracts/primitives'
import type { EventCover } from '@onandon/events-contracts'

// The cover travels base64 in the compose JSON body and must fit EVENT_IMAGE_BYTES_MAX.
export const COVER_MAX_EDGE = 1600
const COVER_QUALITY = 0.82
const COVER_TYPE = 'image/jpeg'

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
  // A canvas of zero height encodes to nothing.
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

// Spreading a megabyte into one btoa call overflows the argument limit.
const BTOA_CHUNK = 0x8000

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += BTOA_CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + BTOA_CHUNK))
  }
  return btoa(binary)
}

/** Reasons, not sentences: the dialog translates them. */
export type CoverFailure = 'unreadable' | 'tooLarge'

export type CoverResult =
  { ok: true; cover: EventCover } | { ok: false; reason: CoverFailure }

export async function readCover(file: File): Promise<CoverResult> {
  try {
    return await encodeCover(file)
  } catch {
    // Caught here: the caller has nowhere to put a rejection.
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
    // JPEG has no alpha; a fresh canvas is transparent black.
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
  // Incompressible input can still exceed the cap.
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
