import { PROBLEM_CONTENT_TYPE, problemSchema } from '../errors.ts'
import type { z } from '@hono/zod-openapi'

// What every route in this file's siblings shares: they answer for one viewer,
// so each carries `noStore()` and the RFC 9457 problem document a refusal
// becomes. Values rather than a `createRoute` wrapper — the route config has
// to stay a literal for `RouteHandler<typeof route>` to know its own path and
// response types.

export const VIEWER_TAG = 'viewer'

// Generic in the schema, not `z.ZodType`: widening it here would leave
// `c.req.valid('json')` as `unknown` at every call site.
export function jsonBody<TSchema extends z.ZodType>(schema: TSchema) {
  return { content: { 'application/json': { schema } }, required: true }
}

export function json<TSchema extends z.ZodType>(
  description: string,
  schema: TSchema,
) {
  return { description, content: { 'application/json': { schema } } }
}

export function problem(description: string) {
  return {
    description,
    content: { [PROBLEM_CONTENT_TYPE]: { schema: problemSchema } },
  }
}

/** The two every route here can answer, whatever it is about. */
export const REQUEST_PROBLEMS = {
  400: problem('The request did not match the schema for this route'),
  401: problem('This endpoint needs a signed-in viewer'),
}

export const NOT_FOUND_PROBLEM = {
  404: problem('The subject of this request is not in the index'),
}
