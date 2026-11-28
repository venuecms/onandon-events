import type { Problem, ProblemIssue } from '@onandon/events-contracts'

/**
 * A refusal the API stated, as an error a caller can branch on.
 *
 * `code` rather than `status` is the stable name — the service picks statuses
 * for HTTP's sake and codes for ours — but both travel, because the callers
 * that care about one rarely care about the other: a 404 is "no such event"
 * whatever its code, and `unlistable` is actionable whatever status carried it.
 *
 * The message is the problem's `detail` when it has one. Those are written for
 * the viewer ("Sign in to save events", not "Unauthorized"), which is why they
 * are what surfaces rather than the generic title.
 */
export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly detail?: string
  readonly issues?: ReadonlyArray<ProblemIssue>
  readonly requestId?: string

  constructor(
    status: number,
    code: string,
    message: string,
    options: {
      detail?: string
      issues?: ReadonlyArray<ProblemIssue>
      requestId?: string
      cause?: unknown
    } = {},
  ) {
    super(message, { cause: options.cause })
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.detail = options.detail
    this.issues = options.issues
    this.requestId = options.requestId
  }
}

/**
 * Whether this is a refusal from the API, optionally one of a given status.
 *
 * `instanceof` alone is the trap here: a caller that wants "was this a 404"
 * writes the status check as well, and spreading that across call sites is how
 * one of them ends up treating a 500 as an absent record.
 */
export function isApiError(error: unknown, status?: number): error is ApiError {
  if (!(error instanceof ApiError)) return false
  return status === undefined || error.status === status
}

function isProblem(body: unknown): body is Problem {
  if (typeof body !== 'object' || body === null) return false
  const { status, code } = body as { status?: unknown; code?: unknown }
  return typeof status === 'number' && typeof code === 'string'
}

/**
 * The error a non-2xx response becomes.
 *
 * A problem document is read for what it says; anything else — an HTML error
 * page from a proxy, an empty 502 from a platform that never reached the
 * service — becomes the status it arrived as. Both are the same kind of error
 * to a caller, which is what keeps one `catch` enough.
 */
export function problemError(status: number, body: unknown): ApiError {
  if (!isProblem(body)) {
    return new ApiError(status, 'http_error', `The API answered ${status}`)
  }
  return new ApiError(body.status, body.code, body.detail ?? body.title, {
    detail: body.detail,
    issues: body.issues,
    requestId: body.requestId,
  })
}
