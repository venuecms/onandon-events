// The event payloads, defined once in @onandon/events-contracts by the schemas that
// validate them on the wire, and re-exported here so this package's ~40
// readers keep their import path. A type the store narrowed on its
// own would drift from the one the API validates and the OpenAPI document
// publishes, and the drift would only surface as a wrong response.
//
// Types through the root entry, the omit masks through the zod-free one: a
// value re-exported from the root would pull zod into anything that imports
// an event type.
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
