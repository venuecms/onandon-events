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
import type { SavedPayload } from '#/lib/curation/functions'
import type { ReactNode } from 'react'

// The events the viewer bookmarked, and only those — For You mixes them with
// everything from the venues they follow.
export const Route = createFileRoute('/saved')({
  // Primed, not returned, and not awaited: the read is a walk of the viewer's
  // entire bookmark collection on their PDS, so SavedList suspends on the same
  // entry under its own boundary. Skipped outright with no viewer — the
  // signed-out page is a sign-in prompt that needs no payload.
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

// Everything that doesn't depend on the payload, shared with the pending and
// error states so the heading stays put.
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

// Reached while this route's own component chunk downloads, or while the root
// match resolves — not while the payload loads, which SavedPage's boundary
// owns.
function SavedPending() {
  const { view } = useFeedView()
  return (
    <SavedFrame>
      <AgendaSkeleton view={view} />
    </SavedFrame>
  )
}

// The round trip itself failing, as opposed to the payload's own failures,
// which come back as `degraded` and render in place. Without an errorComponent
// the route has no CatchBoundary and a rejection from render would unmount the
// app.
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

// Split on the viewer before anything suspends: bookmarks live in the viewer's
// own repo, so signed out there is nothing to read. A single component calling
// useSuspenseQuery would put the read back on the SSR path.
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
        {/* Back here afterwards rather than to `/`, which is the whole point of
            having clicked Saved. The login route's sanitizer keeps this honest. */}
        <Link to="/login" search={{ returnTo: '/saved' }}>
          {t('common.signIn')}
        </Link>
      </Button>
    </div>
  )
}

// What the page says instead of a count when the bookmark walk stopped at its
// page cap: both of its claims are about the whole collection. "isn't in the
// index" rather than "is no longer available", because the count cannot tell an
// aged-out event from a repo this app never indexed — and a viewer arriving
// from Smoke Signal is in the second case.

// The payload half, so the suspend happens below the heading rather than
// instead of it.
function SavedList({ viewerDid }: { viewerDid: string }) {
  const { data } = useSuspenseQuery(savedQuery(viewerDid))
  // From the route, not `payload.did`: a degraded payload carries none, and
  // this is what the cards read to know whose they are.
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
  // Bucketed rather than left in payload order, which composeSaved sorts
  // ascending by start: either shape would otherwise open a viewer with any
  // history on the oldest thing they ever saved. The clock is kept because the
  // agenda's year suffixes must not disagree with the headings above them.
  const { sections, now } = useMemo(() => {
    const clock = new Date()
    return { sections: whenSections(items, clock, timeZone), now: clock }
  }, [items, timeZone])
  const claimedNames = useMemo(
    () => new Map(payload.claimedVenues.map((v) => [v.did, v.name])),
    [payload.claimedVenues],
  )

  // Degraded first, and the order matters: when the *session read itself*
  // failed, fetchSaved can only report `signedIn: false`, so checking
  // signed-in-ness first would tell a viewer the header shows as signed in to
  // go and sign in.
  if (degraded) {
    return (
      <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
        <p>{t('saved.loadError')}</p>
        <p className="mt-1 text-sm">{t('common.refreshToTryAgain')}</p>
      </div>
    )
  }

  // A clean read that found no session: under a signed-in key that means the
  // session expired or was revoked mid-visit.
  if (!signedIn) return <SignedOutSaved />

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-wrap items-center justify-between gap-2">
        {/* "Every" is a claim, and it is only true when the walk reached the
            end of the viewer's bookmark collection. */}
        <p className="text-sm text-muted-foreground">
          {complete ? t('saved.scopeComplete') : t('saved.scopePrefix')}
        </p>
        {did && items.length > 0 ? <CalendarExport did={did} /> : null}
      </section>

      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
          {/* Three different facts, and the headline has to be the true one: a
              viewer whose bookmarks all resolved to nothing is not someone who
              saved nothing. The way to save more stays below whichever headline
              ran. */}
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
          {/* One sentence with the link inside it, built from the catalog's own
              {before}/{link}/{after} split rather than three JSX children. */}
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

      {/* A footnote to a list that does have something in it. The shortfall
          only when the walk was complete: `unavailable` counts the bookmarks
          that resolved to nothing among those that were read, so on a prefix it
          is a precise number about an arbitrary subset. */}
      {items.length > 0 && (!complete || unavailable > 0) ? (
        <p className="text-sm text-muted-foreground">
          {complete ? shortfallNote : truncated}
        </p>
      ) : null}
    </div>
  )
}
