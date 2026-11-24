import { createServerFn } from '@tanstack/react-start'
import {
  earlierInputInputSchema,
  eventFiltersInputSchema,
  followInputInputSchema,
  saveInputInputSchema,
} from '@onandon-events/contracts'
import {
  readForYou,
  readForYouEarlier,
  readForYouFiltered,
  readSaved,
} from '@onandon-events/core/curation/for-you'
import {
  submitFollow as follow,
  submitSave as save,
} from '@onandon-events/core/curation/submit'
import { getSession } from '#/lib/auth/session'
import type {
  EarlierFeedPayload,
  FeedPayload,
  ForYouPayload,
  SavedPayload,
} from '@onandon-events/contracts'

// Adapters. What these payloads are and why none of them may be cached lives
// in @onandon-events/core/curation/for-you, which apps/api serves from too.

export type {
  ClaimedVenue,
  EarlierFeedPayload,
  EarlierInput,
  FeedPayload,
  FollowInput,
  ForYouPayload,
  SaveInput,
  SavedPayload,
} from '@onandon-events/contracts'

export const submitSave = createServerFn({ method: 'POST' })
  .validator((data: unknown) => saveInputInputSchema.parse(data))
  .handler(({ data }) => save(getSession, data))

export const submitFollow = createServerFn({ method: 'POST' })
  .validator((data: unknown) => followInputInputSchema.parse(data))
  .handler(({ data }) => follow(getSession, data))

export const fetchSaved = createServerFn({ method: 'GET' }).handler(
  (): Promise<SavedPayload> => readSaved(getSession),
)

export const fetchForYou = createServerFn({ method: 'GET' }).handler(
  (): Promise<ForYouPayload> => readForYou(getSession),
)

export const fetchForYouEarlier = createServerFn({ method: 'GET' })
  .validator((data: unknown) => earlierInputInputSchema.parse(data))
  .handler(({ data }): Promise<EarlierFeedPayload> =>
    readForYouEarlier(getSession, data),
  )

export const fetchForYouFiltered = createServerFn({ method: 'GET' })
  .validator((data: Record<string, unknown>) =>
    eventFiltersInputSchema.parse(data),
  )
  .handler(({ data }): Promise<FeedPayload> =>
    readForYouFiltered(getSession, data),
  )
