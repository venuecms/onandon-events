"use client";

import Link from "next/link";
import { useFormState, useFormStatus } from "react-dom";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { submitEvent, type SubmitState } from "./actions";

const initial: SubmitState = { ok: false };

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending}>
      {pending ? "Submitting…" : "Submit event"}
    </Button>
  );
}

export function SubmitForm() {
  const [state, formAction] = useFormState(submitEvent, initial);

  if (state.ok) {
    return (
      <div className="space-y-4 rounded-lg border border-black/10 dark:border-white/10 p-8">
        <h2 className="text-xl font-semibold">Event submitted</h2>
        <p className="text-muted-foreground">
          Your event is now on the listings. In production, submissions would be signed and
          published to your AT Protocol PDS.
        </p>
        <div className="flex gap-2">
          <Link href="/" className={buttonVariants()}>
            Back to listings
          </Link>
          <Link href="/submit" className={buttonVariants({ variant: "outline" })}>
            Add another
          </Link>
        </div>
      </div>
    );
  }

  return (
    <form action={formAction} className="space-y-6">
      <div className="grid gap-4 md:grid-cols-2">
        <Field name="title" label="Event title" required />
        <Field name="startsAt" label="Starts at" type="datetime-local" required />
        <Field name="venueName" label="Venue name" required />
        <Field name="city" label="City" required />
        <Field name="region" label="State / region" />
        <Field name="country" label="Country" />
        <Field name="genres" label="Genres (comma-separated)" placeholder="Techno, House" />
        <Field name="artists" label="Artists (comma-separated)" placeholder="Aurora Halal, DJ Voices" />
        <Field name="url" label="URL" placeholder="https://…" type="url" />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="description">Description</Label>
        <Textarea id="description" name="description" rows={4} />
      </div>
      {state.error ? <p className="text-sm text-red-500">{state.error}</p> : null}
      <div className="flex gap-2">
        <SubmitButton />
        <Link href="/" className={buttonVariants({ variant: "outline" })}>
          Cancel
        </Link>
      </div>
    </form>
  );
}

function Field({
  name,
  label,
  type = "text",
  required,
  placeholder,
}: {
  name: string;
  label: string;
  type?: string;
  required?: boolean;
  placeholder?: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={name}>
        {label}
        {required ? <span className="text-muted-foreground"> *</span> : null}
      </Label>
      <Input id={name} name={name} type={type} required={required} placeholder={placeholder} />
    </div>
  );
}
