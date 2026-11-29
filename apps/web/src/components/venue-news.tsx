import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Avatar, AvatarFallback, AvatarImage } from '#/components/ui/avatar'
import { formatTimeAgo } from '#/lib/display'
import { useLocale, useTranslate } from '#/lib/i18n/context'
import { COLUMN_TITLE } from '#/lib/layout'
import { bskyPostUrl } from '#/lib/posts/types'
import { venueNewsQuery } from '#/lib/venues/queries'
import type { VenuePost } from '#/lib/posts/types'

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
      // A failed read is degraded too, not an empty venue.
      degraded={data?.degraded ?? isError}
      pending={isPending}
    />
  )
}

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
  now?: Date
}) {
  // useState, not useMemo, so the clock is read once per mount; useMemo may be
  // discarded.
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
      <div
        aria-hidden
        className="riso-grain absolute inset-0 -z-10 rounded-[2px] opacity-18"
      />
      <div className="flex items-center gap-3">
        <Avatar className="size-8 shrink-0 border border-surface">
          <AvatarImage
            src={avatar}
            alt=""
            loading="lazy"
            className="object-cover"
          />
          <AvatarFallback aria-hidden className="text-sm font-bold">
            {/* Array.from: slice would halve an astral first character. */}
            {(Array.from(name)[0] ?? '').toUpperCase()}
          </AvatarFallback>
        </Avatar>
        <p className="min-w-0 flex-1 font-display text-base leading-[normal] font-bold wrap-anywhere">
          {name}
        </p>
        {/* suppressHydrationWarning: the server and client clocks can straddle
            a minute boundary. */}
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
      <p className="text-sm wrap-anywhere">{post.text}</p>
    </li>
  )
}
