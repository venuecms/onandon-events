import { useState } from 'react'
import { Link, createFileRoute, notFound } from '@tanstack/react-router'
import { useSuspenseQuery } from '@tanstack/react-query'
import { ArrowLeft, ExternalLink } from 'lucide-react'
import { EventWhen, TagChip } from '#/components/event-chrome'
import {
  eventCoverCandidates,
  eventStatusNote,
  venueAccentClass,
} from '#/lib/display'
import { useViewerTimeZone } from '#/lib/use-viewer-timezone'
import { cn } from '#/lib/utils'
import { RsvpButtons } from '#/components/rsvp-buttons'
import { CurationButtons } from '#/components/curation-buttons'
import { isDid, safeHref } from '#/lib/url'
import { EventNotFoundError, eventDetailQuery } from '#/lib/events/queries'
import { fetchViewerRsvp } from '#/lib/rsvp/functions'
import { fetchViewerCuration } from '#/lib/curation/functions'
import type { EventLocation } from '#/lib/events/types'

export const Route = createFileRoute('/events/$did/$rkey')({
  loader: async ({ params, context }) => {
    const ref = { did: params.did, rkey: params.rkey }
    // The public half goes through the shared query cache, so the router's
    // preload-on-intent and the navigation that follows it are one fetch
    // (see eventDetailQuery). The viewer's own state deliberately does not:
    // it is per-session and would be wrong to serve another viewer from
    // cache. It reads the viewer's PDS, so it is also the slower half — see
    // VEN-861 for moving it off the navigation's critical path.
    //
    // The venue link's label has to describe the DID it points at: since
    // network discovery the publishing repo may be an aggregator carrying many
    // venues' events, where this event's own location names one venue but
    // /venues/$did is the aggregator's page (VEN-844).
    const [found, rsvp, curation] = await Promise.all([
      // Primed, not returned: the component reads this out of the query cache,
      // and returning it here would serialize the event into the SSR payload a
      // second time alongside the dehydrated query (same reason the index
      // route's loader returns nothing). A missing event rejects with
      // EventNotFoundError rather than resolving to null, so the 404 is never
      // cached as a successful answer.
      context.queryClient
        .ensureQueryData(eventDetailQuery(ref))
        .then(() => true)
        .catch((err: unknown) => {
          if (err instanceof EventNotFoundError) return false
          throw err
        }),
      // Viewer RSVP/curation state is decoration; its failure must not take
      // the public event page down.
      fetchViewerRsvp({ data: ref }).catch(
        () => ({ signedIn: false, status: null }) as const,
      ),
      fetchViewerCuration({ data: ref }).catch(
        () => ({ signedIn: false, saved: false, following: false }) as const,
      ),
    ])
    if (!found) throw notFound()
    return { rsvp, curation }
  },
  component: EventDetail,
})

function fullLocation(l: EventLocation): string {
  return [l.name, l.street, l.locality, l.region, l.postalCode, l.country]
    .filter((v): v is string => Boolean(v))
    .join(', ')
}

