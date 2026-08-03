import { Suspense } from "react";
import { EventCard } from "@/components/event-card";
import { EventFilters } from "@/components/event-filters";
import { getAllEvents } from "@/lib/events/jetstream";
import { collectFacets, filterEvents } from "@/lib/events/filter";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{
  q?: string;
  location?: string;
  mode?: string;
  tag?: string;
  artist?: string;
  lat?: string;
  lng?: string;
  radius?: string;
}>;

export default async function Home({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const events = await getAllEvents();
  const facets = collectFacets(events);
  const visible = filterEvents(events, sp);

  return (
    <div className="mx-auto w-full max-w-6xl px-6 py-10 space-y-8">
      <section className="space-y-3">
        <h1 className="text-4xl font-semibold tracking-tight">Live events</h1>
        <p className="max-w-2xl text-muted-foreground">
          Live <code>community.lexicon.calendar.event</code> records streamed from
          the ATProto jetstream, enriched with artist line-ups from Venue
          sidecar records. Filter by artist, location, distance, or attendance
          mode. Got a show?{" "}
          <a href="/submit" className="underline underline-offset-4">
            Add it here
          </a>
          .
        </p>
      </section>

      <Suspense fallback={null}>
        <EventFilters facets={facets} />
      </Suspense>

      <section>
        <div className="mb-4 text-sm text-muted-foreground">
          {visible.length} event{visible.length === 1 ? "" : "s"}
        </div>
        {visible.length === 0 ? (
          <div className="rounded-lg border border-dashed border-black/15 dark:border-white/15 p-10 text-center text-muted-foreground">
            No events match those filters.
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {visible.map((e) => (
              <EventCard key={e.uri} event={e} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
