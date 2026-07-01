"use server";

import { revalidatePath } from "next/cache";
import { addSubmittedEvent } from "@/lib/events/atproto";
import type { VenueEvent } from "@/lib/events/types";

export type SubmitState = {
  ok: boolean;
  error?: string;
};

function required(v: FormDataEntryValue | null): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t.length > 0 ? t : null;
}

export async function submitEvent(_: SubmitState, form: FormData): Promise<SubmitState> {
  const title = required(form.get("title"));
  const venueName = required(form.get("venueName"));
  const city = required(form.get("city"));
  const startsAt = required(form.get("startsAt"));
  if (!title || !venueName || !city || !startsAt) {
    return { ok: false, error: "Title, venue, city, and start time are required." };
  }
  const startsAtIso = new Date(startsAt).toISOString();
  if (Number.isNaN(new Date(startsAtIso).getTime())) {
    return { ok: false, error: "Invalid start time." };
  }
  const genresRaw = (form.get("genres") as string | null) ?? "";
  const artistsRaw = (form.get("artists") as string | null) ?? "";
  const event: VenueEvent = {
    uri: `local://submitted/${crypto.randomUUID()}`,
    title,
    description: required(form.get("description")) ?? undefined,
    startsAt: startsAtIso,
    venue: {
      name: venueName,
      city,
      region: required(form.get("region")) ?? undefined,
      country: required(form.get("country")) ?? undefined,
    },
    genres: genresRaw.split(",").map((s) => s.trim()).filter(Boolean),
    artists: artistsRaw
      ? artistsRaw.split(",").map((s) => s.trim()).filter(Boolean)
      : undefined,
    url: required(form.get("url")) ?? undefined,
    submittedBy: "anonymous",
  };
  addSubmittedEvent(event);
  revalidatePath("/");
  return { ok: true };
}
