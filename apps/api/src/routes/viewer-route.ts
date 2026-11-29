import {
  PROBLEM_CONTENT_TYPE,
  problemExample,
  problemSchema,
} from '../errors.ts'
import type { ProblemExampleOptions, ProblemStatus } from '../errors.ts'
import type { z } from '@hono/zod-openapi'

// What every route in this file's siblings shares: they answer for one viewer,
// so each carries `noStore()` and the RFC 9457 problem document a refusal
// becomes. Values rather than a `createRoute` wrapper — the route config has
// to stay a literal for `RouteHandler<typeof route>` to know its own path and
// response types.
//
// The public reads next door use `problem` and `json` too: what a refusal
// looks like is the whole service's, not the viewer surface's.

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

/**
 * The status taken from the response key rather than described in prose, so
 * the example carries the `code` and `title` that status actually answers
 * with. `detail` defaults to the sentence the service most often sends.
 */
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

/** The two every route here can answer, whatever it is about. */
export const REQUEST_PROBLEMS = {
  ...BAD_REQUEST_PROBLEM,
  401: problem(401, 'This endpoint needs a signed-in viewer'),
}

export const NOT_FOUND_PROBLEM = {
  404: problem(404, 'The subject of this request is not in the index'),
}

/**
 * What the rate limiter answers, which is every operation's to declare.
 *
 * It runs ahead of every route, so a 429 is reachable on all of them — the
 * same reason `CSRF_PROBLEM` below is declared on every unsafe method. That
 * includes the ingest replay: the exemption there is for a caller presenting
 * the cron secret, so everyone who fails that check is still counted.
 * `openapi.test.ts` is what keeps a new route from forgetting it.
 */
export const RATE_LIMIT_PROBLEM = {
  429: problem(429, 'This caller has spent its request budget for the minute', {
    code: 'rate_limited',
    detail: 'Too many requests, try again shortly',
  }),
}

/**
 * What `csrfProtection()` answers, which is every unsafe method's to declare.
 *
 * It fires before the handler on any cookie-bearing mutation whose `Origin`,
 * `Sec-Fetch-Site` or `Referer` this deployment does not trust — so a 403 is
 * reachable on a route that has no notion of ownership at all, and a consumer
 * that reads 403 as "not yours" would mis-report a misconfigured origin.
 */
export const CSRF_PROBLEM = {
  403: problem(
    403,
    'The session cookie was sent from an origin this deployment does not trust',
    { detail: 'Origin https://example.invalid may not make this request' },
  ),
}
