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
