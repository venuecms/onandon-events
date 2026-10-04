import { isValidHandle } from '@atproto/syntax'
import { isDid } from '#/lib/url'

/**
 * Normalize what a user typed into the sign-in form to something
 * `OAuthClient.authorize` accepts: a handle or a DID.
 *
 * Returns `null` when the input is neither.
 */
export function normalizeLoginInput(raw: string): string | null {
  const trimmed = raw.trim()
  if (trimmed === '') return null

  // DIDs are case-sensitive after the method prefix — pass through
  // untouched, but only in the one DID shape the app trusts everywhere
  // (isDid), so malformed input fails here as 'invalid-handle' instead of
  // surfacing from authorize() as a generic resolve failure.
  if (trimmed.startsWith('did:')) {
    return isDid(trimmed) ? trimmed : null
  }

  const handle = (
    trimmed.startsWith('@') ? trimmed.slice(1) : trimmed
  ).toLowerCase()
  return isValidHandle(handle) ? handle : null
}
