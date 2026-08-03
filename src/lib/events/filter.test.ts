import { describe, expect, it } from "vitest";
import { collectFacets, filterEvents } from "./filter";
import type { VenueEvent } from "./types";

function makeEvent(overrides: Partial<VenueEvent>): VenueEvent {
  return {
    uri: `at://did:plc:test/community.lexicon.calendar.event/${overrides.rkey ?? "rk"}`,
    did: "did:plc:test",
    rkey: "rk",
    name: "Event",
    createdAt: "2026-08-01T00:00:00.000Z",
    locations: [],
    uris: [],
    tags: [],
    source: "atproto",
    ...overrides,
  };
}

const berlin = makeEvent({
  rkey: "berlin",
  name: "Berlin Noise Night",
  locations: [
    { locality: "Berlin", country: "DE", name: "Berghain" },
    { latitude: "52.52", longitude: "13.405" },
  ],
  artists: [
    { name: "Kali Malone", order: 0 },
    { name: "Ellen Arkbro", order: 1 },
  ],
  tags: ["drone"],
});

const stockholm = makeEvent({
  rkey: "sthlm",
  name: "Stockholm Show",
  locations: [
    { locality: "Stockholm", country: "SE", latitude: "59.315", longitude: "18.032" },
  ],
  artists: [{ name: "Kali Malone", order: 0 }],
});

const virtual = makeEvent({
  rkey: "virt",
  name: "Online Stream",
  mode: "virtual",
});

const all = [berlin, stockholm, virtual];

describe("filterEvents", () => {
  it("filters by artist name case-insensitively", () => {
    expect(filterEvents(all, { artist: "kali malone" })).toEqual([
      berlin,
      stockholm,
    ]);
    expect(filterEvents(all, { artist: "Ellen Arkbro" })).toEqual([berlin]);
  });

  it("matches location filter against locality and country", () => {
    expect(filterEvents(all, { location: "berlin" })).toEqual([berlin]);
    expect(filterEvents(all, { location: "SE" })).toEqual([stockholm]);
  });

  it("filters by proximity to a point", () => {
    // ~5km from Berlin center: only the Berlin event is within 50km.
    expect(filterEvents(all, { lat: "52.5", lng: "13.45" })).toEqual([berlin]);
    // Huge radius covers both geo-tagged events.
    expect(
      filterEvents(all, { lat: "52.5", lng: "13.45", radius: "2000" }),
    ).toEqual([berlin, stockholm]);
  });

  it("ignores invalid geo params", () => {
    expect(filterEvents(all, { lat: "abc", lng: "13.45" })).toEqual(all);
  });

  it("free-text search matches artist names", () => {
    expect(filterEvents(all, { q: "arkbro" })).toEqual([berlin]);
  });

  it("free-text search matches locality", () => {
    expect(filterEvents(all, { q: "stockholm" })).toEqual([stockholm]);
  });
});

describe("collectFacets", () => {
  it("collects artists and location names, localities, and countries", () => {
    const facets = collectFacets(all);
    expect(facets.artists).toEqual(["Ellen Arkbro", "Kali Malone"]);
    expect(facets.locations).toContain("Berghain");
    expect(facets.locations).toContain("Berlin");
    expect(facets.locations).toContain("SE");
    expect(facets.modes).toEqual(["virtual"]);
    expect(facets.tags).toEqual(["drone"]);
  });
});
