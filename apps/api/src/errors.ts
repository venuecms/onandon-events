import { z } from '@hono/zod-openapi'
import { PROBLEM_CONTENT_TYPE, problemSchema } from '@onandon/events-contracts'
import { HTTPException } from 'hono/http-exception'
import { RelationshipsBudgetError } from '@onandon/events-core/graph/appview'
import {
  EventNotOwnedError,
  GeocodeBusyError,
  GeocodeUnavailableError,
  SignInRequiredError,
  SubjectNotFoundError,
  UnlistableEventError,
  VenueNotOwnedError,
} from '@onandon/events-core/errors'
import type { Problem, ProblemIssue } from '@onandon/events-contracts'
import type { Context, ErrorHandler, NotFoundHandler } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { ApiEnv } from './types.ts'

// The problem document itself lives in @onandon/events-contracts: the service writes
// these and @onandon/events-api-client reads them, so the shape is a contract rather
// than an implementation detail of this app.
export { PROBLEM_CONTENT_TYPE, problemSchema }
export type { Problem, ProblemIssue }

/**
 * An error a handler means to become a response. Everything else reaching the
 * error handler is a bug and answers 500 with its message withheld.
 */
export class ApiError extends Error {
  readonly status: ContentfulStatusCode
  readonly code: string
  readonly issues?: Array<ProblemIssue>

  constructor(
    status: ContentfulStatusCode,
    code: string,
    message: string,
    options: { cause?: unknown; issues?: Array<ProblemIssue> } = {},
  ) {
    super(message, { cause: options.cause })
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.issues = options.issues
  }
}

export const badRequest = (message: string, issues?: Array<ProblemIssue>) =>
  new ApiError(400, 'bad_request', message, { issues })
export const unauthorized = (message = 'Authentication required') =>
  new ApiError(401, 'unauthorized', message)
export const forbidden = (message: string) =>
  new ApiError(403, 'forbidden', message)
export const notFound = (message = 'Not found') =>
  new ApiError(404, 'not_found', message)

const TITLES = new Map<number, string>([
  [400, 'Bad Request'],
  [401, 'Unauthorized'],
  [403, 'Forbidden'],
  [404, 'Not Found'],
  [405, 'Method Not Allowed'],
  [409, 'Conflict'],
  [422, 'Unprocessable Content'],
  [429, 'Too Many Requests'],
  [500, 'Internal Server Error'],
  [502, 'Bad Gateway'],
  [503, 'Service Unavailable'],
  [504, 'Gateway Timeout'],
])

function titleFor(status: number): string {
  return TITLES.get(status) ?? 'Error'
}

function issuesOf(error: z.ZodError): Array<ProblemIssue> {
  return error.issues.map((issue) => ({
    path: issue.path.join('.'),
    message: issue.message,
  }))
}

/**
 * The response an error becomes.
 *
 * No 5xx carries its message, whoever raised it. A 4xx is addressed to the
 * caller and says what to fix; a 5xx is addressed to us, and the text that
 * reaches it is a pg error naming the host and the role, or a PDS response
 * body. Being deliberate about the status does not make the message public.
 */
