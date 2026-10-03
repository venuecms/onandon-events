import { useMemo } from 'react'
import { Link, createFileRoute, notFound } from '@tanstack/react-router'
import { ArrowLeft, ExternalLink } from 'lucide-react'
import { EventSections } from '#/components/event-sections'
import { FollowVenueButton, VenueClaimForm } from '#/components/venue-actions'
import { whenSections } from '#/lib/display'
import { isDid, safeHref } from '#/lib/url'
import { useViewerTimeZone } from '#/lib/use-viewer-timezone'
import { fetchVenuePage } from '#/lib/venues/functions'
import { venueTitle } from '#/lib/venues/profile'

export const Route = createFileRoute('/venues/$did')({
  loader: async ({ params }) => {
    // Junk params (crawler guesses, typos) must 404, not surface the server
    // fn validator's throw as a crash page.
    if (!isDid(params.did)) throw notFound()
    const page = await fetchVenuePage({ data: { did: params.did } })
    // Null means the DID neither published events we indexed nor claimed a
    // presence — not a venue this app knows.
    if (!page) throw notFound()
    return page
  },
  component: VenuePage,
})

function VenuePage() {
  const page = Route.useLoaderData()
  const { profile, presence, events, viewer } = page
  const timeZone = useViewerTimeZone()
  const title = venueTitle(page.did, presence, profile, page.eventVenueName)
  const about = presence?.description ?? profile?.description
  const link = safeHref(presence?.url)
  const sections = useMemo(
    () => whenSections(events, new Date(), timeZone),
    [events, timeZone],
  )

  return (
    <div className="flex flex-col gap-8 py-4">
      <div>
        <Link
          to="/"
          className="inline-flex items-center gap-2 text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground transition hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" aria-hidden />
          All events
        </Link>
      </div>

      <header className="flex flex-col gap-4">
        <div className="flex items-center gap-4">
          {profile?.avatar ? (
            <img
              src={profile.avatar}
              alt=""
              width={80}
              height={80}
              decoding="async"
              className="size-20 rounded-lg object-cover ring-1 ring-border"
            />
          ) : null}
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="font-display text-4xl font-bold leading-tight tracking-tight sm:text-5xl">
              {title}
            </h1>
            {profile?.handle ? (
              <p className="text-sm text-muted-foreground">@{profile.handle}</p>
            ) : null}
            <p className="break-all text-xs text-muted-foreground/70">
              {page.did}
            </p>
          </div>
        </div>
        {about ? (
          <p className="max-w-2xl whitespace-pre-wrap text-base leading-relaxed text-foreground/90">
            {about}
          </p>
        ) : null}
        {link ? (
          <a
            href={link}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 text-sm text-foreground/85 underline decoration-foreground/30 underline-offset-4 transition hover:text-foreground"
          >
            <ExternalLink className="size-4 shrink-0" aria-hidden />
            {link}
          </a>
        ) : null}
        {/* submitFollow rejects DIDs with no events and no presence, so the
            owner-only pre-claim page hides the button instead of offering a
            follow that can only fail. */}
        {events.length > 0 || presence ? (
          <FollowVenueButton
            key={`follow-${page.did}`}
            did={page.did}
            signedIn={viewer.signedIn}
            initialFollowing={viewer.following}
          />
        ) : null}
        {viewer.isOwner ? (
          <VenueClaimForm
            key={`claim-${page.did}`}
            did={page.did}
            initialPresence={presence}
          />
        ) : null}
      </header>

      {events.length === 0 ? (
        <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
          <p>No events from this venue right now.</p>
        </div>
      ) : (
        <EventSections sections={sections} timeZone={timeZone} />
      )}
    </div>
  )
}
