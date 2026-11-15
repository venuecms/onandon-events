# onandon

A pnpm workspace: `apps/web` is the deployed app and `packages/core` is the backend it calls; `apps/api` and the other packages are the rest of the API extraction (VEN-1106) and are still scaffolding. Root scripts (`pnpm dev`, `test`, `typecheck`, `build`) cover the whole workspace; one package is `pnpm --filter @atoll/web <script>`.

`apps/web` is TanStack Start (React, file-based routes in `apps/web/src/routes/`) + shadcn/ui + Tailwind v4, deployed on Vercel with `apps/web` as the project's root directory (see the README on the setting this depends on). This is NOT Next.js — do not use Next.js APIs or conventions. Server-only logic lives in server functions (`createServerFn`) and server route handlers, which are thin adapters over `@atoll/core`.

`packages/core` (`@atoll/core`) is the backend with no framework attached — db, redis, cache, the event store, ingest, the appview readers, and auth. It may not import react, vite or anything `@tanstack/*` (`packages/core/src/no-frontend.test.ts`, `tests/package-boundaries.test.ts`), every environment variable it reads goes through `packages/core/src/config.ts`, and its modules import each other by relative path with an explicit `.ts` — `#/` is apps/web's alias and would resolve there. Every module is its own entry point: `@atoll/core/events/store`, not a barrel.

Core never reaches for an ambient request. Anything that needs one takes a `Request` (`AuthRequest` in `packages/core/src/auth/request.ts` is the structural slice it reads) and returns the `Set-Cookie` the caller owes the response; apps/web's server fns pass `getRequest()` in and apply what comes back. CSRF is the one piece that stayed with the framework — `apps/web/src/start.ts` — and `apps/api/README.md` says what the Hono equivalent has to cover.

The event store is Postgres (`DATABASE_URL`, required): entry points in `packages/core/src/events/store.ts`, SQL in `packages/core/src/db/`. Redis holds the activity log, OAuth sessions, the ingest lease, and a 2-minute read-through cache of public event reads (`packages/core/src/cache.ts`, never session-scoped data). Redis keys go through `environmentKey` (`packages/core/src/redis.ts`): production keys are bare, other environments are prefixed, and only the ingest lease is shared.

While the Hono service does not exist yet, `apps/web` imports `@atoll/core` directly and some browser code reaches its pure modules through re-export shims at the old `#/lib/…` paths. Both arrows are temporary: VEN-1110 moves the shared domain types to `@atoll/contracts`, and VEN-1116 puts the web app behind HTTP.

## Comments

Default to no comment. Write one only where the code cannot say it itself — a non-obvious constraint, a workaround, an ordering requirement, a reason the obvious alternative is wrong. Then say it in a line or two; three is already long, and anything past that needs a reason to exist.

Do not write: restatements of the code, narration of a sequence of steps, changelog or PR history ("this used to …", "VEN-1234 renamed it"), rationale essays, notes to the reviewer, or anything that tells a future reader what you were thinking rather than what they must not break. An issue number is worth writing only as a pointer to work that is still open, never as the explanation itself. Delete a comment that has gone stale instead of updating it around the edges. A comment that only labels a region of a file (`// --- helpers ---`) earns its place only where nothing else gives the file structure — a long flat data table, say.

Name things so the comment is unnecessary — a named constant or an extracted function beats a sentence explaining an expression. Tests say what they assert in their own titles, so they need comments least of all.

`tests/comment-budget.test.ts` holds this to a count. Every area of the repo has a cap on how many comments run past three lines of prose, and the cap only ever goes down: a branch that adds one fails, and a cleanup that leaves more than five of slack behind fails until it lowers the number. Shorten what you wrote — raising a number in `BUDGET` is not the fix. The one time it is, is a module moving between areas, and then the area it left drops by as much: `TOTAL` caps the sum. Comments on consecutive lines count as one block, so a note that runs into the next declaration's doc needs a blank line between them.
