import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { VenueEvent } from "@/lib/events/types";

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

const MODE_LABEL: Record<string, string> = {
  inperson: "In-person",
  virtual: "Virtual",
  hybrid: "Hybrid",
};

export function EventCard({ event }: { event: VenueEvent }) {
  const firstLoc = event.locations.find((l) => l.name)?.name;
  const primaryUri = event.uris[0];
  return (
    <Card className="border-black/10 dark:border-white/10">
      <CardHeader>
        <div className="text-xs uppercase tracking-widest text-muted-foreground">
          {formatDate(event.startsAt)}
        </div>
        <CardTitle className="text-xl">{event.name}</CardTitle>
        <CardDescription>
          {firstLoc ?? (event.mode ? MODE_LABEL[event.mode] ?? event.mode : "Location TBA")}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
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
        {primaryUri ? (
          <a
            href={primaryUri.uri}
            target="_blank"
            rel="noreferrer"
            className="text-sm underline underline-offset-4"
          >
            {primaryUri.name || "Details"}
          </a>
        ) : null}
      </CardContent>
    </Card>
  );
}
