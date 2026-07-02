import type { EventFilters, VenueEvent } from "./types";

export function filterEvents(events: VenueEvent[], f: EventFilters): VenueEvent[] {
  const q = f.q?.trim().toLowerCase();
  const location = f.location && f.location !== "all" ? f.location.toLowerCase() : null;
  const mode = f.mode && f.mode !== "all" ? f.mode.toLowerCase() : null;
  const tag = f.tag && f.tag !== "all" ? f.tag.toLowerCase() : null;

  return events.filter((e) => {
    if (mode && (e.mode ?? "").toLowerCase() !== mode) return false;
    if (tag) {
      const hasTag = e.tags.some((t) => t.toLowerCase() === tag);
      if (!hasTag) return false;
    }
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
        ...e.tags,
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
  for (const e of events) {
    for (const l of e.locations) {
      if (l.name) locations.add(l.name);
    }
    if (e.mode) modes.add(e.mode);
    for (const t of e.tags) tags.add(t);
  }
  return {
    locations: [...locations].sort((a, b) => a.localeCompare(b)),
    modes: [...modes].sort(),
    tags: [...tags].sort((a, b) => a.localeCompare(b)),
  };
}
