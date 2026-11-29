// Isomorphic: nothing node-only or react, and @onandon/events-contracts as types only.

export { CLIENT_CALLS, uncoveredMethods } from './calls.ts'
export type { ClientCall } from './calls.ts'
export { createApiClient } from './client.ts'
export type { ApiClient, ClaimRequest, VenueEventsPage } from './client.ts'
export {
  ApiError,
  isApiError,
  isStatedByApi,
  problemError,
  UNSTATED_CODE,
} from './error.ts'
export { queryString } from './http.ts'
export type {
  ApiClientOptions,
  Query,
  QueryValue,
  RequestOptions,
} from './http.ts'
