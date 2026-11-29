import { failFastRedisClient } from '../redis.ts'
import type { FailFastRedisClient } from '../redis.ts'

// Its own connection: auth sits on the request path and must fail fast,
// unlike the store client's long offline queue.

export type AuthRedisClient = FailFastRedisClient

export const getAuthRedisClient = failFastRedisClient('auth')
