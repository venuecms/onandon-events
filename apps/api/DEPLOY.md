# Deploying @atoll/api

**Nothing here has been applied.** No agent touches production; these are the
exact steps and values for scazan to run. Until they are, `apps/api` is built
and tested in CI and deployed nowhere — and since VEN-1116 `apps/web` has no
backend of its own, so **the web app does not work until this project exists**
and `/v1/*` reaches it.

The cron is this project's alone: `apps/web/vercel.json` no longer schedules
one.

## 1. A second Vercel project

The repo is a pnpm workspace with two deployable apps, and a Vercel project
builds one root directory. apps/web already points at `apps/web`
(VEN-1107), so the API is a second project over the same repo.

- **New Project** → import `venuecms/venue-events`.
- **Root Directory**: `apps/api`. Leave "Include files outside the root
  directory" **on** — the build needs `packages/*` and the lockfile.
- **Framework Preset**: Other.
- **Build Command**: none (the `api/` functions are built from source).
- **Install Command**: default (`pnpm install`); the root `packageManager`
  pins pnpm 10.34.3.
- **Production Branch**: `main`, matching apps/web.

`apps/api/vercel.json` then supplies the rest:

- `crons` — `/api/cron/replay` every five minutes, the same schedule
  `apps/web/vercel.json` has today.
- `functions` — `maxDuration: 300` on `api/cron/replay.ts` alone. The replay
  drains the firehose for ~55s and then backfills every known repo, so it
  needs the long budget; nothing else should get it, which is why the cron is
  its own function file rather than a path inside the catch-all.
- `rewrites` — everything that is not a function file goes to the catch-all,
  so the Hono app owns paths outside `/api` (`/healthz` and `/oauth/*`).

**Unverified**, since this has never been deployed: that Vercel's router
prefers `api/cron/replay.ts` over `api/[[...route]].ts`, and that the rewrite
leaves both function paths alone. First deploy should check `/healthz`
answers, that `/api/cron/replay` reports a 300s duration in the function log,
and that a path outside `/api` routes at all. If the rewrite swallows the cron
path, the fallback is to drop `rewrites` and keep every route under `/api`.

## 2. Environment variables

Same values as apps/web unless noted. Set for Production, Preview and
Development.

| Variable                                | Notes                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`                          | Required. Same Postgres as apps/web — it is one event store, not two.                                                                                                                                                                                                                                                                                                                            |
| `REDIS_URL`                             | Same redis. Sessions, the activity log and the ingest lease all live there, so the two apps must share it or a viewer signed in on one is signed out on the other.                                                                                                                                                                                                                               |
| `CRON_SECRET`                           | **Check this is set.** An unset secret leaves the replay route open to any caller, which is a 300s function anyone can start. Same value as apps/web if that project has one.                                                                                                                                                                                                                    |
| `APP_URL`                               | **New value**: this service's own origin (e.g. `https://api-events.onandon.cc`). Not the web app's.                                                                                                                                                                                                                                                                                              |
| `OAUTH_CLIENT_ORIGIN`                   | **New variable**: the origin serving `/oauth/*`, which _is_ the OAuth client a PDS has on file. Set it to the **web app's** origin in the proxied arrangement — see §3. Unset it follows `APP_URL`, which moves the identity here and signs every viewer out.                                                                                                                                    |
| `WEB_ORIGINS`                           | **New variable**: comma-separated origins the browser calls the API from — the web app's production domain first, then any preview domain. CORS and CSRF read it, and so does the front-end origin the ics/RSS links point at, so **the first entry must be the canonical web app**. Unset falls back to `APP_URL`, which would reject the web app and put API links in every subscriber's feed. |
| `VITE_POSTHOG_KEY`, `VITE_POSTHOG_HOST` | Same project as apps/web, so server captures land in one place.                                                                                                                                                                                                                                                                                                                                  |
| `DEPLOY_ENV`                            | Only if preview deploys should not share production's redis keys beyond what `VERCEL_ENV` already gives. Production must be `production` (or unset, with `VERCEL_ENV=production`) or sessions and the activity log move to a prefixed namespace and look empty.                                                                                                                                  |

Everything else (`PG_*`, `BACKFILL_*`, `JETSTREAM_*`, …) has a default in
`packages/core/src/config.ts` and only needs setting to change it.

On the **web** project, two variables and nothing else changes:

| Variable            | Notes                                                                                                                                                                         |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `API_BASE_URL`      | **Required.** Where an SSR render reaches the API, direct — not back through this app's own hostname. Unset, every render throws naming the variable. Runtime, so no rebuild. |
| `VITE_API_BASE_URL` | Leave **unset** for the proxied arrangement (§3). Build-time, so setting or clearing it needs a redeploy, not just a redeploy of the env.                                     |

