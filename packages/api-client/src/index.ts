// The typed fetch client for the Hono API, written against @onandon/events-contracts
// and consumed by apps/web from both the browser and SSR. Isomorphic by rule:
// nothing node-only, nothing react, and no runtime import of @onandon/events-contracts
// — the contracts are types here, so no validator reaches the browser bundle.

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
