# @onandon/events-api

The Hono service that hosts the API surface. `createApp()` in `src/app.ts`
builds it and `src/entry.node.ts` serves it on `$PORT`. It serves
`GET /healthz`, the six infra routes below, and under `/v1` the public reads
and the viewer/session surface.

```
pnpm --filter @onandon/events-api dev     # node --watch, reads .env, port 3001
pnpm --filter @onandon/events-api test
pnpm --filter @onandon/events-api bundle  # dist/server.mjs, one file, no deps
```

**Nothing here knows which platform it runs on.** `src/deploy/` holds one
directory per host — an entry adapting `createApp()` to what that host calls,
and a build packaging the bundle the way it expects — and `vercel.json` is the
only platform config file. Delete both and `pnpm bundle` plus
`node dist/server.mjs` still deploy the service anywhere that runs Node;
`src/deploy/boundary.test.ts` fails if that stops being true. DEPLOY.md §1.1
has the commands.

Copy `.env.example` to `.env` for local dev. `DATABASE_URL` is the only
required variable, and **nothing in this service applies the schema** — that is
`supabase/migrations/`, and only the CLI pushes it:

```
pnpm supabase start --runtime native          # a local stack, migrations applied
pnpm supabase db push --remote=<url>          # a database you already have
```

A database nobody pushed to answers `/healthz` with `the event store schema is
not present` and 500s every read. DEPLOY.md §0 is the whole of it.

## For a consumer

**The spec is `GET /openapi.json`** — OpenAPI 3.1, generated from the same
route definitions the service routes with, so it cannot describe a surface
this deployment does not serve. `GET /docs` is the same document in Scalar's
reference UI. Both are served by every deployment, so the one to read is the
one you are calling; `servers` names that origin, taken off the request.

**`/v1` is the stable surface.** Fields get added to a payload, never removed
or retyped; a breaking change arrives as `/v2`. The infra routes (`/api/*`,
`/oauth/*`) are unversioned, because external consumers already point at those
URLs. The document's `info.version` describes the document, not the
deployment.

**Authentication is a cookie session and nothing else.** `atoll_sid` is set at
the end of the atproto OAuth flow and there is no way to mint one directly, so
the whole viewer surface is reachable only from a browser that has signed in
through this deployment. Each operation declares which of the three it is: it
requires the cookie, it reads one when present and answers as signed out
otherwise, or it ignores it. Unsafe methods carrying the cookie also have to
come from a `WEB_ORIGINS` origin — see CSRF below.

**There are no API keys and no rate limiting yet.** Nor is there CORS for
anyone but `WEB_ORIGINS`, so a third-party page cannot call this from the
browser today; a server-side consumer can. All three are future work and all
three are the reason to treat the surface as best-effort rather than as
something to build a product on yet.

**Caching.** A public read may be answered from the CDN or from a shared
read-through cache for up to a couple of minutes, so a write is not
immediately visible to one. Everything viewer-scoped answers
`Cache-Control: no-store`.

**Errors** are RFC 9457 `application/problem+json`. Branch on `code`, which is
stable, rather than on `title` or on the status alone; `requestId` matches the
response's `X-Request-Id` and is what to quote in a bug report.

The spec is checked on every test run (`src/openapi.test.ts`): it is validated
against the OpenAPI 3.1 schema, and the route inventory — path, method, tags,
who may call it, which statuses it answers — is snapshotted to
`src/__snapshots__/openapi-inventory.txt`, so losing or renaming a route is a
diff a reviewer sees rather than a silently narrower API.

## Conventions

