export type EventMode = "inperson" | "virtual" | "hybrid";

export type EventLocation = {
  name?: string;
  latitude?: string;
  longitude?: string;
};

export type EventUri = {
  uri: string;
  name?: string;
};

export type VenueEvent = {
  uri: string;
  cid?: string;
  did: string;
  rkey: string;
  name: string;
  description?: string;
  createdAt: string;
  startsAt?: string;
  endsAt?: string;
  mode?: EventMode;
  status?: string;
  locations: EventLocation[];
  uris: EventUri[];
  tags: string[];
  source: "atproto" | "local";
};

export type EventFilters = {
  q?: string;
  location?: string;
  mode?: string;
  tag?: string;
};
