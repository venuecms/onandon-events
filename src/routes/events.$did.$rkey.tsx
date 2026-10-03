import { Link, createFileRoute, notFound } from '@tanstack/react-router'
import {
  ArrowLeft,
  CalendarDays,
  ExternalLink,
  MapPin,
  Users,
} from 'lucide-react'
import { Badge } from '#/components/ui/badge'
import { Button } from '#/components/ui/button'
import { Separator } from '#/components/ui/separator'
import { formatEventDate } from '#/components/event-card'
import { RsvpButtons } from '#/components/rsvp-buttons'
import { safeHref } from '#/lib/url'
import { fetchEvent } from '#/lib/events/functions'
import { fetchViewerRsvp } from '#/lib/rsvp/functions'
import type { EventLocation } from '#/lib/events/types'

export const Route = createFileRoute('/events/$did/$rkey')({
  loader: async ({ params }) => {
    const signedOut = { signedIn: false, status: null } as const
    const [event, rsvp] = await Promise.all([
      fetchEvent({ data: { did: params.did, rkey: params.rkey } }),
      // Viewer RSVP state is decoration; its failure must not take the
      // public event page down.
      fetchViewerRsvp({ data: { did: params.did, rkey: params.rkey } }).catch(
        () => signedOut,
      ),
    ])
    if (!event) throw notFound()
    return { event, rsvp }
  },
  component: EventDetail,
})

function fullLocation(l: EventLocation): string {
  return [l.name, l.street, l.locality, l.region, l.postalCode, l.country]
    .filter((v): v is string => Boolean(v))
    .join(', ')
}

function EventDetail() {
  const { event, rsvp } = Route.useLoaderData()
  const starts = formatEventDate(event.startsAt)
  const ends = formatEventDate(event.endsAt)
  const artists = event.artists ?? []

  return (
    <article className="mx-auto flex max-w-3xl flex-col gap-6">
      <div>
        <Button asChild variant="ghost" size="sm">
          <Link to="/">
            <ArrowLeft className="size-4" aria-hidden />
            All events
          </Link>
        </Button>
      </div>

      <header className="flex flex-col gap-3">
        <h1 className="text-3xl font-bold tracking-tight">{event.name}</h1>
        {event.status ? (
          <div>
            <Badge variant="outline">{event.status.split('#').pop()}</Badge>
          </div>
        ) : null}
        <div className="flex flex-col gap-1 text-muted-foreground">
          {starts ? (
            <span
              className="flex items-center gap-2"
              // Locale-formatted on both server and client; the viewer's
              // timezone legitimately differs from the server's.
              suppressHydrationWarning
            >
              <CalendarDays className="size-4 shrink-0" aria-hidden />
              {starts}
              {ends ? ` — ${ends}` : null}
            </span>
          ) : null}
          {event.locations.map((l) => {
            const label = fullLocation(l)
            return label ? (
              <span key={label} className="flex items-center gap-2">
                <MapPin className="size-4 shrink-0" aria-hidden />
                {label}
              </span>
            ) : null
          })}
        </div>
        {/* Keyed so RSVP state can't leak across param-only navigations,
            where the router reuses the component instance. */}
        <RsvpButtons
          key={event.uri}
          did={event.did}
          rkey={event.rkey}
          initial={rsvp}
        />
      </header>

      {event.description ? (
        <>
          <Separator />
          <p className="whitespace-pre-wrap leading-relaxed">
            {event.description}
          </p>
        </>
      ) : null}

      {artists.length ? (
        <>
          <Separator />
          <section className="flex flex-col gap-2">
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <Users className="size-5" aria-hidden />
              Lineup
            </h2>
            <ul className="flex flex-col gap-1">
              {artists.map((a) => {
                const href = safeHref(a.url)
                return (
                  <li key={`${a.name}-${a.order}`}>
                    {href ? (
                      <a
                        href={href}
                        target="_blank"
                        rel="noreferrer"
                        className="underline underline-offset-4"
                      >
                        {a.name}
                      </a>
                    ) : (
                      a.name
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
        </>
      ) : null}

      {event.uris.length || event.tags.length ? (
        <>
          <Separator />
          <section className="flex flex-col gap-3">
            {event.uris.length ? (
              <div className="flex flex-col gap-1">
                {event.uris.map((u) => {
                  const href = safeHref(u.uri)
                  return href ? (
                    <a
                      key={u.uri}
                      href={href}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center gap-2 text-sm underline underline-offset-4"
                    >
                      <ExternalLink className="size-4 shrink-0" aria-hidden />
                      {u.name ?? u.uri}
                    </a>
                  ) : (
                    <span
                      key={u.uri}
                      className="flex items-center gap-2 text-sm text-muted-foreground"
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
                  <Badge key={t} variant="secondary">
                    {t}
                  </Badge>
                ))}
              </div>
            ) : null}
          </section>
        </>
      ) : null}
    </article>
  )
}
