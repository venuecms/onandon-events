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

export { PROBLEM_CONTENT_TYPE, problemSchema }
export type { Problem, ProblemIssue }

/** An error meant to become a response; anything else answers 500 with its message withheld. */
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

/** No 5xx carries its message: the text that reaches one is a pg error naming host and role, or a PDS body. */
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
  // Core's messages are the sentences the viewer reads on the control they clicked, so they become the detail.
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
  // 422, not 400: the body parsed, but the index won't carry what it says.
  if (error instanceof UnlistableEventError) {
    return toProblem(new ApiError(422, 'unprocessable', error.message))
  }
  // 429, not 502: the upstream is fine; this service is holding the rate ceiling.
  if (error instanceof GeocodeBusyError) {
    return {
      type: 'about:blank',
      title: titleFor(429),
      status: 429,
      code: 'rate_limited',
      detail: error.message,
    }
  }
  if (error instanceof GeocodeUnavailableError) {
    return {
      type: 'about:blank',
      title: titleFor(502),
      status: 502,
      code: 'upstream_failure',
      detail: error.message,
    }
  }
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

// A route needing a status not listed adds it here rather than getting a guessed `code`.
const PROBLEM_STATUSES = [400, 401, 403, 404, 422, 429, 500, 502] as const

export type ProblemStatus = (typeof PROBLEM_STATUSES)[number]

/** Not all `ApiError`: `toProblem` strips a 5xx `ApiError`'s detail, while the retryable classes keep theirs. */
const EXAMPLE_ERRORS: Record<ProblemStatus, (detail: string) => unknown> = {
  400: (detail) => new ApiError(400, 'validation_failed', detail),
  401: (detail) => new ApiError(401, 'unauthorized', detail),
  403: (detail) => new ApiError(403, 'forbidden', detail),
  404: (detail) => new ApiError(404, 'not_found', detail),
  422: (detail) => new UnlistableEventError(detail),
  429: (detail) => new GeocodeBusyError(detail),
  500: (detail) => new ApiError(500, 'internal_error', detail),
  502: (detail) => new GeocodeUnavailableError(detail),
}

/** The sentences core actually throws, spelling included. */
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
 * Examples are built by `toProblem`, so they cannot drift from the real response. `issues` has no
 * default: it names a field of one route.
 */
export interface ProblemExampleOptions {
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
  // Attached here: only `ApiError` carries issues, so the factory would drop them for a 429 or 502.
  return {
    ...problem,
    ...(issues ? { issues } : {}),
    requestId: EXAMPLE_REQUEST_ID,
  }
}

// Optional: this runs for errors raised before the request-id middleware did.
function currentRequestId(c: Context<ApiEnv>): string | undefined {
  return c.var.requestId
}

function problemResponse(c: Context<ApiEnv>, problem: Problem): Response {
  const requestId = currentRequestId(c)
  return c.json<Problem>(
    requestId ? { ...problem, requestId } : problem,
    problem.status as ContentfulStatusCode,
    {
      'content-type': PROBLEM_CONTENT_TYPE,
      'cache-control': 'no-store',
      // Every gate this service holds is per-second.
      ...(problem.status === 429 ? { 'retry-after': '1' } : {}),
    },
  )
}

export const errorHandler: ErrorHandler<ApiEnv> = (error, c) => {
  const problem = toProblem(error)
  // Logged here, the one place that knows the request id the response carries.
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
