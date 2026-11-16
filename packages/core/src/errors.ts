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