A preview deployment needs `API_BASE_URL` too, or previews render nothing.

## 2b. Domains

Proxied needs **no DNS**: the API project can keep its `*.vercel.app` URL,
since only the web project's rewrite and `API_BASE_URL` ever name it — which
is also what keeps the hostname renameable later. Separate origins need the
domain added to the API project and a CNAME, and then the name is permanent
(§3).

## 3. Which origin the browser talks to

The decision VEN-1116 had to make, and the one thing in this file that cannot
be undone: whether the cutover signs every viewer out.

**Proxied — recommended, and what the code defaults to.** The browser only
ever reaches the web origin; rewrites in front of the web project send the API
its traffic. Nothing about the session changes: `atoll_sid` is written by the
web origin's own `/oauth/callback` and sent on every `/v1` call because those
calls are same-origin. The atproto client identity stays exactly where it is.

- web project: leave `VITE_API_BASE_URL` unset, set `API_BASE_URL` to the API's
  direct origin, and add rewrites to `apps/web/vercel.json`:

  ```json
  {
    "rewrites": [
      { "source": "/v1/:path*", "destination": "https://<api-host>/v1/:path*" },
      {
        "source": "/api/calendar.ics",
        "destination": "https://<api-host>/api/calendar.ics"
      },
      {
        "source": "/api/feed.xml",
        "destination": "https://<api-host>/api/feed.xml"
      },
      {
        "source": "/api/v2/media/:path*",
        "destination": "https://<api-host>/api/v2/media/:path*"
      }
    ]
  }
  ```

  `/oauth/*` is deliberately **not** rewritten: the web app serves it, which is
  what keeps the client id and the cookie where they are.

- api project: `OAUTH_CLIENT_ORIGIN=https://<web-host>`, so the authorize URL
  this service mints names the client the web origin serves. Without it the URL
  names this service, the PDS sets the cookie here, and the web origin can
  never send it — a sign-in that silently leaves the viewer signed out.

**Separate origin.** The browser calls the API directly:
`VITE_API_BASE_URL=https://<api-host>` on the web project, the web origin in
`WEB_ORIGINS`, and `OAUTH_CLIENT_ORIGIN` left unset so the identity follows
`APP_URL` here. Then `/oauth/callback` is this service's, the cookie is written
on this origin, and **every grant viewers gave the old client stops applying**:
they are signed out and re-consent on their PDS. A `client_id` is not
transferable, so there is no migration — take it once, deliberately, at a time
it can be announced. A subdomain (`api-events.onandon.cc` beside
`events.onandon.cc`) keeps the cookie same-site, so `SameSite=Lax` stays a real
backstop under the CSRF check;
a different registrable domain needs `SameSite=None; Secure` and a `Domain`
attribute in `@atoll/core/auth/cookie` first, after which the origin allowlist
is the only CSRF layer left.

## 4. Rollout order

1. Create this project (§1) with its environment (§2) and the
   `OAUTH_CLIENT_ORIGIN` the arrangement in §3 calls for. Check `/healthz`,
   that `/api/cron/replay` reports a 300s budget, and that `/v1/events`
   answers.
2. Set the web project's `API_BASE_URL` (and `VITE_API_BASE_URL` if separate
   origins) and add the rewrites. A web deploy is needed either way:
   `VITE_*` is inlined at build time.
3. Deploy the release branch to the web project. Check a feed page, an event
   page, a sign-in, a save, that an event card's **artist images load** — those
   come through `/api/v2/media/*`, which only the rewrite serves now — and that
   `/api/calendar.ics?did=…` still answers for an existing subscriber URL.
4. Rolling back is the reverse of 2 — the previous web deployment carries its
   own backend copy only if it predates VEN-1116, so after that the rollback
   is to the API project's previous deployment, not the web one's.

Between 1 and 3 both projects run the replay cron, which is safe: the two
contend for the same redis ingest lease, which is the one key shared across
environments, so the loser returns having done nothing. The web one stops on
its own at step 3 — Vercel takes the schedule from `vercel.json`, and that
file no longer has one.

## 5. Preview deployments

The rewrite destination in `apps/web/vercel.json` is a literal, so a preview
of the web app proxies to whatever host is written there — production's API,
unless a preview-scoped arrangement is built. Reads are fine. **Mutations
403**: the CSRF check compares the browser's `Origin` against `WEB_ORIGINS`,
and a per-deployment preview URL is not in it. The cheap fix is to add the
branch alias previews actually get used on (the `…-git-dev-….vercel.app` one)
to `WEB_ORIGINS` after the canonical origin — first entry is load-bearing, it
names the front end that ics and RSS links point at. One-off deployment URLs
stay read-only; nothing in the code can allowlist them, since the list holds
origins and not patterns.
