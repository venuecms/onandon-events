# onandon

TanStack Start (React, file-based routes in `src/routes/`) + shadcn/ui + Tailwind v4, deployed on Vercel. This is NOT Next.js — do not use Next.js APIs or conventions. Server-only logic lives in server functions (`createServerFn`) and server route handlers. The event store is Postgres (`DATABASE_URL`, required): entry points in `src/lib/events/store.ts`, SQL in `src/lib/db/`. Redis holds the activity log, OAuth sessions, the ingest lease, and a 2-minute read-through cache of public event reads (`src/lib/cache.ts`, never session-scoped data). Redis keys go through `environmentKey` (`src/lib/redis.ts`): production keys are bare, other environments are prefixed, and only the ingest lease is shared.

## Comments

Default to no comment. Write one only where the code cannot say it itself — a non-obvious constraint, a workaround, an ordering requirement, a reason the obvious alternative is wrong. Then keep it to one line, two at the most.

Do not write: restatements of the code, section banners, narration of a sequence of steps, changelog or PR history, issue numbers as prose, rationale essays, notes to the reviewer, or anything that tells a future reader what you were thinking rather than what they must not break. Delete a comment that has gone stale instead of updating it around the edges.

Name things so the comment is unnecessary — a named constant or an extracted function beats a sentence explaining an expression. Tests say what they assert in their own titles, so they need comments least of all.
