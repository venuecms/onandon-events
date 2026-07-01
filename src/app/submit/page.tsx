import type { Metadata } from "next";
import { SubmitForm } from "./submit-form";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Submit an event · VENUE.events",
};

export default function SubmitPage() {
  return (
    <div className="mx-auto w-full max-w-3xl px-6 py-10 space-y-8">
      <section className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">Submit an event</h1>
        <p className="text-muted-foreground">
          Add a show that hasn&apos;t been published to AT Proto yet. This MVP stores
          submissions in memory; production would sign and publish to your PDS.
        </p>
      </section>
      <SubmitForm />
    </div>
  );
}
