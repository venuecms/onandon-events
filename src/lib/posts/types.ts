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
// it (VEN-1075): what the card prints, plus the permalink parts. Counts and
// embeds deliberately stay on the appview — the rail reads, it does not act
// (see the VEN-1046 note above).
export type VenuePost = {
  uri: string
  rkey: string
  text: string
  createdAt: string
}

// The canonical web permalink for a post. bsky.app resolves it for any DID
// the network knows, which is the same resolvability bar the appview feed
// the post came from already met.
export function bskyPostUrl(did: string, rkey: string): string {
  return `https://bsky.app/profile/${encodeURIComponent(did)}/post/${encodeURIComponent(rkey)}`
}
