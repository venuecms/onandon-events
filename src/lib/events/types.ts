export type VenueEvent = {
  uri: string;
  cid?: string;
  title: string;
  description?: string;
  startsAt: string;
  endsAt?: string;
  venue: {
    name: string;
    city: string;
    region?: string;
    country?: string;
  };
  genres: string[];
  artists?: string[];
  url?: string;
  submittedBy?: string;
};

export type EventFilters = {
  q?: string;
  genre?: string;
  city?: string;
  venue?: string;
};
