import { Link, createFileRoute } from '@tanstack/react-router'
import { useMemo } from 'react'
import { BookmarkIcon, UserCheckIcon } from 'lucide-react'
import { EventCard } from '#/components/event-card'
import { groupByWhen } from '#/lib/display'
import { useViewerTimeZone } from '#/lib/use-viewer-timezone'
import { fetchYourFeed } from '#/lib/curation/functions'
import type { FeedEvent } from '#/lib/curation/feed'

export const Route = createFileRoute('/feed')({
  loader: () => fetchYourFeed(),
  component: YourFeed,
})

function YourFeed() {
  const { signedIn, items, degraded } = Route.useLoaderData()

  // Reason badges render per card, so grouping works on the bare events and
  // the reasons are joined back by uri.
  const reasonsByUri = useMemo(
    () => new Map(items.map((i: FeedEvent) => [i.event.uri, i.reasons])),
    [items],
  )
  const timeZone = useViewerTimeZone()
  const sections = useMemo(() => {
    const groups = groupByWhen(
      items.map((i: FeedEvent) => i.event),
      new Date(),
      timeZone,
    )
    return [
      { title: 'Today', items: groups.today },
      { title: 'This week', items: groups.thisWeek },
      { title: 'Upcoming', items: groups.later },
      { title: 'Earlier', items: groups.past },
    ].filter((s) => s.items.length > 0)
  }, [items, timeZone])

  if (!signedIn) {
    return (
      <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
        <p className="font-medium text-foreground">Your feed is personal.</p>
        <p className="mt-1 text-sm">
          Sign in to save events and follow venues — they show up here.
        </p>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-1 pt-2">
        <p className="text-sm text-muted-foreground">
          Events you saved and venues you follow.
        </p>
      </section>

      {degraded ? (
        <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
          <p>Your feed couldn’t be loaded right now.</p>
          <p className="mt-1 text-sm">Refresh to try again.</p>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
          <p>Nothing here yet.</p>
          <p className="mt-1 text-sm">
            Save an event or follow a venue from any{' '}
            <Link to="/" className="underline underline-offset-4">
              event page
            </Link>{' '}
            to build your feed.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-10">
          {sections.map((section) => (
            <section key={section.title} className="flex flex-col gap-4">
              <h2 className="font-display text-4xl font-bold tracking-tight sm:text-5xl">
                {section.title}
              </h2>
              <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {section.items.map((event) => (
                  <div key={event.uri} className="flex flex-col gap-1.5">
                    <EventCard event={event} timeZone={timeZone} />
                    <FeedReasons reasons={reasonsByUri.get(event.uri) ?? []} />
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}

function FeedReasons({ reasons }: { reasons: Array<'saved' | 'following'> }) {
  if (reasons.length === 0) return null
  return (
    <div className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
      {reasons.includes('saved') ? (
        <span className="inline-flex items-center gap-1">
          <BookmarkIcon className="size-3 fill-current" aria-hidden />
          Saved
        </span>
      ) : null}
      {reasons.includes('following') ? (
        <span className="inline-flex items-center gap-1">
          <UserCheckIcon className="size-3" aria-hidden />
          Following
        </span>
      ) : null}
    </div>
  )
}
