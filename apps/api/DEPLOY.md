# Deploying @onandon/events-api

**Nothing here has been applied.** No agent touches production; these are the
exact steps and values for scazan to run. Until they are, `apps/api` is built
and tested in CI and deployed nowhere, and `apps/web` keeps serving the API
in-process exactly as it does today.

**The cron exists in two projects the moment this one is created.**
`/api/cron/replay` is served here now (VEN-1114), and `apps/web`'s copy is
still scheduled. Two schedules share one redis lease, so the second run of any
tick stands down rather than double-ingesting — but it is still a 300s
function started twice every five minutes. Remove the `crons` block from
`apps/web/vercel.json` in the same change that creates this project, or
accept the overlap knowingly until VEN-1116.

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
| `APP_URL`                               | **New value**: this service's own origin (e.g. `https://api.onandon.cc`). Not the web app's. It is also the OAuth client identity — see §3.                                                                                                                                                                                                                                                      |
| `WEB_ORIGINS`                           | **New variable**: comma-separated origins the browser calls the API from — the web app's production domain first, then any preview domain. CORS and CSRF read it, and so does the front-end origin the ics/RSS links point at, so **the first entry must be the canonical web app**. Unset falls back to `APP_URL`, which would reject the web app and put API links in every subscriber's feed. |
| `VITE_POSTHOG_KEY`, `VITE_POSTHOG_HOST` | Same project as apps/web, so server captures land in one place.                                                                                                                                                                                                                                                                                                                                  |
| `DEPLOY_ENV`                            | Only if preview deploys should not share production's redis keys beyond what `VERCEL_ENV` already gives. Production must be `production` (or unset, with `VERCEL_ENV=production`) or sessions and the activity log move to a prefixed namespace and look empty.                                                                                                                                  |

Everything else (`PG_*`, `BACKFILL_*`, `JETSTREAM_*`, …) has a default in
`packages/core/src/config.ts` and only needs setting to change it.

## 3. Decisions to make before the cutover (VEN-1116)

- **Which domain the API gets.** A subdomain of the web app's registrable
  domain (`api-events.onandon.cc` beside `events.onandon.cc`) keeps `atoll_sid`
  same-site, so `SameSite=Lax` stays a real backstop under the CSRF check. A
  separate domain needs `SameSite=None; Secure` on the cookie and a `Domain`
  attribute, after which the origin allowlist is the only CSRF layer left. The
  cookie attributes are in `@onandon/events-core/auth/cookie` and follow from this
  choice.
- **The OAuth client identity.** `/oauth/client-metadata.json` is served here
  now, and the origin serving it _is_ the client a PDS has on file. So while
  both apps serve `/oauth/*`, each deployment is its own OAuth client under
  its own `APP_URL` — which is what makes staging testable, and what means
  production's identity does not move until its `/oauth/*` does.

  When it does move, every grant viewers gave the old client stops applying:
  signed-in viewers are signed out and re-consent on their PDS. There is no
  migration for this — a client_id is not transferable — so the choices are to
  keep `/oauth/*` on the web app's origin indefinitely (the API serving a copy
  nobody routes to), or to take the re-consent once, deliberately, at a time
  it can be announced. VEN-1116 has to pick one; nothing before it does.

- **Who runs the cron.** The schedule should exist in exactly one project.
  Removing the `crons` block from `apps/web/vercel.json` is the second half of
  creating this one — see the note at the top.
