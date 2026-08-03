import { describe, expect, it } from "vitest";
import {
  EXTRAS_COLLECTION,
  extrasTargetUri,
  toArtists,
  toEvent,
  toLocations,
} from "./parse";

describe("toLocations", () => {
  it("parses community.lexicon.location.address entries", () => {
    const locations = toLocations([
      {
        $type: "community.lexicon.location.address",
        country: "SE",
        street: "Bergsunds Strand 43",
        locality: "Stockholm",
        region: "Stockholm",
        postalCode: "117 38",
        name: "Fylkingen",
      },
    ]);
    expect(locations).toEqual([
      {
        name: "Fylkingen",
        street: "Bergsunds Strand 43",
        locality: "Stockholm",
        region: "Stockholm",
        country: "SE",
        postalCode: "117 38",
      },
    ]);
  });

  it("parses community.lexicon.location.geo entries", () => {
    const locations = toLocations([
      {
        $type: "community.lexicon.location.geo",
        latitude: "59.315",
        longitude: "18.032",
        name: "Fylkingen",
      },
    ]);
    expect(locations).toEqual([
      { name: "Fylkingen", latitude: "59.315", longitude: "18.032" },
    ]);
  });

  it("keeps legacy name-only entries and skips empty ones", () => {
    expect(toLocations([{ name: "Somewhere" }, {}, "nope", null])).toEqual([
      { name: "Somewhere" },
    ]);
  });
});

describe("toArtists", () => {
  it("sanitizes names and sorts by order", () => {
    const artists = toArtists([
      { name: "  Beta  ", order: 1, url: "https://beta.example" },
      { name: "Alpha", order: 0, image: "https://img.example/a.jpg" },
      { name: "", order: 2 },
      { name: 42 },
      null,
    ]);
    expect(artists).toEqual([
      { name: "Alpha", order: 0, image: "https://img.example/a.jpg" },
      { name: "Beta", order: 1, url: "https://beta.example" },
    ]);
  });

  it("defaults order to array index", () => {
    const artists = toArtists([{ name: "First" }, { name: "Second" }]);
    expect(artists.map((a) => a.order)).toEqual([0, 1]);
  });

  it("returns empty for non-arrays", () => {
    expect(toArtists(undefined)).toEqual([]);
    expect(toArtists("x")).toEqual([]);
  });
});

describe("extrasTargetUri", () => {
  it("prefers the record's event strong ref", () => {
    const uri = extrasTargetUri("did:plc:abc", "rkey1", {
      $type: EXTRAS_COLLECTION,
      event: "at://did:plc:abc/community.lexicon.calendar.event/other",
    });
    expect(uri).toBe("at://did:plc:abc/community.lexicon.calendar.event/other");
  });

  it("falls back to the same-rkey calendar event uri", () => {
    const uri = extrasTargetUri("did:plc:abc", "rkey1", {});
    expect(uri).toBe("at://did:plc:abc/community.lexicon.calendar.event/rkey1");
  });

  it("ignores non-at:// event values", () => {
    const uri = extrasTargetUri("did:plc:abc", "rkey1", {
      event: "https://example.com",
    });
    expect(uri).toBe("at://did:plc:abc/community.lexicon.calendar.event/rkey1");
  });
});

describe("toEvent", () => {
  it("maps a calendar event with rich locations", () => {
    const event = toEvent(
      "community.lexicon.calendar.event",
      "did:plc:abc",
      "rkey1",
      "cid1",
      {
        name: "Concert",
        createdAt: "2026-08-01T00:00:00.000Z",
        startsAt: "2026-09-01T19:00:00.000Z",
        locations: [
          {
            $type: "community.lexicon.location.address",
            country: "DE",
            locality: "Berlin",
          },
          {
            $type: "community.lexicon.location.geo",
            latitude: "52.52",
            longitude: "13.405",
          },
        ],
      },
    );
    expect(event).not.toBeNull();
    expect(event?.locations).toEqual([
      { locality: "Berlin", country: "DE" },
      { latitude: "52.52", longitude: "13.405" },
    ]);
  });

  it("rejects records without name or createdAt", () => {
    expect(
      toEvent("community.lexicon.calendar.event", "did", "rk", undefined, {
        name: "x",
      }),
    ).toBeNull();
  });
});
