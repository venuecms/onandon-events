import { handleMediaProxy } from '@onandon/events-core/media/proxy'
import type { Handler } from 'hono'
import type { ApiEnv } from '../types.ts'

// Same-origin mirror of app.venuecms.com/api/v2/media/<path>. The path is
// deliberately identical to the upstream's, so a record's media URL only ever
// loses its origin on the way here (@onandon/events-core/media/url). All of the
// behaviour, and all of the tests, live in @onandon/events-core/media/proxy.
//
// Registered rather than declared with createRoute: what this serves is
// arbitrary image bytes under a greedy wildcard, which is the one shape an
// OpenAPI path cannot describe — a `{path}` template matches no slashes, so
// documenting it would publish a route that does not exist. It stays off the
// document deliberately; VEN-1115 does not have to find a way to say it.
export const MEDIA_PATH = '/api/v2/media/*'

export function mediaHandler(
  proxy: typeof handleMediaProxy = handleMediaProxy,
): Handler<ApiEnv> {
  return (c) => proxy(c.req.raw)
}
