import type { VenueEvent } from "./types";

const days = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  d.setHours(20, 0, 0, 0);
  return d.toISOString();
};

export const MOCK_EVENTS: VenueEvent[] = [
  {
    uri: "at://did:plc:mock1/app.venue.event/1",
    title: "Basement Techno Night",
    description: "All-night warehouse rave with rotating residents.",
    startsAt: days(1),
    endsAt: days(2),
    venue: { name: "Nowadays", city: "Brooklyn", region: "NY", country: "US" },
    genres: ["Techno", "House"],
    artists: ["Aurora Halal", "DJ Voices"],
    url: "https://example.com/event/1",
  },
  {
    uri: "at://did:plc:mock1/app.venue.event/2",
    title: "Ambient Sunday",
    description: "Slow listening session with drone and modular acts.",
    startsAt: days(3),
    venue: { name: "Public Records", city: "Brooklyn", region: "NY", country: "US" },
    genres: ["Ambient", "Experimental"],
    artists: ["Kaitlyn Aurelia Smith"],
  },
  {
    uri: "at://did:plc:mock1/app.venue.event/3",
    title: "Punk Showcase",
    description: "Three-band bill from the local DIY scene.",
    startsAt: days(5),
    venue: { name: "The Smell", city: "Los Angeles", region: "CA", country: "US" },
    genres: ["Punk", "Hardcore"],
    artists: ["No Age", "Bratmobile"],
  },
  {
    uri: "at://did:plc:mock1/app.venue.event/4",
    title: "Jazz at Midnight",
    description: "Late-night quartet residency.",
    startsAt: days(6),
    venue: { name: "Smalls", city: "New York", region: "NY", country: "US" },
    genres: ["Jazz"],
    artists: ["Peter Bernstein Trio"],
  },
  {
    uri: "at://did:plc:mock1/app.venue.event/5",
    title: "Rooftop Disco",
    description: "Sunset to sunrise on the rooftop.",
    startsAt: days(8),
    venue: { name: "Elsewhere", city: "Brooklyn", region: "NY", country: "US" },
    genres: ["Disco", "House"],
    artists: ["Eli Escobar", "Analog Soul"],
  },
  {
    uri: "at://did:plc:mock1/app.venue.event/6",
    title: "Noise Fest",
    description: "Two-day festival of harsh noise and free improv.",
    startsAt: days(10),
    endsAt: days(12),
    venue: { name: "Zebulon", city: "Los Angeles", region: "CA", country: "US" },
    genres: ["Noise", "Experimental"],
  },
  {
    uri: "at://did:plc:mock1/app.venue.event/7",
    title: "Indie Rock Bill",
    description: "Four-band lineup.",
    startsAt: days(12),
    venue: { name: "The Echo", city: "Los Angeles", region: "CA", country: "US" },
    genres: ["Indie", "Rock"],
  },
  {
    uri: "at://did:plc:mock1/app.venue.event/8",
    title: "Warehouse Drum & Bass",
    description: "Underground DnB night with international bookings.",
    startsAt: days(14),
    venue: { name: "Fold", city: "London", country: "UK" },
    genres: ["Drum & Bass", "Jungle"],
  },
];
