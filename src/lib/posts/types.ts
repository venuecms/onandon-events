// app.bsky collections the social layer touches. Posts are ingested (a post
// whose embed quotes an indexed event is activity news — VEN-867 treats
// invites as exactly these posts, since no distinct invite lexicon has
// network adoption); likes and reposts are only ever written, as the
// viewer's reaction to such a post, and their counts are read back from the
// appview rather than indexed here.
export const POST_COLLECTION = 'app.bsky.feed.post'
export const LIKE_COLLECTION = 'app.bsky.feed.like'
export const REPOST_COLLECTION = 'app.bsky.feed.repost'

export const POST_ACTIONS = ['like', 'repost'] as const
export type PostAction = (typeof POST_ACTIONS)[number]

export const POST_ACTION_COLLECTIONS: Record<PostAction, string> = {
  like: LIKE_COLLECTION,
  repost: REPOST_COLLECTION,
}

// Canonical web permalink for a post — the comment affordance links out to
// the conversation on bsky.app instead of rebuilding a thread view here.
export function bskyPostUrl(did: string, rkey: string): string {
  return `https://bsky.app/profile/${encodeURIComponent(did)}/post/${encodeURIComponent(rkey)}`
}