export function toProblem(error: unknown): Problem {
  if (error instanceof ApiError) {
    const serverFault = error.status >= 500
    return {
      type: 'about:blank',
      title: titleFor(error.status),
      status: error.status,
      code: error.code,
      ...(serverFault ? {} : { detail: error.message }),
      ...(error.issues ? { issues: error.issues } : {}),
    }
  }
  if (error instanceof z.ZodError) {
    return {
      type: 'about:blank',
      title: titleFor(400),
      status: 400,
      code: 'validation_failed',
      detail: 'The request did not match the schema for this route.',
      issues: issuesOf(error),
    }
  }
  // Core's refusals. Their messages are the sentences apps/web has
  // always shown on the control that was clicked — "Sign in to save events",
  // not "Unauthorized" — so they are the detail rather than being replaced by
  // one: the status says what kind of refusal it is and the detail says what
  // the viewer was trying to do.
  if (error instanceof SignInRequiredError) {
    return toProblem(new ApiError(401, 'unauthorized', error.message))
  }
  if (
    error instanceof VenueNotOwnedError ||
    error instanceof EventNotOwnedError
  ) {
    return toProblem(new ApiError(403, 'forbidden', error.message))
  }
  if (error instanceof SubjectNotFoundError) {
    return toProblem(new ApiError(404, 'not_found', error.message))
  }
  // Well-formed and still refused, which is 422 rather than the 400 a schema
  // failure gets: the body parsed, the index just will not carry what it says.
  if (error instanceof UnlistableEventError) {
    return toProblem(new ApiError(422, 'unprocessable', error.message))
  }
  // This service holding a provider's rate ceiling, which is a 429 and not the
  // 502 below: the upstream is fine, and a client told otherwise retries
  // straight back into the same gate. The header says when it will pass.
  if (error instanceof GeocodeBusyError) {
    return {
      type: 'about:blank',
      title: titleFor(429),
      status: 429,
      code: 'rate_limited',
      detail: error.message,
    }
  }
  // A third party this service depends on did not answer, which is a bad
  // gateway rather than this service failing. Retryable, like the 504 below.
  if (error instanceof GeocodeUnavailableError) {
    return {
      type: 'about:blank',
      title: titleFor(502),
      status: 502,
      code: 'upstream_failure',
      detail: error.message,
    }
  }
  // "The appview is slow right now", which is a gateway timeout and not this
  // service failing; a client may retry it.
  if (error instanceof RelationshipsBudgetError) {
    return {
      type: 'about:blank',
      title: titleFor(504),
      status: 504,
      code: 'upstream_timeout',
      detail: error.message,
    }
  }
  if (error instanceof HTTPException) {
    return {
      type: 'about:blank',
      title: titleFor(error.status),
      status: error.status,
      code: error.status >= 500 ? 'internal_error' : 'request_rejected',
      detail: error.status >= 500 ? undefined : error.message,
    }
  }
  return {
    type: 'about:blank',
    title: titleFor(500),
    status: 500,
    code: 'internal_error',
  }
}

// Every status this service documents as a problem document. A route that
// wants one for a status not here has to add it, rather than get an example
// whose `code` was guessed.
const PROBLEM_STATUSES = [400, 401, 403, 404, 422, 429, 500, 502] as const

export type ProblemStatus = (typeof PROBLEM_STATUSES)[number]

/**
 * What a status is raised as when the route does not say.
 *
 * Not `ApiError` for all of them: `toProblem` strips the detail off anything
 * it is given as a 5xx, and the retryable ones reach it as their own classes
 * instead and keep theirs — so documenting the geocoder's 502 as an `ApiError`
 * would publish a `detail`-less example of a response that always carries one.
 *
 * A status is not a code, though, and a route that raises its own (`/api/cron`
 * answers `ingest_failed`, the two subscription documents `upstream_partial`)
 * passes it, which routes through `ApiError` and so withholds the detail a 5xx
 * withholds.
 */
const EXAMPLE_ERRORS: Record<ProblemStatus, (detail: string) => unknown> = {
  // `validation_failed` and not the rarer `bad_request`: a 400 here is almost
  // always the route's schema refusing the request.
  400: (detail) => new ApiError(400, 'validation_failed', detail),
  401: (detail) => new ApiError(401, 'unauthorized', detail),
  403: (detail) => new ApiError(403, 'forbidden', detail),
  404: (detail) => new ApiError(404, 'not_found', detail),
  422: (detail) => new UnlistableEventError(detail),
  429: (detail) => new GeocodeBusyError(detail),
  500: (detail) => new ApiError(500, 'internal_error', detail),
  502: (detail) => new GeocodeUnavailableError(detail),
}

