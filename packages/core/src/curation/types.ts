// Saving an event writes the community bookmark lexicon (subject = the
// event's at:// URI), so saves made here are readable by any other bookmark
// client. Following a venue has no community lexicon yet, so it lives in our
// own namespace with the venue's DID as subject.
//
// Both NSIDs and both record shapes come from @onandon/events-contracts, which is
// what the API publishes.
export {
  BOOKMARK_COLLECTION,
  FOLLOW_COLLECTION,
} from '@onandon/events-contracts/primitives'

export type { BookmarkRecord, FollowRecord } from '@onandon/events-contracts'
