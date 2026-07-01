import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "About · VENUE.events",
};

export default function AboutPage() {
  return (
    <div className="mx-auto w-full max-w-3xl px-6 py-10 space-y-6">
      <h1 className="text-3xl font-semibold tracking-tight">About</h1>
      <p className="text-muted-foreground">
        VENUE.events is a directory of live music events published to the AT Protocol.
        Venues publish shows to their PDS using the Platform tools; this site aggregates
        and lets people discover, filter, and add their own.
      </p>
      <p className="text-muted-foreground">
        Set <code className="rounded bg-muted px-1">ATPROTO_APPVIEW_URL</code> and{" "}
        <code className="rounded bg-muted px-1">ATPROTO_EVENT_REPO</code> to point at a live
        AT Proto repo. Without those, the site serves demo events.
      </p>
    </div>
  );
}
