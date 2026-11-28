// The event payloads, as inferred from the schemas in @onandon/events-contracts that
// describe them on the wire. Re-exported from here so the ~90 modules that
// read an event keep their import path, and so there is exactly one definition
// of each: a type the app narrowed on its own would drift from the one the API
// validates and the OpenAPI document publishes.
//
// Types only, plus the constants from the zod-free entry. The schemas
// themselves stay out: this module is imported by most of the client, and
// re-exporting a schema value here put zod in the browser bundle.
export type {
  CardEvent,
  EventArtist,
  EventExtras,
  EventFacet,
  EventFilters,
  EventImage,
  EventLocation,
  EventMode,
  EventUri,
  LeanEvent,
  VenueEvent,
} from '@onandon/events-contracts'

export {
  CARD_EVENT_OMITS,
  LEAN_EVENT_OMITS,
} from '@onandon/events-contracts/primitives'
