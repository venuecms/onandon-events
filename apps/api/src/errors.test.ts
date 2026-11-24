import { HTTPException } from 'hono/http-exception'
import { z } from '@hono/zod-openapi'
import { describe, expect, it } from 'vitest'
import { RelationshipsBudgetError } from '@onandon/events-core/graph/appview'
import {
  ApiError,
  badRequest,
  notFound,
  toProblem,
  unauthorized,
} from './errors.ts'

describe('toProblem', () => {
  it('carries an ApiError through with its own status and code', () => {
    expect(toProblem(badRequest('cursor is not a cursor'))).toEqual({
      type: 'about:blank',
      title: 'Bad Request',
      status: 400,
      code: 'bad_request',
      detail: 'cursor is not a cursor',
    })
  })

  it('keeps the issues an ApiError was given', () => {
    const problem = toProblem(
      badRequest('bad input', [{ path: 'limit', message: 'too large' }]),
    )

    expect(problem.issues).toEqual([{ path: 'limit', message: 'too large' }])
  })

  it('reads a zod failure as a validation problem with its paths', () => {
    const result = z.object({ limit: z.number() }).safeParse({ limit: 'ten' })
    if (result.success) throw new Error('expected the parse to fail')

    expect(toProblem(result.error)).toMatchObject({
      status: 400,
      code: 'validation_failed',
      issues: [{ path: 'limit' }],
    })
  })

  // "The appview is slow right now" is not this service being broken, and a
  // client may retry it.
  it('reads an exhausted appview budget as a gateway timeout', () => {
    expect(toProblem(new RelationshipsBudgetError())).toMatchObject({
      status: 504,
      code: 'upstream_timeout',
    })
  })

  it('takes the status off an HTTPException a hono middleware threw', () => {
    expect(
      toProblem(new HTTPException(429, { message: 'slow down' })),
    ).toMatchObject({
      status: 429,
      code: 'request_rejected',
      detail: 'slow down',
    })
  })

  it('withholds the message of anything it does not recognize', () => {
    const problem = toProblem(new Error('pg: password authentication failed'))

    expect(problem).toEqual({
      type: 'about:blank',
      title: 'Internal Server Error',
      status: 500,
      code: 'internal_error',
    })
  })

  // The same rule for a 5xx the service raised deliberately: being sure of the
  // status does not make the message public, and the text that reaches a 5xx
  // is a pg error naming the host and the role.
  it('withholds the message of a 5xx HTTPException too', () => {
    expect(
      toProblem(new HTTPException(502, { message: 'upstream said no' })).detail,
    ).toBeUndefined()
  })

  it('withholds the message of a 5xx ApiError too', () => {
    const problem = toProblem(
      new ApiError(
        502,
        'upstream_failed',
        'pg: no pg_hba.conf entry for host "10.0.0.4", user "onandon"',
      ),
    )

    expect(problem.status).toBe(502)
    expect(problem.code).toBe('upstream_failed')
    expect(problem.detail).toBeUndefined()
  })

  it('titles a status it has no phrase for rather than omitting one', () => {
    expect(toProblem(new ApiError(418, 'teapot', 'no coffee')).title).toBe(
      'Error',
    )
  })

  it('names the four shorthands after the status they produce', () => {
    expect(unauthorized().status).toBe(401)
    expect(notFound().status).toBe(404)
  })
})
