# @atoll/api

The Hono service that hosts the API surface. `createApp()` in `src/app.ts`
builds it; `src/entry.node.ts` serves it under plain node and
`src/entry.vercel.ts` under Vercel, and those two entries are the only files
that know which. It serves `GET /healthz` and, under `/v1`, the public reads
and the viewer/session surface; the infra routes (ics, feed, media, cron,
OAuth) land in VEN-1114 and the served OpenAPI document in VEN-1115.

```
pnpm --filter @atoll/api dev     # node --watch, reads .env, port 3001
pnpm --filter @atoll/api test
```

Copy `.env.example` to `.env` for local dev. `DATABASE_URL` is the only
required variable; migrations run on the first query.

## Conventions

**Modules import their siblings by relative path with an explicit `.ts`.** The
entry runs under plain `node`, which resolves neither an extensionless
specifier nor an `imports`-map target it would have to add `.ts` to. There is
deliberately no `#/` alias here (that one is apps/web's) and no alias in
`vitest.config.ts`, so a module vitest loads is one node can load too.

For the same reason `@atoll/core` may use no TypeScript that node's strip-only
mode rejects — a parameter property, an enum, a namespace — and neither may
`@atoll/contracts`. The guard is `tests/node-loadable.test.ts`; without it the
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
part of the chain — VEN-1114's cron routes take it.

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

Every handler is a few lines: the payloads are built in `@atoll/core`, which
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
screen's packs and suggestions. Each wraps the same `@atoll/core` call its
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

`atoll_sid` still carries `SameSite=Lax` (`@atoll/core/auth/cookie`). If the
API ends up on a different registrable domain from the web app it needs
`SameSite=None; Secure`, at which point this check is the only layer left —
that is a deployment decision, see DEPLOY.md.

## Deploying

`vercel.json` and DEPLOY.md are prepared but **not applied**: creating the
Vercel project, setting its environment and moving the cron are scazan's to
run.
