import { parseAtUri } from '#/lib/events/parse'

export { POST_COLLECTION } from '@onandon/events-contracts/primitives'
export type { VenuePost } from '@onandon/events-contracts'

// Derived, not stored, so a uri and an rkey can't disagree.
export function bskyPostUrl(uri: string): string | null {
  const parsed = parseAtUri(uri)
  if (!parsed) return null
  return `https://bsky.app/profile/${encodeURIComponent(parsed.did)}/post/${encodeURIComponent(parsed.rkey)}`
}
