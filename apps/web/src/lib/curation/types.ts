// Saving an event writes the community bookmark lexicon (subject = the
// event's at:// URI), so saves made here are readable by any other bookmark
// client. Following a venue has no community lexicon yet, so it lives in our
// own namespace with the venue's DID as subject.
export type {
  BookmarkRecord,
  ClaimedVenue,
  EarlierFeedPayload,
  EarlierInput,
  FeedEvent,
  FeedPayload,
  FeedReason,
  FollowInput,
  FollowRecord,
  ForYouPayload,
  SaveInput,
  SavedPayload,
} from '@onandon/events-contracts'

export {
  BOOKMARK_COLLECTION,
  FOLLOW_COLLECTION,
} from '@onandon/events-contracts/primitives'
