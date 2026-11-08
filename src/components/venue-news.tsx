import { useQuery } from '@tanstack/react-query'
import { formatTimeAgo } from '#/lib/display'
import { COLUMN_TITLE } from '#/lib/layout'
import { bskyPostUrl } from '#/lib/posts/types'
import { venueNewsQuery } from '#/lib/venues/queries'
import type { VenuePost } from '#/lib/posts/types'

// The venue page's News rail (VEN-1075): the venue account's own Bluesky
// posts, newest first, per the App View v0 Location Page frame. Fetches for
// itself after mount rather than riding the route loader — this is the one
// loader that still awaits (it decides whether the page is a venue at all),
// and an appview read with a 4s worst case must not stand between the click
// and the page.
//
// Nothing on a card is interactive but the permalink. The frame draws a
// like/repost action row under each post, but that row went out of the
// activity cards in VEN-1046 along with every write and count read behind
// it, and resurrecting it here would reopen exactly what that removal
// retired — so the card links out to the conversation instead.
export function VenueNews({
  did,
  name,
  avatar,
}: {
  did: string
  name: string
  avatar?: string
}) {
  const { data, isPending } = useQuery(venueNewsQuery(did))
  return (
    <VenueNewsPanel
      did={did}
      name={name}
      avatar={avatar}
      posts={data?.posts ?? []}
      degraded={data?.degraded ?? false}
      pending={isPending}
    />
  )
}

// The render half, split from the fetch so it can be exercised without a
// query client (the same seam ActivityFeed offers its columns).
export function VenueNewsPanel({
  did,
  name,
  avatar,
  posts,
  degraded,
  pending,
  now = new Date(),
}: {
  did: string
  name: string
  avatar?: string
  posts: VenuePost[]
  degraded: boolean
  pending: boolean
  // The clock the relative timestamps read from — injectable so a test's
  // output does not depend on when it runs.
  now?: Date
}) {
  return (
    <section aria-label="News" className="flex flex-col gap-4">
      <h2 className={COLUMN_TITLE}>News</h2>
      {degraded ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          <p>News couldn’t be loaded right now.</p>
          <p className="mt-1">Refresh to try again.</p>
        </div>
      ) : pending ? (
        // Ahead of the empty state while the read is in flight, for the same
        // reason as the activity column: "no posts" is a claim the page
        // cannot make yet.
        <p className="px-1 text-sm text-muted-foreground">Loading news…</p>
      ) : posts.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          <p>No posts yet.</p>
          <p className="mt-1">
            When {name} posts on Bluesky, it shows up here.
          </p>
        </div>
      ) : (
        <ol className="flex flex-col gap-5">
          {posts.map((post) => (
            <VenueNewsItem
              key={post.uri}
              post={post}
              did={did}
              name={name}
              avatar={avatar}
              now={now}
            />
          ))}
        </ol>
      )}
    </section>
  )
}

function VenueNewsItem({
  post,
  did,
  name,
  avatar,
  now,
}: {
  post: VenuePost
  did: string
  name: string
  avatar?: string
  now: Date
}) {
  return (
    <li className="relative isolate flex flex-col gap-3 rounded-[2px] bg-foreground/5 p-4">
      {/* The activity cards' panel veil, at the same weight — see the note
          on the matching layer in activity-feed.tsx. */}
      <div
        aria-hidden
        className="riso-grain absolute inset-0 -z-10 rounded-[2px] opacity-18"
      />
      <div className="flex items-center gap-3">
        {avatar ? (
          <img
            src={avatar}
            alt=""
            width={32}
            height={32}
            decoding="async"
            className="size-8 shrink-0 rounded-full border border-surface object-cover"
          />
        ) : null}
        <p className="min-w-0 flex-1 font-display text-base leading-[normal] font-bold wrap-anywhere">
          {name}
        </p>
        {/* The timestamp is the card's one anchor, stretched over the whole
            card the way the event card stretches its title link — the text
            around it stays selectable siblings. parseAuthorFeed already
            refused any createdAt this cannot read, so the label never comes
            back null here. */}
        <a
          href={bskyPostUrl(did, post.rkey)}
          target="_blank"
          rel="noreferrer"
          className="shrink-0 text-xs tracking-[0.08em] uppercase text-muted-foreground after:absolute after:inset-0 after:content-['']"
        >
          {formatTimeAgo(post.createdAt, now)}
          <span className="sr-only"> — view post on Bluesky</span>
        </a>
      </div>
      {/* The venue's own words, so a pasted URL is one unbreakable token
          (see the activity card's quote line). */}
      <p className="text-sm wrap-anywhere">{post.text}</p>
    </li>
  )
}
