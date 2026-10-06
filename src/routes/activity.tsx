import {
  createFileRoute,
  rootRouteId,
  useLoaderData,
} from '@tanstack/react-router'
import { useSuspenseQuery } from '@tanstack/react-query'
import { ActivityFeed } from '#/components/activity-feed'
import { activityQuery } from '#/lib/activity/queries'
import { useViewerTimeZone } from '#/lib/use-viewer-timezone'

// The mobile Activity tab (App View v0 bottom nav). Desktop reaches the
// same feed as the For You middle column; this standalone page keeps it a
// first-class destination on small screens.
export const Route = createFileRoute('/activity')({
  // Primed, not returned, so the tap that follows the preload is a cache read
  // and returning to the tab paints immediately — see activityQuery. The
  // viewer, which keys the entry, comes from the root match's session; the
  // ordering that costs, and why this is fetchQuery rather than
  // ensureQueryData, are both spelled out on /feed's loader.
  loader: async ({ context, parentMatchPromise }) => {
    const viewerDid = (await parentMatchPromise).loaderData?.did ?? null
    await context.queryClient.fetchQuery(activityQuery(viewerDid))
  },
  component: ActivityPage,
})

function ActivityPage() {
  const viewerDid = useLoaderData({ from: rootRouteId })?.did ?? null
  // The loader already awaited this query, so it is a cache read, not a fetch.
  const { items, signedIn, degraded } = useSuspenseQuery(
    activityQuery(viewerDid),
  ).data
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
