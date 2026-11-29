export class SignInRequiredError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SignInRequiredError'
  }
}

/** A gate: these endpoints are public, so an unknown subject must not be written. */
export class SubjectNotFoundError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SubjectNotFoundError'
  }
}

/** An event outside the ingest horizon: published, then invisible on its own page. */
export class UnlistableEventError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UnlistableEventError'
  }
}

/** The geocoder was unreachable — distinct from an empty result. */
export class GeocodeUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GeocodeUnavailableError'
  }
}

/** This service is holding the provider's rate ceiling; the provider did not fail. */
export class GeocodeBusyError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GeocodeBusyError'
  }
}

export class VenueNotOwnedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'VenueNotOwnedError'
  }
}

export class EventNotOwnedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EventNotOwnedError'
  }
}
