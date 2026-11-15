import { failFastRedisClient } from '../redis.ts'
import type { FailFastRedisClient } from '../redis.ts'

// Auth keeps its own connection instead of sharing the event store's: the
// store's client tolerates long offline queues during ingest, while auth
// reads sit on the request path and must fail fast when redis is down.

export type AuthRedisClient = FailFastRedisClient

// The auth KV's and the OAuth refresh lock's client.
export const getAuthRedisClient = failFastRedisClient('auth')
