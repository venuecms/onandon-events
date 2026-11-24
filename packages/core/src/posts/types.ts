// The app.bsky collection the social layer touches, and the shape of one of
// the venue account's own posts as the News rail reads it — both from
// @onandon/events-contracts, which is what the API publishes.
//
// Likes and reposts used to be in POST_COLLECTION's orbit too, written as the
// viewer's reaction to such a post from the activity card's action row and
// read back as counts off the appview. VEN-1046 removed that row, and with it
// the only caller of every one of those writes and reads — so the rail reads,
// it does not act.
//
// The permalink the rail cuts from a post's at-uri is not here: nothing in
// this package renders one, so it lives beside the card that does
// (apps/web's lib/posts/types.ts).
export { POST_COLLECTION } from '@onandon/events-contracts/primitives'
export type { VenuePost } from '@onandon/events-contracts'
