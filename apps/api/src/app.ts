import { OpenAPIHono } from '@hono/zod-openapi'
import { cachePolicy } from './cache-policy.ts'
import { ApiError, errorHandler, notFoundHandler } from './errors.ts'
import { registerDocs } from './openapi.ts'
import { corsMiddleware } from './middleware/cors.ts'
import { csrfProtection } from './middleware/csrf.ts'
import { posthogCapture } from './middleware/posthog.ts'
import { rateLimit } from './middleware/rate-limit.ts'
import { requestId } from './middleware/request-id.ts'
import { serviceTokenMiddleware } from './middleware/service-token.ts'
import { sessionMiddleware } from './middleware/session.ts'
import { registerActivityRoutes } from './routes/activity.ts'
import { registerAuthRoutes } from './routes/auth.ts'
import { calendarHandler, calendarRoute } from './routes/calendar.ts'
import { replayHandler, replayRoute } from './routes/cron.ts'
import { registerCurationRoutes } from './routes/curation.ts'
import { registerEventWriteRoutes } from './routes/events-viewer.ts'
import {
  eventHandler,
  eventRoute,
  eventsHandler,
  eventsRoute,
  facetsHandler,
  facetsRoute,
} from './routes/events.ts'
import { feedHandler, feedRoute } from './routes/feed.ts'
import { healthHandler, healthRoute } from './routes/health.ts'
import { registerMapRoutes } from './routes/map-viewer.ts'
import { mapEventsHandler, mapEventsRoute } from './routes/map.ts'
import { MEDIA_PATH, mediaHandler } from './routes/media.ts'
import {
  clientMetadataHandler,
  clientMetadataRoute,
  oauthCallbackHandler,
  oauthCallbackRoute,
} from './routes/oauth.ts'
import { registerOnboardingRoutes } from './routes/onboarding-viewer.ts'
import {
  followSuggestionsHandler,
  followSuggestionsRoute,
  onboardingHandler,
  onboardingRoute,
} from './routes/onboarding.ts'
import { registerRsvpRoutes } from './routes/rsvp.ts'
import { registerVenueRoutes } from './routes/venues-viewer.ts'
import {
  venueEventsHandler,
  venueEventsRoute,
  venueLabelHandler,
  venueLabelRoute,
  venueNewsHandler,
  venueNewsRoute,
  venueProfileHandler,
  venueProfileRoute,
} from './routes/venues.ts'
import type { CalendarDeps } from './routes/calendar.ts'
import type { FeedDeps } from './routes/feed.ts'
import type { HealthProbes } from './routes/health.ts'
import type { RateLimitOptions } from './middleware/rate-limit.ts'
import type { SessionReaders } from './middleware/session.ts'
import type { handleMediaProxy } from '@onandon/events-core/media/proxy'
import type { completeOAuthCallback } from '@onandon/events-core/auth/callback'
import type { forceReplay } from '@onandon/events-core/events/jetstream'
import type { oauthClientOrigin } from '@onandon/events-core/config'
import type { Hook } from '@hono/zod-openapi'
import type { ApiEnv } from './types.ts'

/**
 * The seams a test substitutes for, and nothing else: every field here is a
 * network or store call this service makes on its own behalf. A route with no
 * entry takes its dependencies directly.
 */
export interface AppOptions {
  health?: HealthProbes
  calendar?: Partial<CalendarDeps>
  feed?: Partial<FeedDeps>
  media?: typeof handleMediaProxy
  replay?: typeof forceReplay
  oauthCallback?: typeof completeOAuthCallback
  oauthClientOrigin?: typeof oauthClientOrigin
  /**
   * Where the viewer comes from. Defaults to core's cookie→KV→OAuth read; a
   * test supplies one so the session surface can be driven without a redis
   * and a live atproto grant.
   */
  session?: SessionReaders
  /**
   * The request budgets. Defaults to the knobs over redis; a test supplies a
   * counter so the limiter can be driven through this whole chain, which is
   * where its interaction with `publicCache()` lives — with no redis it fails
   * open and a test of the real app would pass without exercising it.
   */
  rateLimit?: RateLimitOptions
}

