import type { EventFilters, EventLocation, VenueEvent } from "./types";

const DEFAULT_RADIUS_KM = 50;
const EARTH_RADIUS_KM = 6371;

function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(a));
}

function locationText(l: EventLocation): string[] {
  return [l.name, l.locality, l.region, l.country].filter(
    (v): v is string => Boolean(v),
  );
}

export function filterEvents(events: VenueEvent[], f: EventFilters): VenueEvent[] {
  const q = f.q?.trim().toLowerCase();
  const location = f.location && f.location !== "all" ? f.location.toLowerCase() : null;
  const mode = f.mode && f.mode !== "all" ? f.mode.toLowerCase() : null;
  const tag = f.tag && f.tag !== "all" ? f.tag.toLowerCase() : null;
  const artist = f.artist && f.artist !== "all" ? f.artist.toLowerCase() : null;

  const lat = f.lat ? Number(f.lat) : NaN;
  const lng = f.lng ? Number(f.lng) : NaN;
  const near = Number.isFinite(lat) && Number.isFinite(lng);
  const radiusRaw = f.radius ? Number(f.radius) : NaN;
  const radiusKm =
    Number.isFinite(radiusRaw) && radiusRaw > 0 ? radiusRaw : DEFAULT_RADIUS_KM;

  return events.filter((e) => {
    if (mode && (e.mode ?? "").toLowerCase() !== mode) return false;
    if (tag) {
      const hasTag = e.tags.some((t) => t.toLowerCase() === tag);
      if (!hasTag) return false;
    }
    if (artist) {
      const hasArtist = (e.artists ?? []).some(
        (a) => a.name.toLowerCase() === artist,
      );
      if (!hasArtist) return false;
    }
    if (location) {
      const hasLoc = e.locations.some((l) =>
        locationText(l).some((v) => v.toLowerCase().includes(location)),
      );
      if (!hasLoc) return false;
    }
    if (near) {
      const within = e.locations.some((l) => {
        if (!l.latitude || !l.longitude) return false;
        const la = Number(l.latitude);
        const lo = Number(l.longitude);
        if (!Number.isFinite(la) || !Number.isFinite(lo)) return false;
        return haversineKm(lat, lng, la, lo) <= radiusKm;
      });
      if (!within) return false;
    }
    if (q) {
      const hay = [
        e.name,
        e.description ?? "",
        ...e.locations.flatMap(locationText),
        ...e.uris.map((u) => u.name ?? u.uri),
        ...e.tags,
        ...(e.artists ?? []).map((a) => a.name),
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function collectFacets(events: VenueEvent[]) {
  const locations = new Set<string>();
  const modes = new Set<string>();
  const tags = new Set<string>();
  const artists = new Set<string>();
  for (const e of events) {
    for (const l of e.locations) {
      if (l.name) locations.add(l.name);
      if (l.locality) locations.add(l.locality);
      if (l.country) locations.add(l.country);
    }
    if (e.mode) modes.add(e.mode);
    for (const t of e.tags) tags.add(t);
    for (const a of e.artists ?? []) artists.add(a.name);
  }
  return {
    locations: [...locations].sort((a, b) => a.localeCompare(b)),
    modes: [...modes].sort(),
    tags: [...tags].sort((a, b) => a.localeCompare(b)),
    artists: [...artists].sort((a, b) => a.localeCompare(b)),
  };
}
