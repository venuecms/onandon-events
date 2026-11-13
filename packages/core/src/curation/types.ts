// Saving an event writes the community bookmark lexicon (subject = the
// event's at:// URI), so saves made here are readable by any other bookmark
// client. Following a venue has no community lexicon yet, so it lives in our
// own namespace with the venue's DID as subject.
export const BOOKMARK_COLLECTION = 'community.lexicon.bookmarks.bookmark'
export const FOLLOW_COLLECTION = 'events.atoll.graph.follow'

export type BookmarkRecord = {
  $type: typeof BOOKMARK_COLLECTION
  subject: string
  createdAt: string
}

export type FollowRecord = {
  $type: typeof FOLLOW_COLLECTION
  subject: string
  createdAt: string
}
