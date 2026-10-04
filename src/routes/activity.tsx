import { createFileRoute } from '@tanstack/react-router'
import { ActivityFeed } from '#/components/activity-feed'
import { fetchActivity } from '#/lib/activity/functions'
import { useViewerTimeZone } from '#/lib/use-viewer-timezone'

// The mobile Activity tab (App View v0 bottom nav). Desktop reaches the
// same feed as the For You middle column; this standalone page keeps it a
// first-class destination on small screens.
export const Route = createFileRoute('/activity')({
  loader: () => fetchActivity(),
  component: ActivityPage,
})

function ActivityPage() {
  const { items, signedIn, degraded } = Route.useLoaderData()
  const timeZone = useViewerTimeZone()
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-6">
      <h1 className="font-display text-3xl font-bold tracking-tight">
        Activity
      </h1>
      <ActivityFeed
        items={items}
        signedIn={signedIn}
        timeZone={timeZone}
        degraded={degraded}
      />
    </div>
  )
}
