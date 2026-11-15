# Venue Events

## Comments

Do not add comments unless absolutely necessary. If the code is self-explanatory then we don't need a comment. If you absolutely must add a comment, make sure it is concise, to the point, and only describes what is necessary.

TanStack Start (React, file-based routes in `src/routes/`) + shadcn/ui + Tailwind v4, deployed on Vercel. This is NOT Next.js — do not use Next.js APIs or conventions. Server-only logic lives in server functions (`createServerFn`) and server route handlers. The event store is Postgres (`DATABASE_URL`, required): entry points in `src/lib/events/store.ts`, SQL in `src/lib/db/`. Redis holds the activity log, OAuth sessions, the ingest lease, and a 2-minute read-through cache of public event reads (`src/lib/cache.ts`, never session-scoped data). Redis keys go through `environmentKey` (`src/lib/redis.ts`): production keys are bare, other environments are prefixed, and only the ingest lease is shared.
