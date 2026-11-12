# onandon

TanStack Start (React, file-based routes in `src/routes/`) + shadcn/ui + Tailwind v4, deployed on Vercel. This is NOT Next.js — do not use Next.js APIs or conventions. Server-only logic lives in server functions (`createServerFn`) and server route handlers. The event store is Postgres (`DATABASE_URL`, required): entry points in `src/lib/events/store.ts`, SQL in `src/lib/db/`. Redis holds the activity log, OAuth sessions, the ingest lease, and a 2-minute read-through cache of public event reads (`src/lib/cache.ts`, never session-scoped data). Redis keys go through `environmentKey` (`src/lib/redis.ts`): production keys are bare, other environments are prefixed, and only the ingest lease is shared.

## Comments

Default to no comment. Write one only where the code cannot say it itself — a non-obvious constraint, a workaround, an ordering requirement, a reason the obvious alternative is wrong. Then say it in a line or two; three is already long, and anything past that needs a reason to exist.

Do not write: restatements of the code, narration of a sequence of steps, changelog or PR history ("this used to …", "VEN-1234 renamed it"), rationale essays, notes to the reviewer, or anything that tells a future reader what you were thinking rather than what they must not break. An issue number is worth writing only as a pointer to work that is still open, never as the explanation itself. Delete a comment that has gone stale instead of updating it around the edges. A comment that only labels a region of a file (`// --- helpers ---`) earns its place only where nothing else gives the file structure — a long flat data table, say.

Name things so the comment is unnecessary — a named constant or an extracted function beats a sentence explaining an expression. Tests say what they assert in their own titles, so they need comments least of all.
