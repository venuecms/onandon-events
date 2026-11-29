import {
  PROBLEM_CONTENT_TYPE,
  problemExample,
  problemSchema,
} from '../errors.ts'
import type { ProblemExampleOptions, ProblemStatus } from '../errors.ts'
import type { z } from '@hono/zod-openapi'

// Values, not a `createRoute` wrapper: the config must stay a literal for `RouteHandler<typeof route>` to infer its types.

export const VIEWER_TAG = 'viewer'

// Generic in the schema, not `z.ZodType`: widening it here would leave
// `c.req.valid('json')` as `unknown` at every call site.
export function jsonBody<TSchema extends z.ZodType>(
  schema: TSchema,
  example?: z.input<TSchema>,
) {
  return {
    content: { 'application/json': { schema, example } },
    required: true,
  }
}

export function json<TSchema extends z.ZodType>(
  description: string,
  schema: TSchema,
  example?: z.output<TSchema>,
) {
  return { description, content: { 'application/json': { schema, example } } }
}

/** Built from the status, so the example carries the `code` and `title` that status really answers with. */
export function problem(
  status: ProblemStatus,
  description: string,
  options: ProblemExampleOptions = {},
) {
  return {
    description,
    content: {
      [PROBLEM_CONTENT_TYPE]: {
        schema: problemSchema,
        example: problemExample(status, options),
      },
    },
  }
}

export const BAD_REQUEST_PROBLEM = {
  400: problem(400, 'The request did not match the schema for this route'),
}

export const REQUEST_PROBLEMS = {
  ...BAD_REQUEST_PROBLEM,
  401: problem(401, 'This endpoint needs a signed-in viewer'),
}

export const NOT_FOUND_PROBLEM = {
  404: problem(404, 'The subject of this request is not in the index'),
}

/** Every unsafe method declares it: CSRF can 403 a route with no notion of ownership, so 403 is not always "not yours". */
export const CSRF_PROBLEM = {
  403: problem(
    403,
    'The session cookie was sent from an origin this deployment does not trust',
    { detail: 'Origin https://example.invalid may not make this request' },
  ),
}
