import { createRoute } from '@hono/zod-openapi'
import {
  createdEventSchema,
  createEventInputInputSchema,
} from '@atoll/contracts'
import { createEvent } from '@atoll/core/events/create'
import { noStore } from '../cache-policy.ts'
import { REQUEST_PROBLEMS, json, jsonBody, problem } from './viewer-route.ts'
import type { OpenAPIHono } from '@hono/zod-openapi'
import type { ApiEnv } from '../types.ts'

// The one write on the events surface, in its own module because the reads
// next door carry the opposite cache policy (see no-public-cache.test.ts).

export const createEventRoute = createRoute({
  method: 'post',
  path: '/v1/events',
  tags: ['events'],
  summary: "Publish an event to the viewer's own repo",
  middleware: [noStore()],
  request: { body: jsonBody(createEventInputInputSchema) },
  responses: {
    ...REQUEST_PROBLEMS,
    422: problem('The index will not carry an event with that start date'),
    201: json('Where the record landed', createdEventSchema),
  },
})

export function registerEventWriteRoutes(app: OpenAPIHono<ApiEnv>): void {
  app.openapi(createEventRoute, async (c) =>
    c.json(await createEvent(c.var.viewerOrThrow, c.req.valid('json')), 201),
  )
}
