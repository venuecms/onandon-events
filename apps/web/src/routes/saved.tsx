import {
  Link,
  createFileRoute,
  rootRouteId,
  useLoaderData,
  useRouter,
} from '@tanstack/react-router'
import { useSuspenseQuery } from '@tanstack/react-query'
import { Suspense, useMemo } from 'react'
import { CalendarExport } from '#/components/calendar-export'
import { FeedBody } from '#/components/feed-body'
import { AgendaSkeleton } from '#/components/skeletons'
import { Button } from '#/components/ui/button'
import { BRAND_NAME } from '#/lib/brand'
import { whenSections } from '#/lib/display'
import { useTranslate } from '#/lib/i18n/context'
import { EVENT_GRID } from '#/lib/layout'
import { useFeedView } from '#/lib/curation/feed-view'
import { savedQuery } from '#/lib/curation/queries'
import { useViewerTimeZone } from '#/lib/use-viewer-timezone'
import type { ErrorComponentProps } from '@tanstack/react-router'
import type { SavedPayload } from '#/lib/curation/types'
import type { ReactNode } from 'react'

export const Route = createFileRoute('/saved')({
  beforeLoad: async ({ context }) => ({ user: await context.userPromise }),
  loader: ({ context }) => {
    const viewerDid = context.user?.did ?? null
    if (viewerDid === null) return
    void context.queryClient.prefetchQuery(savedQuery(viewerDid))
  },
  component: SavedPage,
  pendingComponent: SavedPending,
  errorComponent: SavedError,
})

function SavedFrame({ children }: { children: ReactNode }) {
  const t = useTranslate()
  return (
    <div className="flex flex-col gap-8">
      <h1 className="font-display text-3xl font-bold tracking-tight">
        {t('saved.title')}
      </h1>
      {children}
    </div>
  )
}

function SavedPending() {
  const { view } = useFeedView()
  return (
    <SavedFrame>
      <AgendaSkeleton view={view} />
    </SavedFrame>
  )
}

// Without an errorComponent a rejection from render would unmount the app.
function SavedError({ reset }: ErrorComponentProps) {
  const t = useTranslate()
  const router = useRouter()
  return (
    <SavedFrame>
      <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
        <p>{t('saved.loadError')}</p>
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
    </SavedFrame>
  )
}

// Split before anything suspends, or the read would be back on the SSR path.
function SavedPage() {
  const viewerDid = useLoaderData({ from: rootRouteId })?.did ?? null
  const { view } = useFeedView()
  return (
    <SavedFrame>
      {viewerDid === null ? (
        <SignedOutSaved />
      ) : (
        <Suspense fallback={<AgendaSkeleton view={view} />}>
          <SavedList viewerDid={viewerDid} />
        </Suspense>
      )}
    </SavedFrame>
  )
}

function SignedOutSaved() {
  const t = useTranslate()
  return (
    <div className="flex flex-col items-start gap-4 rounded-lg border border-dashed p-12">
      <p className="text-muted-foreground">{t('saved.signInPrompt')}</p>
      <p className="text-sm text-muted-foreground">{t('saved.signInBody')}</p>
      <Button asChild>
        <Link to="/login" search={{ returnTo: '/saved' }}>
          {t('common.signIn')}
        </Link>
      </Button>
    </div>
  )
}

// "isn't in the index", not "no longer available": the count can't tell an
// aged-out event from one this app never indexed.

function SavedList({ viewerDid }: { viewerDid: string }) {
  const { data } = useSuspenseQuery(savedQuery(viewerDid))
  // From the route: a degraded payload carries no `did`.
  return <SavedBody payload={data} viewerDid={viewerDid} />
}

function SavedBody({
  payload,
  viewerDid,
}: {
  payload: SavedPayload
  viewerDid: string
}) {
  const t = useTranslate()
  const { signedIn, did, items, unavailable, complete, degraded } = payload
  const truncated = t('saved.truncated', { brand: BRAND_NAME })
  const shortfallNote = t('saved.unavailable', {
    count: unavailable,
    brand: BRAND_NAME,
  })
  const timeZone = useViewerTimeZone()
  const { view } = useFeedView()
  // Bucketed so a viewer with history doesn't open on the oldest thing saved.
  const { sections, now } = useMemo(() => {
    const clock = new Date()
    return { sections: whenSections(items, clock, timeZone), now: clock }
  }, [items, timeZone])
  const claimedNames = useMemo(
    () => new Map(payload.claimedVenues.map((v) => [v.did, v.name])),
    [payload.claimedVenues],
  )

  // Degraded first: a failed session read reports `signedIn: false`, which must
  // not tell a signed-in viewer to sign in.
  if (degraded) {
    return (
      <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
        <p>{t('saved.loadError')}</p>
        <p className="mt-1 text-sm">{t('common.refreshToTryAgain')}</p>
      </div>
    )
  }

  if (!signedIn) return <SignedOutSaved />

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {complete ? t('saved.scopeComplete') : t('saved.scopePrefix')}
        </p>
        {did && items.length > 0 ? <CalendarExport did={did} /> : null}
      </section>

      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
          {!complete ? (
            <p>{truncated}</p>
          ) : unavailable > 0 ? (
            <>
              <p>{shortfallNote}</p>
              <p className="mt-1 text-sm">
                {t('saved.emptyWhy', { brand: BRAND_NAME })}
              </p>
            </>
          ) : (
            <p>{t('saved.empty')}</p>
          )}
          <p className="mt-1 text-sm">
            {t('saved.emptyHowBefore')}{' '}
            <Link to="/events" className="underline underline-offset-4">
              {t('saved.emptyHowLink')}
            </Link>{' '}
            {t('saved.emptyHowAfter')}
          </p>
        </div>
      ) : (
        <FeedBody
          view={view}
          sections={sections}
          timeZone={timeZone}
          now={now}
          gridClassName={EVENT_GRID}
          claimedNames={claimedNames}
          viewerDid={viewerDid}
        />
      )}

      {/* The shortfall only when the walk was complete: on a prefix it counts
          an arbitrary subset. */}
      {items.length > 0 && (!complete || unavailable > 0) ? (
        <p className="text-sm text-muted-foreground">
          {complete ? shortfallNote : truncated}
        </p>
      ) : null}
    </div>
  )
}