function EventDetail() {
  const { did, rkey } = Route.useParams()
  const { rsvp, curation } = Route.useLoaderData()
  // The loader already awaited this query, so it is a cache read, not a fetch.
  const { event, venueLabel } = useSuspenseQuery(
    eventDetailQuery({ did, rkey }),
  ).data
  const timeZone = useViewerTimeZone()
  // Already ordered by toArtists() at ingestion time.
  const artists = event.artists ?? []
  const venueName = event.locations.find((l) => l.name)?.name
  const statusNote = eventStatusNote(event.status)
  // Same candidate chain as EventCard; step down on load errors so a dead
  // blob falls back to an artist image instead of a broken hero.
  const covers = eventCoverCandidates(event, 'feed_fullsize')
  const [coverIndex, setCoverIndex] = useState(0)
  const cover = covers.at(coverIndex)

  return (
    <article className="mx-auto flex w-full max-w-3xl flex-col gap-8 py-4">
      <div>
        <Link
          to="/"
          className="inline-flex items-center gap-2 text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground transition hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" aria-hidden />
          All events
        </Link>
      </div>

      <header className="flex flex-col gap-3">
        <EventWhen
          startsAt={event.startsAt}
          endsAt={event.endsAt}
          timeZone={timeZone}
          className="text-xs"
        />
        <h1 className="font-display text-4xl font-bold leading-tight tracking-tight sm:text-5xl">
          {event.name}
        </h1>
        {statusNote ? (
          <p className="text-sm font-semibold uppercase tracking-[0.08em] text-destructive">
            {statusNote}
          </p>
        ) : null}
        <div className="flex flex-col gap-1">
          {/* Linked: the label is the publishing repo's resolved identity, so
              it names whatever /venues/$did is titled after — never this
              event's own location, which may be one of many venues an
              aggregator repo publishes (VEN-844). The place this event names
              still shows in the address lines below either way.
              Unlinked: the venue route 404s DIDs that fail the shared isDid
              charset gate (e.g. percent-encoded did:web), so those render the
              event's own venue name as plain text — with no link there is no
              destination to disagree with — instead of a dead link. */}
          {isDid(event.did) ? (
            venueLabel ? (
              <Link
                to="/venues/$did"
                params={{ did: event.did }}
                className={cn(
                  'self-start font-display text-lg font-semibold underline-offset-4 transition hover:underline',
                  venueAccentClass(venueLabel),
                )}
              >
                {venueLabel}
              </Link>
            ) : (
              <Link
                to="/venues/$did"
                params={{ did: event.did }}
                className="self-start text-sm text-muted-foreground underline-offset-4 transition hover:text-foreground hover:underline"
              >
                Venue page
              </Link>
            )
          ) : venueName ? (
            <p
              className={cn(
                'font-display text-lg font-semibold',
                venueAccentClass(venueName),
              )}
            >
              {venueName}
            </p>
          ) : null}
          {event.locations.map((l) => {
            const label = fullLocation(l)
            return label ? (
              <p key={label} className="text-sm text-muted-foreground">
                {label}
              </p>
            ) : null
          })}
        </div>
        {/* Keyed so RSVP/curation state can't leak across param-only
            navigations, where the router reuses the component instance. */}
        <RsvpButtons
          key={event.uri}
          did={event.did}
          rkey={event.rkey}
          initial={rsvp}
        />
        <CurationButtons
          key={`curation-${event.uri}`}
          did={event.did}
          rkey={event.rkey}
          initial={curation}
        />
      </header>

      {cover ? (
        <img
          src={cover.url}
          alt={cover.alt}
          width={cover.width}
          height={cover.height}
          // The hero is the page's LCP element — load it eagerly.
          fetchPriority="high"
          decoding="async"
          onError={() => setCoverIndex((i) => i + 1)}
          className="w-full rounded-lg object-cover ring-1 ring-border"
        />
      ) : null}

      {event.description ? (
        <p className="whitespace-pre-wrap text-base leading-relaxed text-foreground/90">
          {event.description}
        </p>
      ) : null}

      {artists.length ? (
        <section className="flex flex-col gap-3 border-t border-border/60 pt-6">
          <h2 className="text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground">
            Lineup
          </h2>
          <div className="flex flex-wrap gap-1.5">
            {artists.map((a) => {
              const href = safeHref(a.url)
              const chip =
                'rounded-sm bg-secondary px-2 py-1 text-sm font-medium text-secondary-foreground'
              return href ? (
                <a
                  key={`${a.name}-${a.order}`}
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  className={cn(chip, 'transition hover:bg-accent/80')}
                >
                  {a.name}
                </a>
              ) : (
                <span key={`${a.name}-${a.order}`} className={chip}>
                  {a.name}
                </span>
              )
            })}
          </div>
        </section>
      ) : null}

      {event.uris.length || event.tags.length ? (
        <section className="flex flex-col gap-4 border-t border-border/60 pt-6">
          {event.uris.length ? (
            <div className="flex flex-col gap-1.5">
              {event.uris.map((u) => {
                const href = safeHref(u.uri)
                return href ? (
                  <a
                    key={u.uri}
                    href={href}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-2 text-sm text-foreground/85 underline decoration-foreground/30 underline-offset-4 transition hover:text-foreground"
                  >
                    <ExternalLink className="size-4 shrink-0" aria-hidden />
                    {u.name ?? u.uri}
                  </a>
                ) : (
                  <span
                    key={u.uri}
                    className="inline-flex items-center gap-2 text-sm text-muted-foreground"
                  >
                    {u.name ?? u.uri}
                  </span>
                )
              })}
            </div>
          ) : null}
          {event.tags.length ? (
            <div className="flex flex-wrap gap-1">
              {event.tags.map((t) => (
                <TagChip key={t} tag={t} />
              ))}
            </div>
          ) : null}
        </section>
      ) : null}
    </article>
  )
}
