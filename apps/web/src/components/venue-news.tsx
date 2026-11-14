import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Avatar, AvatarFallback, AvatarImage } from '#/components/ui/avatar'
import { formatTimeAgo } from '#/lib/display'
import { useLocale, useTranslate } from '#/lib/i18n/context'
import { COLUMN_TITLE } from '#/lib/layout'
import { bskyPostUrl } from '#/lib/posts/types'
import { venueNewsQuery } from '#/lib/venues/queries'
import type { VenuePost } from '#/lib/posts/types'

// The venue page's News rail (VEN-1075): the venue account's own Bluesky
// posts, newest first, per the App View v0 Location Page frame. The route's
// loader primes this query without awaiting it (see venues.$did.tsx) — this
// is the one loader that still awaits its other reads, and an appview fetch
// with a 4s worst case must not stand between the click and the page.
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
  const { data, isPending, isError } = useQuery(venueNewsQuery(did))
  return (
    <VenueNewsPanel
      name={name}
      avatar={avatar}
      posts={data?.posts ?? []}
      // A failed RPC — offline viewer, mid-rollout deploy — must read as
      // degraded too: with `data` undefined the empty state would otherwise
      // assert the venue's silence off a read that never happened.
      degraded={data?.degraded ?? isError}
      pending={isPending}
    />
  )
}

// The render half, split from the fetch so it can be exercised without a
// query client (the same seam ActivityFeed offers its columns).
export function VenueNewsPanel({
  name,
  avatar,
  posts,
  degraded,
  pending,
  now,
}: {
  name: string
  avatar?: string
  posts: VenuePost[]
  degraded: boolean
  pending: boolean
  // The clock the relative timestamps read from — injectable so a test's
  // output does not depend on when it runs.
  now?: Date
}) {
  // One clock, read once per mount rather than per render, so the labels
  // cannot drift mid-session. useState's initializer is what actually
  // guarantees that — a useMemo is a hint React may discard. The server
  // render and the hydration render still each take their own reading,
  // which is why the timestamps below carry suppressHydrationWarning.
  const t = useTranslate()
  const [mounted] = useState(() => now ?? new Date())
  return (
    <section aria-label={t('news.title')} className="flex flex-col gap-4">
      <h2 className={COLUMN_TITLE}>{t('news.title')}</h2>
      {degraded ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          <p>{t('news.loadError')}</p>
          <p className="mt-1">{t('common.refreshToTryAgain')}</p>
        </div>
      ) : pending ? (
        // Ahead of the empty state while the read is in flight, for the same
        // reason as the activity column: "no posts" is a claim the page
        // cannot make yet.
        <p className="px-1 text-sm text-muted-foreground">
          {t('news.loading')}
        </p>
      ) : posts.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          <p>{t('news.empty')}</p>
          <p className="mt-1">{t('news.emptyWhy', { name })}</p>
        </div>
      ) : (
        <ol className="flex flex-col gap-5">
          {posts.map((post) => (
            <VenueNewsItem
              key={post.uri}
              post={post}
              name={name}
              avatar={avatar}
              now={mounted}
            />
          ))}
        </ol>
      )}
    </section>
  )
}

function VenueNewsItem({
  post,
  name,
  avatar,
  now,
}: {
  post: VenuePost
  name: string
  avatar?: string
  now: Date
}) {
  const href = bskyPostUrl(post.uri)
  const t = useTranslate()
  const locale = useLocale()
  const ago = formatTimeAgo(locale, post.createdAt, now)
  return (
    <li className="relative isolate flex flex-col gap-3 rounded-[2px] bg-foreground/5 p-4">
      {/* The activity cards' panel veil, at the same weight — see the note
          on the matching layer in activity-feed.tsx. */}
      <div
        aria-hidden
        className="riso-grain absolute inset-0 -z-10 rounded-[2px] opacity-18"
      />
      <div className="flex items-center gap-3">
        {/* The app's one avatar shape (see FacePile): a broken CDN blob
            degrades to the account initial rather than a blank box. */}
        <Avatar className="size-8 shrink-0 border border-surface">
          <AvatarImage
            src={avatar}
            alt=""
            loading="lazy"
            className="object-cover"
          />
          <AvatarFallback aria-hidden className="text-sm font-bold">
            {/* Array.from, not slice: slice(0, 1) halves an astral-plane
                first character (an emoji-led venue name) into a lone
                surrogate — the same reason cardFaces spells initials this
                way. */}
            {(Array.from(name)[0] ?? '').toUpperCase()}
          </AvatarFallback>
        </Avatar>
        <p className="min-w-0 flex-1 font-display text-base leading-[normal] font-bold wrap-anywhere">
          {name}
        </p>
        {/* The timestamp is the card's one anchor, stretched over the whole
            card the way the event card stretches its title link. */}
        {/* suppressHydrationWarning on both spellings: a warm server
            instance SSRs these labels from the server's clock, and the
            hydration render re-reads the client's — a post whose age
            crosses a minute boundary in between (or a skewed device
            clock) is a text mismatch React would otherwise re-render the
            tree over. The client's reading simply wins. */}
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            suppressHydrationWarning
            className="shrink-0 text-xs tracking-[0.08em] uppercase text-muted-foreground after:absolute after:inset-0 after:content-['']"
          >
            {ago ?? t('news.viewPost')}
            <span className="sr-only"> {t('news.viewOnBluesky')}</span>
          </a>
        ) : (
          <span
            suppressHydrationWarning
            className="shrink-0 text-xs tracking-[0.08em] uppercase text-muted-foreground"
          >
            {ago}
          </span>
        )}
      </div>
      {/* The venue's own words, so a pasted URL is one unbreakable token
          (see the activity card's quote line). */}
      <p className="text-sm wrap-anywhere">{post.text}</p>
    </li>
  )
}
