import type { EventFilters, VenueEvent } from "./types";

export function filterEvents(events: VenueEvent[], f: EventFilters): VenueEvent[] {
  const q = f.q?.trim().toLowerCase();
  const location = f.location && f.location !== "all" ? f.location.toLowerCase() : null;
  const mode = f.mode && f.mode !== "all" ? f.mode.toLowerCase() : null;

  return events.filter((e) => {
    if (mode && (e.mode ?? "").toLowerCase() !== mode) return false;
    if (location) {
      const hasLoc = e.locations.some((l) =>
        (l.name ?? "").toLowerCase().includes(location),
      );
      if (!hasLoc) return false;
    }
    if (q) {
      const hay = [
        e.name,
        e.description ?? "",
        ...e.locations.map((l) => l.name ?? ""),
        ...e.uris.map((u) => u.name ?? u.uri),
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
  for (const e of events) {
    for (const l of e.locations) {
      if (l.name) locations.add(l.name);
    }
    if (e.mode) modes.add(e.mode);
  }
  return {
    locations: [...locations].sort((a, b) => a.localeCompare(b)),
    modes: [...modes].sort(),
  };
}
