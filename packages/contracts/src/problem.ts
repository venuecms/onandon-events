import * as z from 'zod'

// RFC 9457, the one shape every refusal on this API takes. Here rather than in
// apps/api because it is half of a contract: the service writes these and
// @onandon/events-api-client reads them, and a client branching on `code` needs the
// same definition the OpenAPI document publishes.

export const problemIssueSchema = z
  .object({ path: z.string(), message: z.string() })
  .meta({ id: 'ProblemIssue' })

export type ProblemIssue = z.infer<typeof problemIssueSchema>

/**
 * `code` is the addition to RFC 9457: `status` is too coarse for a client to
 * branch on and `type` is a URI nobody has minted yet, so the stable machine
 * name lives in its own field.
 */
export const problemSchema = z
  .object({
    type: z.string(),
    title: z.string(),
    status: z.number().int(),
    code: z.string(),
    detail: z.string().optional(),
    requestId: z.string().optional(),
    issues: z.array(problemIssueSchema).optional(),
  })
  .meta({ id: 'Problem' })

export type Problem = z.infer<typeof problemSchema>

export const PROBLEM_CONTENT_TYPE = 'application/problem+json'
