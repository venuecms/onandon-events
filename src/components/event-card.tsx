import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { VenueEvent } from "@/lib/events/types";

function formatDate(iso: string) {
  const d = new Date(iso);
  return d.toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function EventCard({ event }: { event: VenueEvent }) {
  return (
    <Card className="border-black/10 dark:border-white/10">
      <CardHeader>
        <div className="text-xs uppercase tracking-widest text-muted-foreground">
          {formatDate(event.startsAt)}
        </div>
        <CardTitle className="text-xl">{event.title}</CardTitle>
        <CardDescription>
          {event.venue.name} · {event.venue.city}
          {event.venue.region ? `, ${event.venue.region}` : ""}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {event.description ? (
          <p className="text-sm text-muted-foreground">{event.description}</p>
        ) : null}
        {event.artists && event.artists.length > 0 ? (
          <p className="text-sm">{event.artists.join(" · ")}</p>
        ) : null}
        <div className="flex flex-wrap gap-1.5">
          {event.genres.map((g) => (
            <Badge key={g} variant="outline">
              {g}
            </Badge>
          ))}
        </div>
        {event.url ? (
          <a
            href={event.url}
            target="_blank"
            rel="noreferrer"
            className="text-sm underline underline-offset-4"
          >
            Details
          </a>
        ) : null}
      </CardContent>
    </Card>
  );
}
