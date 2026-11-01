# atoll.events

TanStack Start (React, file-based routes in `src/routes/`) + shadcn/ui + Tailwind v4, deployed on Vercel. This is NOT Next.js — do not use Next.js APIs or conventions. Server-only logic lives in server functions (`createServerFn`) and server route handlers. The event store is Postgres (`DATABASE_URL`, required): entry points in `src/lib/events/store.ts`, SQL in `src/lib/db/`. Redis holds only the activity log, OAuth sessions, and the ingest lease.