/**
 * The sentence a status carries when the route does not name its own.
 *
 * These are the ones core actually throws, spelling included — a refusal's
 * message is the sentence a viewer reads on the control they clicked, and a
 * route whose refusal says something else passes it. The 500's is never
 * published; `toProblem` withholds it.
 */
const EXAMPLE_DETAILS: Record<ProblemStatus, string> = {
  400: 'The request did not match the schema for this route.',
  401: 'Sign in to save events',
  403: 'Only the venue account itself can claim this page',
  404: 'Event not found',
  422: 'That start date is too far in the past to list',
  429: 'the address lookup is busy, try again',
  500: 'withheld',
  502: 'the geocoder could not be reached',
}

const EXAMPLE_REQUEST_ID = '01JDH6K8QX9W3Y0ZC8R4MN7TVB'

/**
 * The problem document a status is documented with, built by the function that
 * builds the real one.
 *
 * Going through `toProblem` is the point: an example written by hand drifts
 * from the response it illustrates, and this way a 500's example cannot
 * publish the message every 500 withholds.
 *
 * `issues` is the caller's to supply and names a field of *that* route. A
 * default one would attach the same parameter to all 30-odd 400s, most of
 * which have no such field.
 */
export interface ProblemExampleOptions {
  /** The route's own `code`, when it is not the one this status usually gets. */
  code?: string
  detail?: string
  issues?: Array<ProblemIssue>
}

export function problemExample(
  status: ProblemStatus,
  {
    code,
    detail = EXAMPLE_DETAILS[status],
    issues,
  }: ProblemExampleOptions = {},
): Problem {
  const error =
    code === undefined
      ? EXAMPLE_ERRORS[status](detail)
      : new ApiError(status, code, detail)
  const problem = toProblem(error)
  // Attached here rather than handed to the factory: only `ApiError` carries
  // issues, and a 429 or a 502 would otherwise drop them without saying so.
  return {
    ...problem,
    ...(issues ? { issues } : {}),
    requestId: EXAMPLE_REQUEST_ID,
  }
}

// Annotated rather than inferred: `ApiVariables` describes what a handler can
// rely on, and these two run for errors raised before the request-id
// middleware did.
function currentRequestId(c: Context<ApiEnv>): string | undefined {
  return c.var.requestId
}

/**
 * The response a problem becomes.
 *
 * Exported for the rate limiter, which answers its own 429 rather than
 * throwing one: headers put on `c.res` before a throw do not survive the error
 * handler, and its `Retry-After` and `RateLimit-*` triple are the useful half
 * of the answer. `extra` is applied last, so a caller that knows when its gate
 * reopens overrides the per-second default below.
 */
export function problemResponse(
  c: Context<ApiEnv>,
  problem: Problem,
  extra: Record<string, string> = {},
): Response {
  const requestId = currentRequestId(c)
  return c.json<Problem>(
    requestId ? { ...problem, requestId } : problem,
    problem.status as ContentfulStatusCode,
    {
      'content-type': PROBLEM_CONTENT_TYPE,
      'cache-control': 'no-store',
      // A 429 without it leaves a client to guess, and the geocoder's gate is
      // per-second — so the honest answer there is "a second".
      ...(problem.status === 429 ? { 'retry-after': '1' } : {}),
      ...extra,
    },
  )
}

export const errorHandler: ErrorHandler<ApiEnv> = (error, c) => {
  const problem = toProblem(error)
  // Logged here rather than at the throw: this is the one place that knows
  // the request id the response carries, which is what ties the two together.
  if (problem.status >= 500) {
    console.error(
      `[${currentRequestId(c) ?? '-'}] ${c.req.method} ${c.req.path}`,
      error,
    )
  }
  return problemResponse(c, problem)
}

export const notFoundHandler: NotFoundHandler<ApiEnv> = (c) =>
  problemResponse(c, toProblem(notFound(`No route for ${c.req.path}`)))
