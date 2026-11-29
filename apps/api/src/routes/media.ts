import { handleMediaProxy } from '@onandon/events-core/media/proxy'
import type { Handler } from 'hono'
import type { ApiEnv } from '../types.ts'

// Same path as the upstream's, so a record's media URL only loses its origin (@onandon/events-core/media/url).
// Off the OpenAPI document: a `{path}` template matches no slashes, so it cannot describe this greedy wildcard.
export const MEDIA_PATH = '/api/v2/media/*'

export function mediaHandler(
  proxy: typeof handleMediaProxy = handleMediaProxy,
): Handler<ApiEnv> {
  return (c) => proxy(c.req.raw)
}
