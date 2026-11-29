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

export const Route = createFileRoute('/activity')({
  beforeLoad: async ({ context }) => ({ user: await context.userPromise }),
  // Not awaited: this is the heaviest read, and ActivityBody suspends on the
  // same streamed entry, which also surfaces the rejection prefetchQuery drops.
  loader: ({ context }) => {
    void context.queryClient.prefetchQuery(
      activityQuery(context.user?.did ?? null),
    )
  },
  component: ActivityPage,
  pendingComponent: ActivityPending,
  errorComponent: ActivityError,
})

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

function ActivityPending() {
  return (
    <ActivityFrame>
      <ActivitySkeleton />
    </ActivityFrame>
  )
}

// Required: suspending in render throws from a component, and without an
// errorComponent the route has no CatchBoundary, so a failure unmounts the app.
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
