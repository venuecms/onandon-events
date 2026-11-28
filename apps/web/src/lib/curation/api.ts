import { api } from '#/lib/api/client'
import type { RequestOptions } from '@onandon/events-api-client'
import type {
  EarlierFeedPayload,
  EarlierInput,
  EventFilters,
  FeedPayload,
  FollowInput,
  ForYouPayload,
  SaveInput,
  SavedPayload,
} from '@onandon/events-contracts'

// What these payloads are and why none of them may be cached lives in
// @onandon/events-core/curation/for-you, which the API serves them from.

export function submitSave(input: SaveInput): Promise<{ saved: boolean }> {
  return api().curation.save(input)
}

export function submitFollow(
  input: FollowInput,
): Promise<{ following: boolean }> {
  return api().curation.follow(input)
}

export function fetchSaved(options?: RequestOptions): Promise<SavedPayload> {
  return api().curation.saved(options)
}

export function fetchForYou(options?: RequestOptions): Promise<ForYouPayload> {
  return api().curation.forYou(options)
}

export function fetchForYouEarlier(
  input: EarlierInput,
  options?: RequestOptions,
): Promise<EarlierFeedPayload> {
  return api().curation.earlier(input, options)
}

export function fetchForYouFiltered(
  filters: EventFilters,
  options?: RequestOptions,
): Promise<FeedPayload> {
  return api().curation.filtered(filters, options)
}
