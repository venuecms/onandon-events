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
import { EventAgenda } from '#/components/event-agenda'
import { AgendaSkeleton } from '#/components/skeletons'
import { Button } from '#/components/ui/button'
import { BRAND_NAME } from '#/lib/brand'
import { agendaDays, agendaUpcomingFirst } from '#/lib/display'
import { useLocale, useTranslate } from '#/lib/i18n/context'
import { savedQuery } from '#/lib/curation/queries'
import { useViewerTimeZone } from '#/lib/use-viewer-timezone'
import type { ErrorComponentProps } from '@tanstack/react-router'
import type { SavedPayload } from '#/lib/curation/functions'
import type { ReactNode } from 'react'

// The Saved page (VEN-1000): the events the viewer bookmarked, and only those
// — For You mixes them with everything from the venues they follow, so the
// list of things they actually chose had nowhere of its own. The nav has
// carried a greyed-out "Saved" tab since App View v0; this is the page behind
// it.
export const Route = createFileRoute('/saved')({
  // Primed, not returned, and not awaited — the pattern /activity's loader
  // spells out in full. The read is a walk of the viewer's entire bookmark
  // collection on their PDS, which is exactly the kind of thing that must not
  // sit in front of a document: SavedList suspends on the same entry under its
  // own boundary and router-ssr-query streams it in behind the heading.
  //
  // prefetchQuery rather than fetchQuery, same as those two routes: it is
  // fetchQuery with the result and the rejection dropped, so savedQuery's
  // staleTime and invalidation still decide (a hover and the click after it
  // are one read), and the dropped rejection is safe because the read that
  // renders is the component's and surfaces to SavedError.
  //
  // Skipped outright with no viewer, like `/` (VEN-978): the signed-out page is
  // a sign-in prompt that needs no payload, and the component below branches
  // before anything suspends so this stays true in render as well as here.
  // Awaited here rather than in root beforeLoad, so only the routes that
  // need the viewer wait for the read (VEN-1047 follow-up). This page is
  // nothing but the viewer's, so there is no earlier moment its walk could
  // have started.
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
// error states so the heading stays put and a navigation here lands on a page
// that already says where it is.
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
// match resolves — not while the payload loads, which the boundary inside
// SavedPage owns. Same picture either way.
function SavedPending() {
  return (
    <SavedFrame>
      <AgendaSkeleton />
    </SavedFrame>
  )
}

// The round trip itself failing, as opposed to the payload's own failures,
// which come back as `degraded` and render in place. Without an errorComponent
// the route has no CatchBoundary at all and a rejection thrown from render
// would unmount the app.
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
// own repo, so signed out there is nothing to read and no payload the document
// is made of. A single component calling useSuspenseQuery would put the read
// back on the SSR path for a page that renders none of it.
function SavedPage() {
  const viewerDid = useLoaderData({ from: rootRouteId })?.did ?? null
  return (
    <SavedFrame>
      {viewerDid === null ? (
        <SignedOutSaved />
      ) : (
        <Suspense fallback={<AgendaSkeleton />}>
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
        {/* Back here afterwards rather than to `/`, which is the whole point
            of having clicked Saved. The login route's sanitizer keeps this
            honest. */}
        <Link to="/login" search={{ returnTo: '/saved' }}>
          {t('common.signIn')}
        </Link>
      </Button>
    </div>
  )
}

// Both of this page's notes were module-level template literals, which is
// exactly what a translated string cannot be: they are built at import time,
// before any viewer exists. They are catalog entries read in the component now
// — `saved.truncated` and the count-varying `saved.unavailable`, both of which
// interpolate `{brand}` so the site name still comes from lib/brand.ts rather
// than being spelled out five times.
//
// What the page says instead of a count when the bookmark walk stopped at its
// page cap: both of this page's claims — "every event you've saved" and an
// exact shortfall — are about the whole collection, and on a prefix neither is
// something the payload knows.
//
// The shortfall is one wording said in two places: the whole answer when
// nothing resolved, and a footnote when something did. "isn't in the index"
// rather than "is no longer available", because the count cannot tell the two
// causes apart and only one of them is a disappearance — an event bookmark
// resolves to nothing either because the event aged past the serving horizon,
// or because this app never indexed that repo at all, and a viewer arriving
// from Smoke Signal with a collection of its bookmarks is in the second case.

// The payload half, so the suspend happens below the heading rather than
// instead of it.
function SavedList({ viewerDid }: { viewerDid: string }) {
  const { data } = useSuspenseQuery(savedQuery(viewerDid))
  return <SavedBody payload={data} />
}

function SavedBody({ payload }: { payload: SavedPayload }) {
  const t = useTranslate()
  const locale = useLocale()
  const { signedIn, did, items, unavailable, complete, degraded } = payload
  const truncated = t('saved.truncated', { brand: BRAND_NAME })
  const shortfallNote = t('saved.unavailable', {
    count: unavailable,
    brand: BRAND_NAME,
  })
  const timeZone = useViewerTimeZone()
  // A day-keyed agenda rather than the card grid every browsing feed uses
  // (VEN-1032): this is the viewer's own list, read to plan around, and the
  // Riso-Style frames draw exactly that — the day in a left gutter with its
  // events beside it. The grid's Today/This week/Upcoming/Earlier buckets
  // answered "what is on"; the date on every row answers "when", which is
  // the question this page is opened with. An already-happened event is
  // still obvious, because its date is printed next to it.
  //
  // Ordered before grouping, and that order is the whole reason this is not
  // just `agendaDays(items)`. composeSaved sorts ascending by start, so a
  // viewer with any history would open this page on the oldest thing they
  // ever saved with tonight's below the fold — the card grid hid that by
  // bucketing "Earlier" last, and a day-keyed list has nowhere to hide it.
  // agendaUpcomingFirst restores exactly that order.
  // `now` twice, for two different jobs: agendaUpcomingFirst uses it to
  // decide what is still coming, and agendaDays passes it to the gutter so a
  // day outside the current year says which. A saved list is the one place
  // in this app holding events from any year, and a bare "10.9" is ambiguous
  // there — the card grid this replaced printed the full date on every card.
  const days = useMemo(() => {
    const now = new Date()
    return agendaDays(
      locale,
      agendaUpcomingFirst(items, now, timeZone),
      timeZone,
      now,
    )
  }, [locale, items, timeZone])
  const claimedNames = useMemo(
    () => new Map(payload.claimedVenues.map((v) => [v.did, v.name])),
    [payload.claimedVenues],
  )

  // Degraded first, and the order matters. When the *session read itself* is
  // what failed, fetchSaved can only report `signedIn: false` — it never found
  // out who was looking — so checking signed-in-ness first would tell a viewer
  // the header is showing as signed in to go and sign in, and the degrade it
  // sent in the same breath would never be reachable. "Couldn't be loaded" is
  // true either way; "you are signed out" is only true when the read got far
  // enough to know it.
  if (degraded) {
    return (
      <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
        <p>{t('saved.loadError')}</p>
        <p className="mt-1 text-sm">{t('common.refreshToTryAgain')}</p>
      </div>
    )
  }

  // A clean read that found no session: the viewer really is signed out, which
  // under a signed-in key means the session expired or was revoked mid-visit.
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
          {/* Three different facts, and the headline has to be the true one. A
              viewer whose bookmarks all resolved to nothing has an empty list
              and is not someone who saved nothing — telling them to go and
              save their first event, over a count of the ones they already
              did, is the page contradicting itself. The way to save more is
              worth saying in every case, though, so it stays below whichever
              headline ran rather than belonging to one of them. */}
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
          {/* One sentence with the link inside it, built from the
              catalog's own {before}/{link}/{after} split rather than from
              three JSX children — see the note on saved.emptyHowBefore. */}
          <p className="mt-1 text-sm">
            {t('saved.emptyHowBefore')}{' '}
            <Link to="/events" className="underline underline-offset-4">
              {t('saved.emptyHowLink')}
            </Link>{' '}
            {t('saved.emptyHowAfter')}
          </p>
        </div>
      ) : (
        <EventAgenda
          days={days}
          timeZone={timeZone}
          claimedNames={claimedNames}
        />
      )}

      {/* A footnote to a list that does have something in it; the empty case
          states the same thing above, where it is the whole answer rather than
          a note on one.

          The shortfall only when the walk was complete: `unavailable` counts
          the bookmarks that resolved to nothing *among those that were read*,
          so on a prefix it is a precise number about an arbitrary subset. The
          truncation is the bigger and truer statement, and printing both would
          be two hedges where one is the point. */}
      {items.length > 0 && (!complete || unavailable > 0) ? (
        <p className="text-sm text-muted-foreground">
          {complete ? shortfallNote : truncated}
        </p>
      ) : null}
    </div>
  )
}
