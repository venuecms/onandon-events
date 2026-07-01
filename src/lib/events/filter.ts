import type { EventFilters, VenueEvent } from "./types";

export function filterEvents(events: VenueEvent[], f: EventFilters): VenueEvent[] {
  const q = f.q?.trim().toLowerCase();
  const genre = f.genre && f.genre !== "all" ? f.genre.toLowerCase() : null;
  const city = f.city && f.city !== "all" ? f.city.toLowerCase() : null;
  const venue = f.venue && f.venue !== "all" ? f.venue.toLowerCase() : null;

  return events.filter((e) => {
    if (genre && !e.genres.some((g) => g.toLowerCase() === genre)) return false;
    if (city && e.venue.city.toLowerCase() !== city) return false;
    if (venue && e.venue.name.toLowerCase() !== venue) return false;
    if (q) {
      const hay = [
        e.title,
        e.description ?? "",
        e.venue.name,
        e.venue.city,
        ...(e.artists ?? []),
        ...e.genres,
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function collectFacets(events: VenueEvent[]) {
  const genres = new Set<string>();
  const cities = new Set<string>();
  const venues = new Set<string>();
  for (const e of events) {
    e.genres.forEach((g) => genres.add(g));
    cities.add(e.venue.city);
    venues.add(e.venue.name);
  }
  const sort = (s: Set<string>) => [...s].sort((a, b) => a.localeCompare(b));
  return { genres: sort(genres), cities: sort(cities), venues: sort(venues) };
}
