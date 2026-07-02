"use server";

import { revalidatePath } from "next/cache";
import { addLocalEvent } from "@/lib/events/jetstream";
import type { EventMode, VenueEvent } from "@/lib/events/types";

export type SubmitState = {
  ok: boolean;
  error?: string;
};

function required(v: FormDataEntryValue | null): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t.length > 0 ? t : null;
}

const MODES = new Set<EventMode>(["inperson", "virtual", "hybrid"]);

export async function submitEvent(_: SubmitState, form: FormData): Promise<SubmitState> {
  const name = required(form.get("name"));
  const startsAtRaw = required(form.get("startsAt"));
  if (!name) {
    return { ok: false, error: "Event name is required." };
  }
  let startsAt: string | undefined;
  if (startsAtRaw) {
    const parsed = new Date(startsAtRaw);
    if (Number.isNaN(parsed.getTime())) return { ok: false, error: "Invalid start time." };
    startsAt = parsed.toISOString();
  }
  const modeRaw = required(form.get("mode"));
  const mode = modeRaw && MODES.has(modeRaw as EventMode) ? (modeRaw as EventMode) : undefined;
  const locationName = required(form.get("locationName"));
  const url = required(form.get("url"));
  const tagsRaw = required(form.get("tags"));
  const tags = tagsRaw
    ? [
        ...new Set(
          tagsRaw
            .split(",")
            .map((t) => t.trim().replace(/^#/, ""))
            .filter((t) => t.length > 0),
        ),
      ]
    : [];
  const rkey = `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const event: VenueEvent = {
    uri: `at://local/${rkey}`,
    did: "local",
    rkey,
    name,
    description: required(form.get("description")) ?? undefined,
    createdAt: new Date().toISOString(),
    startsAt,
    mode,
    locations: locationName ? [{ name: locationName }] : [],
    uris: url ? [{ uri: url }] : [],
    tags,
    source: "local",
  };
  await addLocalEvent(event);
  revalidatePath("/");
  return { ok: true };
}
