import {
  createFileRoute,
  rootRouteId,
  useLoaderData,
  useRouter,
} from '@tanstack/react-router'
import { useSuspenseQuery } from '@tanstack/react-query'
import { Suspense } from 'react'
import { ActivityFeed } from '#/components/activity-feed'
import { ActivitySkeleton } from '#/components/skeletons'
import { Button } from '#/components/ui/button'
import { useTranslate } from '#/lib/i18n/context'
import { activityQuery } from '#/lib/activity/queries'
import { useViewerTimeZone } from '#/lib/use-viewer-timezone'
import type { ErrorComponentProps } from '@tanstack/react-router'
import type { ReactNode } from 'react'

// The mobile Activity tab (App View v0 bottom nav). Desktop reaches the
// same feed as the For You middle column; this standalone page keeps it a
// first-class destination on small screens.
export const Route = createFileRoute('/activity')({
  // Primed, not returned, so the tap after a preload is a cache read.
  //
  // Not awaited: this is the heaviest read in the app, and awaiting it held
  // the whole SSR response behind it. The heading flushes with the shell and
  // ActivityBody suspends on the same entry, which router-ssr-query streams in
  // over the same connection.
  //
  // prefetchQuery, not fetchQuery: holding an awaitable promise here would be
  // the blocking version with extra steps. It is fetchQuery with the result
  // and rejection dropped, so every staleTime and invalidation rule still
  // applies, and dropping the rejection is safe because ActivityBody reads the
  // same entry and surfaces the failure.
  //
  // The trade: the two answers activityQuery refuses to keep (degraded, or
  // scoped to the wrong viewer) are *present* in the entry, and
  // useSuspenseQuery suspends only on an empty one, so a navigation back
  // paints that answer for one read. Gating on `isFetching` is not the fix —
  // staleTime 0 means refetchOnMount fires at hydration, so it would replace a
  // good SSR render with a skeleton on every degraded first document.
  // Awaited here rather than in root beforeLoad, so only the routes that
  // need the viewer wait for the read (VEN-1047 follow-up); the activity
  // read is scoped by the viewer, so it could not have started sooner.
  beforeLoad: async ({ context }) => ({ user: await context.userPromise }),
  loader: ({ context }) => {
    void context.queryClient.prefetchQuery(
      activityQuery(context.user?.did ?? null),
    )
  },
  component: ActivityPage,
  pendingComponent: ActivityPending,
  errorComponent: ActivityError,
})

// Everything on this page that does not depend on the payload. Shared with
// the pending state so the heading is in the same place before and after,
// and a navigation here lands on a page that already says where it is.
function ActivityFrame({ children }: { children: ReactNode }) {
  const t = useTranslate()
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-6">
      <h1 className="font-display text-3xl font-bold tracking-tight">
        {t('activity.title')}
      </h1>
      {children}
    </div>
  )
}

// Reached while the route's own component chunk downloads, or while a parent
// match resolves — not while the payload loads, which the boundary inside
// ActivityPage owns. Same picture either way, which is the point.
function ActivityPending() {
  return (
    <ActivityFrame>
      <ActivitySkeleton />
    </ActivityFrame>
  )
}

// New with VEN-996, and required by it: the read used to be awaited in the
// loader, where a rejection became `match.status: 'error'` and the router's
// built-in ErrorComponent. Suspending on it in render means the rejection is
// thrown from a component instead, and the route's CatchBoundary only exists
// when the route names an errorComponent — without one, a failed round trip
// would unmount the app. The other three feed routes already had theirs.
function ActivityError({ reset }: ErrorComponentProps) {
  const t = useTranslate()
  const router = useRouter()
  return (
    <ActivityFrame>
      <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
        <p>{t('activity.loadError')}</p>
        <Button
          variant="outline"
          className="mt-4"
          onClick={() => {
            void router.invalidate()
            reset()
          }}
        >
          {t('common.tryAgain')}
        </Button>
      </div>
    </ActivityFrame>
  )
}

function ActivityPage() {
  return (
    <ActivityFrame>
      <Suspense fallback={<ActivitySkeleton />}>
        <ActivityBody />
      </Suspense>
    </ActivityFrame>
  )
}

// The payload half, split out so the suspend happens below the frame rather
// than instead of it.
function ActivityBody() {
  const viewerDid = useLoaderData({ from: rootRouteId })?.did ?? null
  const { data } = useSuspenseQuery(activityQuery(viewerDid))
  const timeZone = useViewerTimeZone()
  return (
    <ActivityFeed
      items={data.items}
      signedIn={data.signedIn}
      timeZone={timeZone}
      degraded={data.degraded}
    />
  )
}