// zod-openapi answers a failed `createRoute` validation itself unless a hook
// takes it; taking it is what keeps a validation failure the same problem
// document as every other error, request id included.
const validationHook: Hook<unknown, ApiEnv, string, unknown> = (result) => {
  if (!result.success) {
    throw new ApiError(
      400,
      'validation_failed',
      'The request did not match the schema for this route.',
      {
        cause: result.error,
        issues: result.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
    )
  }
}

/**
 * The service. A factory rather than a module-level app: the entries build one
 * after loading config, and a test needs one no other test shares.
 *
 * Middleware order is load-bearing. The request id comes first so every log
 * line and every error response carries one. CORS precedes the session so a
 * rejected preflight never touches the session store. The service token
 * precedes the rate limiter, which spends the budget of whichever caller that
 * check attributes the request to, and both precede the session read: the
 * limiter keys off a hash of the session cookie and must never resolve the
 * viewer, which would cost a KV read and mark the request as having read the
 * session — turning CDN caching off on every public read. CSRF follows the
 * session read, because what it protects is the cookie that read uses. PostHog
 * is innermost, so what it reports is a handler failing rather than a request
 * this service deliberately refused.
 */
export function createApp(options: AppOptions = {}) {
  const app = new OpenAPIHono<ApiEnv>({ defaultHook: validationHook })

  app.onError(errorHandler)
  app.notFound(notFoundHandler)

  app.use(requestId)
  app.use(cachePolicy)
  app.use(corsMiddleware())
  app.use(serviceTokenMiddleware())
  app.use(rateLimit(options.rateLimit))
  app.use(sessionMiddleware(options.session))
  app.use(csrfProtection())
  app.use(posthogCapture())

  // `/openapi.json` and `/docs`. Before the routes deliberately: the document
  // is generated per request off the same registry, so it describes whatever
  // is registered by the time one is asked for.
  registerDocs(app)

  // The viewer/session surface. Each module carries its own `noStore()` rather
  // than a `/v1/*` policy here, because the public reads share that prefix and
  // opt into the opposite one.
  registerAuthRoutes(app)
  registerCurationRoutes(app)
  registerActivityRoutes(app)
  registerRsvpRoutes(app)
  registerEventWriteRoutes(app)
  registerOnboardingRoutes(app)
  registerVenueRoutes(app)
  registerMapRoutes(app)

  // Bytes under a greedy wildcard, which no OpenAPI path template can
  // describe — see routes/media.ts.
  app.on(['GET', 'HEAD'], MEDIA_PATH, mediaHandler(options.media))

  return (
    app
      .openapi(healthRoute, healthHandler(options.health))
      // `/v1/events/facets` before `/v1/events/{did}/{rkey}`: the two cannot
      // collide (one segment against two), but the public reads read best in
      // the order a client meets them.
      .openapi(eventsRoute, eventsHandler)
      .openapi(facetsRoute, facetsHandler)
      .openapi(eventRoute, eventHandler)
      .openapi(venueProfileRoute, venueProfileHandler)
      .openapi(venueEventsRoute, venueEventsHandler)
      .openapi(venueNewsRoute, venueNewsHandler)
      .openapi(venueLabelRoute, venueLabelHandler)
      .openapi(mapEventsRoute, mapEventsHandler)
      .openapi(onboardingRoute, onboardingHandler)
      .openapi(followSuggestionsRoute, followSuggestionsHandler)
      .openapi(calendarRoute, calendarHandler(options.calendar))
      .openapi(feedRoute, feedHandler(options.feed))
      .openapi(replayRoute, replayHandler(options.replay))
      .openapi(
        clientMetadataRoute,
        clientMetadataHandler(options.oauthClientOrigin),
      )
      .openapi(oauthCallbackRoute, oauthCallbackHandler(options.oauthCallback))
  )
}

export type ApiApp = ReturnType<typeof createApp>
