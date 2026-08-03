import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { EventLocation, VenueEvent } from "@/lib/events/types";
import { safeHref } from "@/lib/url";

function formatDate(iso?: string) {
  if (!iso) return "TBA";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "TBA";
  return d.toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function truncate(text: string, max = 240) {
  const stripped = text.replace(/\s+/g, " ").trim();
  return stripped.length > max ? stripped.slice(0, max - 1) + "…" : stripped;
}

function formatLocation(locations: EventLocation[]): string | undefined {
  const parts: string[] = [];
  const name = locations.find((l) => l.name)?.name;
  if (name) parts.push(name);
  const locality = locations.find((l) => l.locality)?.locality;
  if (locality && locality !== name) parts.push(locality);
  const country = locations.find((l) => l.country)?.country;
  if (country) parts.push(country);
  return parts.length ? parts.join(", ") : undefined;
}

const MODE_LABEL: Record<string, string> = {
  inperson: "In-person",
  virtual: "Virtual",
  hybrid: "Hybrid",
};

export function EventCard({ event }: { event: VenueEvent }) {
  const locationLabel = formatLocation(event.locations);
  const primaryUri = event.uris[0];
  const primaryHref = safeHref(primaryUri?.uri);
  const artists = event.artists ?? [];
  return (
    <Card className="border-black/10 dark:border-white/10">
      <CardHeader>
        <div className="text-xs uppercase tracking-widest text-muted-foreground">
          {formatDate(event.startsAt)}
        </div>
        <CardTitle className="text-xl">{event.name}</CardTitle>
        <CardDescription>
          {locationLabel ??
            (event.mode ? MODE_LABEL[event.mode] ?? event.mode : "Location TBA")}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {artists.length > 0 ? (
          <div className="text-sm">
            <span className="text-muted-foreground">With </span>
            {artists.map((a, i) => {
              const href = safeHref(a.url);
              return (
                <span key={`${a.name}-${i}`}>
                  {i > 0 ? ", " : null}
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
                </span>
              );
            })}
          </div>
        ) : null}
        {event.description ? (
          <p className="text-sm text-muted-foreground">{truncate(event.description)}</p>
        ) : null}
        <div className="flex flex-wrap gap-1.5">
          {event.mode ? (
            <Badge variant="outline">{MODE_LABEL[event.mode] ?? event.mode}</Badge>
          ) : null}
          {event.source === "local" ? <Badge variant="outline">Local</Badge> : null}
          {event.tags.map((t) => (
            <a
              key={t}
              href={`/?tag=${encodeURIComponent(t)}`}
              className="no-underline"
            >
              <Badge variant="secondary">#{t}</Badge>
            </a>
          ))}
        </div>
        {primaryHref ? (
          <a
            href={primaryHref}
            target="_blank"
            rel="noreferrer"
            className="text-sm underline underline-offset-4"
          >
            {primaryUri?.name || "Details"}
          </a>
        ) : null}
      </CardContent>
    </Card>
  );
}
