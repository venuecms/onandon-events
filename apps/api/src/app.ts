import { OpenAPIHono } from '@hono/zod-openapi'
import { cachePolicy } from './cache-policy.ts'
import { ApiError, errorHandler, notFoundHandler } from './errors.ts'
import { registerDocs } from './openapi.ts'
import { corsMiddleware } from './middleware/cors.ts'
import { csrfProtection } from './middleware/csrf.ts'
import { posthogCapture } from './middleware/posthog.ts'
import { requestId } from './middleware/request-id.ts'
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
import type { SessionReaders } from './middleware/session.ts'
import type { handleMediaProxy } from '@onandon/events-core/media/proxy'
import type { completeOAuthCallback } from '@onandon/events-core/auth/callback'
import type { forceReplay } from '@onandon/events-core/events/jetstream'
import type { oauthClientOrigin } from '@onandon/events-core/config'
import type { Hook } from '@hono/zod-openapi'
import type { ApiEnv } from './types.ts'

export interface AppOptions {
  health?: HealthProbes
  calendar?: Partial<CalendarDeps>
  feed?: Partial<FeedDeps>
  media?: typeof handleMediaProxy
  replay?: typeof forceReplay
  oauthCallback?: typeof completeOAuthCallback
  oauthClientOrigin?: typeof oauthClientOrigin
  session?: SessionReaders
}

// Taking the hook keeps a validation failure the same problem document as every other error.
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
 * Middleware order is load-bearing: request id first so every log and error carries one; CORS before
 * the session so a rejected preflight never touches the store; CSRF after the session read it guards;
 * PostHog innermost so it reports handler failures, not deliberate refusals.
 */
export function createApp(options: AppOptions = {}) {
  const app = new OpenAPIHono<ApiEnv>({ defaultHook: validationHook })

  app.onError(errorHandler)
  app.notFound(notFoundHandler)

  app.use(requestId)
  app.use(cachePolicy)
  app.use(corsMiddleware())
  app.use(sessionMiddleware(options.session))
  app.use(csrfProtection())
  app.use(posthogCapture())

  registerDocs(app)

  // Each module carries its own `noStore()`: the public reads share `/v1/*` and opt into the opposite policy.
  registerAuthRoutes(app)
  registerCurationRoutes(app)
  registerActivityRoutes(app)
  registerRsvpRoutes(app)
  registerEventWriteRoutes(app)
  registerOnboardingRoutes(app)
  registerVenueRoutes(app)
  registerMapRoutes(app)

  // A greedy wildcard has no OpenAPI path template, so this registers outside the document.
  app.on(['GET', 'HEAD'], MEDIA_PATH, mediaHandler(options.media))

  return (
    app
      .openapi(healthRoute, healthHandler(options.health))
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
