export type EventMode = "inperson" | "virtual" | "hybrid";

export type EventLocation = {
  name?: string;
  latitude?: string;
  longitude?: string;
  street?: string;
  locality?: string;
  region?: string;
  country?: string;
  postalCode?: string;
};

export type EventUri = {
  uri: string;
  name?: string;
};

// Artist from the com.venuecms.event.extras sidecar record. `uri` is a strong
// at:// ref when the artist profile is independently published.
export type EventArtist = {
  name: string;
  order: number;
  url?: string;
  image?: string;
  uri?: string;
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
  artists?: EventArtist[];
  source: "atproto" | "local";
};

export type EventFilters = {
  q?: string;
  location?: string;
  mode?: string;
  tag?: string;
  artist?: string;
  lat?: string;
  lng?: string;
  radius?: string;
};
