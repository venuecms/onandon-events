import * as z from 'zod'

// RFC 9457. Here, not in apps/api, because the client branches on `code`.

export const problemIssueSchema = z
  .object({ path: z.string(), message: z.string() })
  .meta({ id: 'ProblemIssue' })

export type ProblemIssue = z.infer<typeof problemIssueSchema>

/** `code` is the stable machine name; `status` is too coarse and `type` is unminted. */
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
