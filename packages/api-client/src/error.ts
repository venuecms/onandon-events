import type { Problem, ProblemIssue } from '@onandon/events-contracts'

/** A refusal the API stated. `message` is the problem's viewer-facing `detail` when it has one. */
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

/** `instanceof` plus the status check, so no call site treats a 500 as an absent record. */
export function isApiError(error: unknown, status?: number): error is ApiError {
  if (!(error instanceof ApiError)) return false
  return status === undefined || error.status === status
}

/** The code for a response the API did not state, e.g. a proxy's HTML error page. */
export const UNSTATED_CODE = 'http_error'

/**
 * Whether the API itself said this. A 404 from a missing rewrite is not
 * "no such record", and must not be read as one.
 */
export function isStatedByApi(error: unknown): error is ApiError {
  return error instanceof ApiError && error.code !== UNSTATED_CODE
}

function isProblem(body: unknown): body is Problem {
  if (typeof body !== 'object' || body === null) return false
  const { status, code } = body as { status?: unknown; code?: unknown }
  return typeof status === 'number' && typeof code === 'string'
}

/** A problem document keeps its code; anything else becomes `UNSTATED_CODE` with its status. */
export function problemError(status: number, body: unknown): ApiError {
  if (!isProblem(body)) {
    return new ApiError(status, UNSTATED_CODE, `The API answered ${status}`)
  }
  return new ApiError(body.status, body.code, body.detail ?? body.title, {
    detail: body.detail,
    issues: body.issues,
    requestId: body.requestId,
  })
}
