import { isValidHandle } from '@atproto/syntax'
import { isDid } from '../url.ts'

/** A handle or DID `OAuthClient.authorize` accepts, or `null`. */
export function normalizeLoginInput(raw: string): string | null {
  const trimmed = raw.trim()
  if (trimmed === '') return null

  // DIDs are case-sensitive after the method; malformed ones fail here as
  // 'invalid-handle' rather than as a generic resolve failure.
  if (trimmed.startsWith('did:')) {
    return isDid(trimmed) ? trimmed : null
  }

  const handle = (
    trimmed.startsWith('@') ? trimmed.slice(1) : trimmed
  ).toLowerCase()
  return isValidHandle(handle) ? handle : null
}
