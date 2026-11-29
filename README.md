# on+on events

Event discovery across the open social web. Aggregates calendar events published on the AT Protocol (`community.lexicon.calendar.event`, Smoke Signal events, and the `com.venuecms.event.extras` sidecar) into a Postgres-backed store with search, tag, artist, and location filtering.

## Stack

- [TanStack Start](https://tanstack.com/start) (React, SSR, server functions) on Vercel
- shadcn/ui + Tailwind CSS v4
- Supabase Postgres (`DATABASE_URL`) for the event store — required; there is
  no fallback, and a process without it throws on the first store read
- Redis (`REDIS_URL`) for the activity log, OAuth sessions, and the ingest
  lease — optional in local dev, where an in-process twin stands in

## Layout

A pnpm workspace (`apps/*`, `packages/*`). Two deployables: the front end and
the API it calls over HTTP.

```
apps/web          the TanStack Start app — SSR and UI, no backend
apps/api          the Hono service: the /v1 surface, the infra routes, the cron
packages/core     the backend with no framework attached: db, redis, store, ingest
packages/contracts  zod schemas shared by the API, the client and the web app
packages/api-client typed fetch client for the API
supabase          config.toml and the migrations that define the event store
```

`packages/core` holds no react, vite or `@tanstack/*` dependency, and every
environment variable it reads is declared in `packages/core/src/config.ts`.
`apps/web` imports only its browser-safe modules — the renderers and parsers
both front ends share — which `apps/web/src/lib/client-safe-imports.test.ts`
is what holds.

## Development

```bash
pnpm install
export DATABASE_URL=postgres://…   # required; push the schema first, see below
pnpm dev        # http://127.0.0.1:3000 — the IP literal, not localhost:
                # a local sign-in goes through the atproto loopback client,
                # which may only redirect to one, and the session cookie is
                # written for whatever host the browser is on.
pnpm test       # vitest across every package (PGlite in-process, no DATABASE_URL needed)
pnpm typecheck  # tsc --noEmit per package
pnpm build      # production build (vercel adapter)
pnpm lint       # eslint over the whole repo
pnpm check      # prettier --check over the whole repo
```

`dev`, `build` and `typecheck` fan out with `pnpm -r`; `test` is one vitest
run over every package. `lint`, `format` and `check` stay repo-wide, since
there is one eslint config and one prettier config. A single package:
`pnpm --filter @onandon/events-web <script>`.

Vite loads `.env` from the app, so a local `.env` belongs in `apps/web/`
next to `.env.example` — one at the repo root is read by nothing.

```bash
pnpm --filter @onandon/events-web generate-pwa  # rebuild the manifest and icons
```

## The database

The schema lives in `supabase/migrations/`, and the
[Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started)
is what applies it. Nothing in the app migrates: a service reaching a database
nobody pushed to answers `/healthz` with `the event store schema is not
present` and 503s, so **push before you deploy**.

A deploy does the push — `apps/api`'s Vercel **production** build runs
`supabase db push` against its own `DATABASE_URL` before the functions it is
building go live (`apps/api/src/migrate.ts`, `apps/api/DEPLOY.md` §0.2). A
preview build pushes nothing, and neither does a merge. By hand, against
anything else:

```bash
pnpm supabase db push --remote                   # the linked project
pnpm supabase db push --remote="$DATABASE_URL"   # a branch database, or any TLS Postgres
pnpm supabase migration new <name>               # a new, append-only step
```

`--remote` is the whole of it: **local is this CLI's default target**, so a
bare `db push` applies the schema to a local stack and says it succeeded. A
remote URL insists on TLS and fails with `server refused TLS connection`
against a plain local Postgres whatever `sslmode` says, so a local check goes
through the CLI's own stack instead. The repo pins the CLI (3.4.0, `pnpm supabase`) and
`supabase/config.toml` opts into the stack backend, which runs Postgres as host
processes — no container engine, and no port to keep clear, since each stack is
handed its own:

```bash
pnpm supabase start --runtime native        # prints the port it chose
pnpm supabase db reset                      # re-apply every migration to it
pnpm supabase stop                          # keeps its data
pnpm test:stack                             # what no PGlite can check: see below
```

`--runtime native` is not the default. Left to `auto` the CLI takes Docker when
an engine is reachable, and the choice sticks to the stack it created.

`pg_cron`, `pg_net` and Vault ship with the Supabase server, so the ingest
schedule is the one part of the schema no PGlite suite can execute.
`pnpm test:stack` is that check — the extensions, the `cron.job` entry, and a
request from pg_cron arriving at a stand-in for the API
(`packages/core/src/db/schedule.stack.test.ts`).

`db.major_version` matters only to the shadow database `db diff` builds and to
which server a local stack runs, and has to match whatever the CLI is pointed
at.

Append-only: a file that has shipped is never edited — the CLI keys applied
migrations on the leading timestamp and will not notice a changed body. Pick up
a schema change in the suites by nothing more than writing the file; every
PGlite store test applies this directory (`packages/core/src/test/migrations.ts`),
so the SQL under test is the SQL that ships.

### Which database

`supabase/migrations/` starts from an empty database: the first file creates the
five tables outright rather than altering anything. The project it describes is
the **new** one `apps/api` will serve from, not the database `apps/web` is
serving today — pointing the push at that one fails on the first `create table`,
which is the behaviour to want, since the alternative is a half-applied baseline
over live data. The two databases are independent for as long as both backends
run: nothing in Postgres is user-owned (saves and RSVPs live in the viewer's
repo, sessions and the activity log in redis), so the new store rebuilds itself
from the network while the old one keeps serving.

## Deployment

Two Vercel projects, one per app. Each one's **Root Directory** is its app
directory (`apps/web`, `apps/api`), with "Include source files outside of the
Root Directory" left on so the build can read `pnpm-workspace.yaml`, the
lockfile and `tsconfig.base.json`. Vercel reads `vercel.json` from that root
directory only, so with the setting unset the API project's 300s cron budget is
silently dropped.

### Where the front end finds the API

Two arrangements work, and they differ in one thing that cannot be undone:
whether viewers stay signed in.

**Proxied (recommended).** Leave `VITE_API_BASE_URL` unset and rewrite `/v1/*`
and the three public `/api/*` paths to the API project in front of the web one.
Every call the browser makes is then same-origin, so the session cookie needs
no `Domain`, CORS has nothing to allow, and `/oauth/*` stays on the web origin
— which is the atproto client identity every existing grant was given to.
The API needs `OAUTH_CLIENT_ORIGIN` set to the web origin so the authorize URL
it mints names that same client.

**Separate origin.** Set `VITE_API_BASE_URL` to the API's origin and add the
web origin to the API's `WEB_ORIGINS`. The cookie is then written by the API's
own `/oauth/callback`, so the client identity moves to the API origin and every
viewer is signed out once and re-consents on their PDS. A `client_id` is not
transferable, so there is no migration — this is a one-way, announceable step.
A subdomain (`api.events.onandon.cc`, under `events.onandon.cc`) keeps
`SameSite=Lax` working; a different registrable domain needs `SameSite=None` on
the cookie first.

| Variable              | Where      | Notes                                                                                                                                               |
| --------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VITE_API_BASE_URL`   | web, build | Origin the **browser** calls. Unset = same-origin. Inlined at build time, so a change needs a redeploy.                                             |
| `API_BASE_URL`        | web, run   | **Required.** Where **SSR** reaches the API, as a direct origin rather than back through this app's hostname. Unset, every render throws naming it. |
| `WEB_ORIGINS`         | api        | Front ends allowed to call it with credentials; CORS and CSRF read the same list, and its first entry names the canonical front end.                |
| `OAUTH_CLIENT_ORIGIN` | api        | The origin serving `/oauth/*` — the client identity. Unset it follows `APP_URL`, which is the separate-origin arrangement above.                    |

## Analytics

Cookieless PostHog, off unless configured. Settings live in
`apps/web/src/lib/analytics/config.ts`; the event taxonomy in
`apps/web/src/lib/analytics/events.ts`.

- `VITE_POSTHOG_KEY` — PostHog project API key. Unset means analytics is
  off, which is the local-dev default.
- `VITE_POSTHOG_HOST` — optional; defaults to `https://us.i.posthog.com`.

Both are `VITE_`-prefixed because Vite inlines them into the client bundle at
build time: setting them on Vercel takes effect on the **next deploy**, not
immediately.

**"Cookieless server hash mode" must be enabled in the PostHog project
settings** (Settings → Web analytics). The SDK sends
`cookieless_mode: 'always'`, and until the project accepts it, ingestion
drops every event.

No cookies, no localStorage, no person profiles, no `identify()` — visitor
identity is a hash PostHog computes server-side. Everything that works
without one is on: pageviews and pageleaves (the SDK watches
`history.pushState`), autocapture of clicks, submits and changes (element
text and attributes, never input values), rage and dead clicks, heatmaps,
unhandled exceptions and Core Web Vitals, plus the named events sent through
`track()`. Session replay and surveys are off because cookieless mode cannot
run them; feature flags are off because nothing uses them. Dead clicks,
exceptions and web vitals are lazy-loaded from PostHog's CDN on first use;
the SDK itself is a dynamic import, so it costs nothing until after
hydration. Typed text never leaves the browser: `?q=` and `?returnTo=` are
masked in every URL, and the referrer and autocaptured link hrefs are cut at
their query string in `before_send`.

## Ingestion

- `GET /api/cron/replay` (`CRON_SECRET` bearer auth) replays the jetstream firehose and backfills every known repo directly from its PDS via `com.atproto.repo.listRecords`.
- The schedule is a **pg_cron job in the event store's own database**, `supabase/migrations/20261128180000_ingest_replay_schedule.sql`: `ops.trigger_ingest_replay()` reads the API origin and the cron secret from Vault and calls the route over pg_net every five minutes. Nothing is scheduled on Vercel. A new database needs its two Vault secrets before the cron can do anything — see `apps/api/DEPLOY.md`.
- `VENUE_SEED_DIDS` seeds known publisher repos; repos discovered on the firehose are remembered in the store.
