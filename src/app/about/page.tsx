import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "About · VENUE.events",
};

export default function AboutPage() {
  return (
    <div className="mx-auto w-full max-w-3xl px-6 py-10 space-y-6">
      <h1 className="text-3xl font-semibold tracking-tight">About</h1>
      <p className="text-muted-foreground">
        VENUE.events is a directory of events published to the AT Protocol under
        calendar event lexicons —{" "}
        <code className="rounded bg-muted px-1">community.lexicon.calendar.event</code>{" "}
        and{" "}
        <code className="rounded bg-muted px-1">events.smokesignal.calendar.event</code>{" "}
        (the schemas used by{" "}
        <a
          href="https://smokesignal.events"
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-4"
        >
          smokesignal.events
        </a>
        ). The site subscribes to the public ATProto{" "}
        <a
          href="https://github.com/bluesky-social/jetstream"
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-4"
        >
          jetstream
        </a>{" "}
        firehose, filters commits to those collections, and renders whatever
        venues and organizers publish to their PDS.
      </p>
      <p className="text-muted-foreground">
        Point at a different jetstream instance with{" "}
        <code className="rounded bg-muted px-1">JETSTREAM_HOST</code>, widen the
        replay window with{" "}
        <code className="rounded bg-muted px-1">JETSTREAM_HISTORY_DAYS</code>, or
        override the ingested collections with a comma-separated{" "}
        <code className="rounded bg-muted px-1">JETSTREAM_COLLECTIONS</code>.
      </p>
    </div>
  );
}
