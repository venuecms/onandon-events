import { Link } from '@tanstack/react-router'
import { CalendarDays, MapPin, Users } from 'lucide-react'
import { Badge } from '#/components/ui/badge'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#/components/ui/card'
import type { EventLocation, VenueEvent } from '#/lib/events/types'

export function formatEventDate(iso: string | undefined): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export function locationLabel(locations: EventLocation[]): string | null {
  for (const l of locations) {
    const parts = [l.name, l.locality, l.country].filter((v): v is string =>
      Boolean(v),
    )
    if (parts.length) return parts.join(', ')
  }
  return null
}

export function EventCard({ event }: { event: VenueEvent }) {
  const when = formatEventDate(event.startsAt)
  const where = locationLabel(event.locations)
  const artists = (event.artists ?? []).map((a) => a.name)

  return (
    <Link
      to="/events/$did/$rkey"
      params={{ did: event.did, rkey: event.rkey }}
      className="block transition-transform hover:-translate-y-0.5"
    >
      <Card className="h-full">
        <CardHeader>
          <CardTitle className="line-clamp-2 text-base">{event.name}</CardTitle>
          {event.description ? (
            <CardDescription className="line-clamp-2">
              {event.description}
            </CardDescription>
          ) : null}
        </CardHeader>
        <CardContent className="flex flex-col gap-2 text-sm text-muted-foreground">
          {when ? (
            <span
              className="flex items-center gap-2"
              // Locale-formatted on both server and client; the viewer's
              // timezone legitimately differs from the server's.
              suppressHydrationWarning
            >
              <CalendarDays className="size-4 shrink-0" aria-hidden />
              {when}
            </span>
          ) : null}
          {where ? (
            <span className="flex items-center gap-2">
              <MapPin className="size-4 shrink-0" aria-hidden />
              {where}
            </span>
          ) : null}
          {artists.length ? (
            <span className="flex items-center gap-2">
              <Users className="size-4 shrink-0" aria-hidden />
              <span className="line-clamp-1">{artists.join(', ')}</span>
            </span>
          ) : null}
          {event.tags.length ? (
            <span className="flex flex-wrap gap-1 pt-1">
              {event.tags.slice(0, 4).map((t) => (
                <Badge key={t} variant="secondary">
                  {t}
                </Badge>
              ))}
            </span>
          ) : null}
        </CardContent>
      </Card>
    </Link>
  )
}
