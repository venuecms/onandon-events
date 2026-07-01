import type { VenueEvent } from "./types";
import { MOCK_EVENTS } from "./mock";

const ENDPOINT = process.env.ATPROTO_APPVIEW_URL;
const COLLECTION = process.env.ATPROTO_EVENT_COLLECTION ?? "app.venue.event";
const REPO = process.env.ATPROTO_EVENT_REPO;

type ListRecordsResponse = {
  records: Array<{
    uri: string;
    cid: string;
    value: Record<string, unknown>;
  }>;
  cursor?: string;
};

function toEvent(uri: string, cid: string, value: Record<string, unknown>): VenueEvent | null {
  const title = typeof value.title === "string" ? value.title : null;
  const startsAt = typeof value.startsAt === "string" ? value.startsAt : null;
  if (!title || !startsAt) return null;
  const venue = (value.venue ?? {}) as Record<string, unknown>;
  return {
    uri,
    cid,
    title,
    description: typeof value.description === "string" ? value.description : undefined,
    startsAt,
    endsAt: typeof value.endsAt === "string" ? value.endsAt : undefined,
    venue: {
      name: typeof venue.name === "string" ? venue.name : "Unknown venue",
      city: typeof venue.city === "string" ? venue.city : "Unknown",
      region: typeof venue.region === "string" ? venue.region : undefined,
      country: typeof venue.country === "string" ? venue.country : undefined,
    },
    genres: Array.isArray(value.genres) ? value.genres.filter((g): g is string => typeof g === "string") : [],
    artists: Array.isArray(value.artists) ? value.artists.filter((a): a is string => typeof a === "string") : undefined,
    url: typeof value.url === "string" ? value.url : undefined,
  };
}

export async function fetchAtProtoEvents(): Promise<VenueEvent[]> {
  if (!ENDPOINT || !REPO) return [];
  const params = new URLSearchParams({ repo: REPO, collection: COLLECTION, limit: "100" });
  const url = `${ENDPOINT.replace(/\/$/, "")}/xrpc/com.atproto.repo.listRecords?${params}`;
  const res = await fetch(url, { next: { revalidate: 60 } });
  if (!res.ok) return [];
  const data = (await res.json()) as ListRecordsResponse;
  return data.records
    .map((r) => toEvent(r.uri, r.cid, r.value))
    .filter((e): e is VenueEvent => e !== null);
}

let SUBMITTED: VenueEvent[] = [];

export function addSubmittedEvent(event: VenueEvent) {
  SUBMITTED = [event, ...SUBMITTED];
}

export function getSubmittedEvents(): VenueEvent[] {
  return SUBMITTED;
}

export async function getAllEvents(): Promise<VenueEvent[]> {
  const upstream = await fetchAtProtoEvents();
  const base = upstream.length > 0 ? upstream : MOCK_EVENTS;
  return [...getSubmittedEvents(), ...base].sort(
    (a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime(),
  );
}
