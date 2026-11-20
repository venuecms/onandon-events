# onandon

Event discovery across the open social web. Aggregates calendar events published on the AT Protocol (`community.lexicon.calendar.event`, Smoke Signal events, and the `com.venuecms.event.extras` sidecar) into a Postgres-backed store with search, tag, artist, and location filtering.

## Stack

- [TanStack Start](https://tanstack.com/start) (React, SSR, server functions) on Vercel
- shadcn/ui + Tailwind CSS v4
- Postgres (`DATABASE_URL`) for the event store — required; there is no
  fallback, and a process without it throws on the first store read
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
```

`packages/core` holds no react, vite or `@tanstack/*` dependency, and every
environment variable it reads is declared in `packages/core/src/config.ts`.
`apps/web` imports only its browser-safe modules — the renderers and parsers
both front ends share — which `apps/web/src/lib/client-safe-imports.test.ts`
is what holds.

## Development

```bash
pnpm install
export DATABASE_URL=postgres://…   # required; migrations run on first use
pnpm dev        # http://localhost:3000
pnpm test       # vitest across every package (PGlite in-process, no DATABASE_URL needed)
pnpm typecheck  # tsc --noEmit per package
pnpm build      # production build (vercel adapter)
pnpm lint       # eslint over the whole repo
pnpm check      # prettier --check over the whole repo
```

`dev`, `build` and `typecheck` fan out with `pnpm -r`; `test` is one vitest
run over every package. `lint`, `format` and `check` stay repo-wide, since
there is one eslint config and one prettier config. A single package:
`pnpm --filter @atoll/web <script>`.

Vite loads `.env` from the app, so a local `.env` belongs in `apps/web/`
next to `.env.example` — one at the repo root is read by nothing.

```bash
pnpm --filter @atoll/api db:migrate    # run migrations ahead of traffic
pnpm --filter @atoll/web generate-pwa  # rebuild the manifest and icons
```

## Deployment

Two Vercel projects, one per app. Each one's **Root Directory** is its app
directory (`apps/web`, `apps/api`), with "Include source files outside of the
Root Directory" left on so the build can read `pnpm-workspace.yaml`, the
lockfile and `tsconfig.base.json`. Vercel reads `vercel.json` from that root
directory only, so with the setting unset the API project's cron and its 300s
budget are silently dropped.

### Where the front end finds the API

- `VITE_API_BASE_URL` (web, build-time) — the origin the **browser** calls.
  Leave it empty and rewrite `/v1/*`, `/api/*` and `/oauth/*` to the API
  project in front of the web one: every call is then same-origin, so the
  session cookie needs no `Domain`, CORS has nothing to allow, and the atproto
  client id — a URL on the web origin — does not move. Setting it points the
  browser at another origin, which must then appear in the API's `WEB_ORIGINS`
  and hand out a cookie the web host can send.
- `API_BASE_URL` (web, runtime) — where **SSR** reaches the API. Optional: it
  falls back to `VITE_API_BASE_URL`, and then to the document request's own
  origin, which is the proxied arrangement above.
- `WEB_ORIGINS` (api) — the front ends allowed to call it with credentials.
  CORS and the CSRF check read the same list.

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

- `GET /api/cron/replay` (Vercel cron, `CRON_SECRET` bearer auth) replays the jetstream firehose and backfills every known repo directly from its PDS via `com.atproto.repo.listRecords`.
- `VENUE_SEED_DIDS` seeds known publisher repos; repos discovered on the firehose are remembered in the store.
