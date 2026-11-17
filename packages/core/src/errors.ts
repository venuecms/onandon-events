// The refusals a write in this package can answer with, as types rather than
// as `new Error(message)`. The message is the same sentence apps/web has
// always shown; what the class adds is a status an HTTP adapter can map
// without matching on prose.

/** The viewer has to be signed in, and is not. */
export class SignInRequiredError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SignInRequiredError'
  }
}

/**
 * The thing being written about is not in the index.
 *
 * A gate, not a lookup failure: a write names a subject by (did, rkey) or by
 * DID, and these endpoints are public, so an unknown one must not be written
 * into the viewer's repo on their say-so.
 */
export class SubjectNotFoundError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SubjectNotFoundError'
  }
}

/**
 * The write is well-formed and the index still would not carry it.
 *
 * Composing an event is the one write whose subject is the record itself, so
 * it is the one that can be refused for what it says rather than for who is
 * asking: an event outside the ingest horizon is published and then invisible,
 * and the author is sent to a page that cannot serve it.
 */
export class UnlistableEventError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UnlistableEventError'
  }
}

/**
 * The address lookup did not happen: the geocoder was unreachable, slow, or
 * answered with a status.
 *
 * Distinct from an empty result, which is the provider successfully knowing
 * nowhere by that name. A viewer retypes the address for one and presses the
 * button again for the other, so the two cannot be the same answer.
 */
export class GeocodeUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GeocodeUnavailableError'
  }
}

/**
 * The viewer is signed in, and it is still not their record to write.
 *
 * Distinct from SignInRequiredError because signing in again is no remedy:
 * you claim a venue by being signed in *as* that DID.
 */
export class VenueNotOwnedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'VenueNotOwnedError'
  }
}
