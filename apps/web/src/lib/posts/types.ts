import { parseAtUri } from '#/lib/events/parse'

// The post payload and its NSID come from @onandon/events-contracts; the permalink
// below stays here, because only this app's rail renders one.
//
// Likes and reposts used to be in POST_COLLECTION's orbit too, written as the
// viewer's reaction to such a post from the activity card's action row and
// read back as counts off the appview. VEN-1046 removed that row, and with it
// the only caller of every one of those writes and reads — so the rail reads,
// it does not act.
export { POST_COLLECTION } from '@onandon/events-contracts/primitives'
export type { VenuePost } from '@onandon/events-contracts'

// The canonical web permalink for a post, from its at-uri. Derived rather
// than stored beside the uri, so no producer of a VenuePost can hand over a
// uri and an rkey that disagree. Null for a uri that is not a well-formed
// at-uri — parseAuthorFeed refuses those, but this function cannot see who
// built its input.
export function bskyPostUrl(uri: string): string | null {
  const parsed = parseAtUri(uri)
  if (!parsed) return null
  return `https://bsky.app/profile/${encodeURIComponent(parsed.did)}/post/${encodeURIComponent(parsed.rkey)}`
}
