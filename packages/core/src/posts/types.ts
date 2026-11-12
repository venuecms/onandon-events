import { parseAtUri } from '../events/parse.ts'

// The app.bsky collection the social layer touches. A post whose embed
// quotes an indexed event is activity news — VEN-867 treats invites as
// exactly these posts, since no distinct invite lexicon has network
// adoption.
//
// Likes and reposts used to be here too, written as the viewer's reaction to
// such a post from the activity card's action row and read back as counts off
// the appview. VEN-1046 removed that row, and with it the only caller of
// every one of those writes and reads.
export const POST_COLLECTION = 'app.bsky.feed.post'

// One of the venue account's own posts, as the venue page's News rail shows
// it (VEN-1075): what the card prints, plus the at-uri the permalink is cut
// from. Counts and embeds deliberately stay on the appview — the rail
// reads, it does not act (see the VEN-1046 note above).
export type VenuePost = {
  uri: string
  text: string
  createdAt: string
}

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