**Modules import their siblings by relative path with an explicit `.ts`.** The
entry runs under plain `node`, which resolves neither an extensionless
specifier nor an `imports`-map target it would have to add `.ts` to. There is
deliberately no `#/` alias here (that one is apps/web's) and no alias in
`vitest.config.ts`, so a module vitest loads is one node can load too.

For the same reason `@onandon/events-core` may use no TypeScript that node's strip-only
mode rejects — a parameter property, an enum, a namespace — and neither may
`@onandon/events-contracts`. The guard is `tests/node-loadable.test.ts`; without it the
symptom is a boot that never happens.

**The node entry imports the app dynamically.** Static imports are evaluated
before the entry's body runs, and core snapshots some variables at module
scope (`db/client.ts` reads `DATABASE_URL` there), so loading `.env` first
only works if the app is imported after. `src/entry.test.ts` holds that.

## Middleware, in order

`requestId` → `cors` → `session` → `csrf` → `posthogCapture`.

The id comes first so every log line and problem document carries one. CORS
precedes the session so a rejected preflight never touches the session store.
CSRF follows the session read, because what it protects is the cookie that
read uses. PostHog is innermost, so what it reports is a handler failing
rather than a request the service deliberately refused.

The request id is always minted here and never read off the request: this
service is public, so an inbound one is a value any caller chooses, and it
reaches the log line a 5xx is correlated by. A caller that wants to tie its
own log to ours reads the id off the response.

`cachePolicy` sits between the id and CORS; see Cache policy below for why it
is in the chain rather than on the routes that use it.

`requireCronSecret()` (`src/middleware/cron.ts`) is a route-level helper, not
part of the chain — `/api/cron/replay` carries it in its own `createRoute`.

## The infra routes

Six routes that are not RPC, each at the URL apps/web serves it at today,
because an external consumer already points at that URL: calendar
subscriptions, RSS readers, a record's media hrefs, the event store's own
pg_cron job, and an authorization server's redirect.

| Route                             | Notes                                     |
| --------------------------------- | ----------------------------------------- |
| `GET /api/calendar.ics?did=`      | One account's saved events, RFC 5545      |
| `GET /api/feed.xml?did=`          | One account's For You feed, RSS 2.0       |
| `GET\|HEAD /api/v2/media/*`       | Same-origin mirror of app.venuecms.com    |
| `GET /api/cron/replay`            | The ingest replay, bearer-authenticated   |
| `GET /oauth/callback`             | Finishes sign-in; `Set-Cookie` + 302      |
| `GET /oauth/client-metadata.json` | The atproto client document a PDS fetches |

Three things changed in the port, all of them forced by the move:

**Errors are problem documents.** apps/web answered `{"error":"invalid did"}`;
these answer RFC 9457 like every other route here. The statuses are the same
ones — 400, 404, 502 — and nothing but a status reaches a calendar app.

**The links point at the front end, not at this service.** `APP_URL` is this
deployment's origin, so an event link built from it (or from the request)
would resolve to `api.…/events/…` once the two are separate hosts — a dead
link written once into every subscriber's reader, which keeps the first copy
of an item it files. `webAppOrigin()` names the front end instead: the first
`WEB_ORIGINS` entry, so that list's order is load-bearing. The feed's own
self-link is on that origin too: a reader may replace the URL it has with it,
and this path is served there — rewritten to this service, or 308ing here from
it — while this service's own hostname is the one DEPLOY.md promises stays
renameable. With no front end configured, both fall back to the request's own
origin, which is the single-deployment case.

**`/api/cron/replay` keeps the report out of the response.** A failed stage is
still a 500, which is what the deployment's log reads. The report itself goes to
`console.error`: it carries each stage's error message, which for a store
failure is a pg error naming the host and the role, and the route answers
unauthenticated whenever `CRON_SECRET` is unset.

Its caller is a pg_cron job in the event store's database, not a schedule on
the host (`supabase/migrations/20261128180000_ingest_replay_schedule.sql`).
pg_net answers asynchronously, so the schedule reports success as soon as the
request is queued and a 500 here is visible only in `net._http_response` and
the deployment's log. DEPLOY.md §0.1 has the Vault secrets it reads and the two
queries that watch it.

The media proxy is the one route not declared with `createRoute`. It serves
arbitrary bytes under a greedy wildcard, and an OpenAPI `{path}` template
matches no slashes — documenting it would publish a route that does not exist.

### OAuth, and whose client this is

`/oauth/client-metadata.json` _is_ the client identity: a PDS has the metadata
URL on file, so the origin serving it is the client. `APP_URL` decides that
origin, which is what makes a staging client testable against a staging
deployment. Pointing production's `/oauth/*` at a new origin is a different
act — it mints a new client, and the grants viewers gave the old one do not
carry over. That is a cutover decision, not a deploy; see DEPLOY.md.

### Health

`GET /healthz` pings Postgres and redis. Postgres down is `down` and 503: the
instance cannot serve and should leave the rotation. Redis down is `degraded`
and 200 — it costs the activity log, sessions and the cache, but answering 503
would pull every instance out over a blip while the read path was fine. No
`REDIS_URL` at all is `skipped`. The underlying error is logged and never put
in the response; the endpoint is public and a pg failure names the host and
the role. The db probe goes through `getDb()`, so on a process's first call it
also runs the migrator — hence its longer budget.

### Errors

Everything answers RFC 9457 `application/problem+json` with the request id.
`ApiError` is what a handler throws to choose a status; anything else is a bug
and becomes a 500 whose message is withheld. A failed `createRoute` validation
takes the same shape, with the zod issues attached.

### Session

`c.var.viewer()` is the viewer with a live atproto grant; `c.var.viewerUser()`
is the cheap cookie→KV read. Both are lazy and memoized, so a public read pays
for neither, and both answer null rather than throwing — a broken session store
leaves the viewer reading as signed out, not every page 500ing. The
`Set-Cookie` core hands back (the teardown that clears `atoll_sid` when the
grant is provably gone) is applied after the handler.

`c.var.viewerOrThrow()` is the same restore, rejecting when the session store
could not answer, and it is what the core readers take. Several of them tell a
signed-out viewer apart from an unreadable one in their payload — `/v1/saved`
answers `degraded` for the second and an empty signed-out list for the first —
so handing them the lenient reader would report an outage as "you aren't
signed in". It shares `viewer()`'s one lookup.

### The viewer surface (`/v1`)

Auth and identity: `POST /v1/auth/login`, `POST /v1/auth/logout`,
`GET /v1/auth/session`, `GET /v1/viewer`, `GET /v1/viewer/locale`. The two
reads are deliberately asymmetric — `/v1/viewer` is the cookie→KV read and may
lag a grant that has just died, `/v1/auth/session` restores the grant, and the
login page gates on the strict one.

Curation: `POST /v1/saves`, `POST /v1/follows`, `GET /v1/saved`,
`GET /v1/feed/for-you` and its `/earlier` and `/filtered` variants. Activity:
`GET /v1/activity` and `GET /v1/accounts/{did}/activity` — the second is
scoped by publisher rather than by the viewer's graph, on purpose, and must
stay that way. RSVP: `POST /v1/rsvps`,
`GET /v1/events/{did}/{rkey}/viewer-state`. Onboarding submits:
`POST /v1/onboarding/prefs` (app-session gate; no repo write) and
`POST /v1/onboarding/follow-pack`. Venues: `GET /v1/venues/{did}/viewer`,
`POST /v1/venues/{did}/claim`. Map: `GET /v1/map/events/followed`.

Every handler is a few lines: the payloads are built in `@onandon/events-core`, which
apps/web's server fns call too, so the two front ends cannot answer differently
(`apps/web/src/lib/functions-delegate.test.ts` holds that). Core's three
refusals — `SignInRequiredError`, `VenueNotOwnedError`, `SubjectNotFoundError`
— become 401, 403 and 404 with their own message as the detail, because the
sentence a viewer reads is "Sign in to save events" and not "Unauthorized".

**None of these may carry `publicCache()`.** They all vary by viewer, so each
takes `noStore()` instead; `src/routes/no-public-cache.test.ts` asserts no
session route module so much as imports the public policy. Three domains have
a public half as well — the map, the welcome screen and a venue page — and the
viewer half of each is its own `-viewer.ts` module, so that check stays a
whole-file one.

### Public reads

`/v1` is the public, cacheable half of the surface: the feed and its facets,
one event, the four reads a venue page makes, the map, and the welcome
screen's packs and suggestions. Each wraps the same `@onandon/events-core` call its
server fn in apps/web wraps, through the same `cache()` entry — the API and
the app read the same Redis entries, so neither warms a cache the other
cannot use.

Two differences from the server fns, both forced by HTTP. An event the index
has never seen is a 404 here where the fn answered `null`, because its caller
was a route that renders a not-found page. And `/v1/onboarding` and
`/v1/onboarding/follow-suggestions` carry only the public half of what their
fns return: who is asking — their follows, their saved region, whether they
are signed in — is the viewer surface's above, and is what lets these two
carry a CDN policy their fns never could.

### Cache policy

`publicCache()` (`src/cache-policy.ts`) is what replaces `cachePublicly()`.
A route opts in at its definition; putting it on a request that read the
session — or on a response that sets a cookie — throws, because a
viewer-varying answer held at the CDN is one viewer's saved events served to
another, and a silently skipped header is a bug nobody would trace back.
Headers land only on a 2xx GET: pinning a 404 at the edge holds the error for
the whole window.

_Which_ 2xx is the handler's call, through `c.var.cachePublicly()` — the
second half of what `cachePublicly()` did. An empty feed may be a store that
ingestion fills seconds from now, a venue with no events one whose first lands
in a moment, and the edge would hold either for the whole window. So a handler
vouches for the answers worth keeping, and `cachePolicy` (the base chain)
makes vouching on a route with no `publicCache()` a throw rather than a
response that silently never reaches the edge.

### CSRF

apps/web got this from one line in `src/start.ts`:

```ts
createCsrfMiddleware({
  filter: ({ handlerType }) => handlerType === 'serverFn',
})
```

which demands `Sec-Fetch-Site: same-origin` — a test every legitimate browser
call fails once the front end is on another origin with
`credentials: 'include'`. The rule here is the one that was actually being
enforced: **a request may act with the viewer's ambient authority only if a
page this deployment trusts sent it.** So the check applies exactly when an
unsafe method carries the `atoll_sid` cookie, and the allowlist is `WEB_ORIGINS`
— the same list CORS reads, because an origin CORS permits and CSRF rejects is
a feature that half works. It fails closed: a cookie-bearing mutation with no
`Origin`, `Sec-Fetch-Site` or `Referer` is rejected.

Two consequences, both deliberate:

- **No exemption list.** `/oauth/callback` is a top-level GET whose `state`
  parameter is its own anti-forgery token; `/api/cron/replay` is a
  bearer-authenticated GET that never reads the cookie. Both are safe methods,
  so neither needs naming.
- **A mutation with no cookie is anonymous**, so there is no ambient authority
  to borrow. When token auth arrives it must bring its own answer here rather
  than inheriting that skip.

`atoll_sid` still carries `SameSite=Lax` (`@onandon/events-core/auth/cookie`). If the
API ends up on a different registrable domain from the web app it needs
`SameSite=None; Secure`, at which point this check is the only layer left —
that is a deployment decision, see DEPLOY.md.

### Adding a route to the document

A route is in the document by being a `createRoute` — there is no separate
registration, and `src/openapi.ts` only supplies what the generator cannot
infer: the info block, the server, and the tag list.

Three things a new route owes the document, each held by `openapi.test.ts`:

- **A `summary`**, and a `tags` entry that is already in `API_TAGS`. A tag
  nobody declared renders as an unnamed section; one nobody uses renders as an
  empty one.
- **A `security`**, from `src/security.ts` — `SESSION_REQUIRED`,
  `SESSION_OPTIONAL`, `CRON_SECRET_REQUIRED` or `PUBLIC`. Including the public
  ones: an operation that declares none inherits the document's default, so
  "open on purpose" and "nobody decided" would publish identically.
  `SESSION_OPTIONAL` is the one most reads here want — most of them answer a
  signed-out viewer with a signed-out payload rather than a 401, and demanding
  the cookie would have a generated client refuse to call them.
- **A problem document for every 4xx**, through `problem(status, …)` in
  `routes/viewer-route.ts`, which builds the example by running the status
  through `toProblem` — the same function the real response goes through, so an
  example cannot drift from it or publish a message a 5xx withholds.

Examples for the payloads a consumer meets first live in `src/examples.ts`,
typed against the contracts and parsed against them in the test. The media
proxy is the one route deliberately absent, for the reason above.

**Known gap: a write body publishes `schema: {}`.** A `*InputInputSchema` is
`coerced()`, which is `z.pipe(z.unknown().transform(fn), shape)`, and
zod-to-openapi documents a pipe of that form from its _input_ side — which is
`z.unknown()`. Responses are unaffected (they are the plain output schemas and
`$ref` correctly), and so are query and path parameters, which the generator
unwraps through `cleanParameter`. Two obvious workarounds do not help:
`.meta({ id })` on the pipe emits a `$ref` to an empty component, and
rebuilding it as `z.preprocess` throws inside the generator. The fix has to
make the output shape reachable, which means a contracts change — VEN-1149.
Until then every write carries a body example, which is what a caller actually
reads from.

## Deploying

`vercel.json` and DEPLOY.md are prepared but **not applied**: creating the
Vercel project, setting its environment, pushing the migrations and creating
the two Vault secrets the schedule reads are scazan's to run.
