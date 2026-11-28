# Deploying @onandon/events-api

**Nothing here has been applied.** No agent touches production; these are the
exact steps and values for scazan to run. Until they are, `apps/api` is built
and tested in CI and deployed nowhere, and `apps/web` keeps serving the API
in-process exactly as it does today. The frontend cutover (VEN-1116) is a
separate change, stacked on this one; nothing in this file needs it, and
§0 is deliberately runnable on its own.

**This project schedules nothing on Vercel.** The ingest is a pg_cron job in
the event store's own database (§0.1) calling this service's
`/api/cron/replay` over HTTP, so this project's `vercel.json` has no `crons`
key. `apps/web/vercel.json` keeps its own, because it still has its own
database to fill — §4 is where the one way those two interfere is dealt with.

## 0. The database

This project points at a **new, empty Supabase database**, not the one apps/web
is serving from today. That is what lets the API ship before the front end:
nothing in Postgres is user-owned (saves and RSVPs live in the viewer's repo,
sessions and the activity log in redis), so the new store rebuilds itself from
the network while the current web deployment keeps serving the old one.

Create the project, then give GitHub what it needs to push to it — after that
a merge applies the schema and nothing here is run by hand again
(`.github/workflows/supabase-migrations.yml`, §0.2). To push the first time
from a checkout instead:

```bash
pnpm supabase login                       # once, interactively
pnpm supabase link --project-ref <ref>    # once; asks for the DB password
pnpm supabase db push --remote            # applies supabase/migrations/
```

`--remote` is not optional: this CLI pushes to the **local** stack by default,
so a bare `db push` on a machine with one applies the schema there and reports
success.

Pointing either of those at the database apps/web is on does **not** migrate
it: the baseline creates its five tables outright, so the push fails on the
first `create table` with nothing applied. That is the intended behaviour —
there is no in-place upgrade from the seven hand-rolled steps to the baseline,
and a partial one over live data is worse than a refusal.

Two migrations:

- `20261128000000_event_store.sql` creates five tables and their indexes. It
  needs no extension and no elevated role, and it enables RLS on every table
  with no policies — Supabase serves `public` over PostgREST, and without that
  the project's anon key could read and write `events`. This service connects
  as the tables' owner, which RLS does not apply to.
- `20261128180000_ingest_replay_schedule.sql` enables `pg_cron` and `pg_net`
  and schedules the replay (§0.1). Both extensions are available on every
  Supabase project; the push enables them. It applies as `postgres`, which is
  what the push connects as: supautils hands the `cron` schema to
  `supabase_admin` and leaves `postgres` able to schedule into it. Should a
  hosted project refuse the schedule for want of privileges, enable pg_cron
  from Database → Extensions first and push again.

Set `db.major_version` in `supabase/config.toml` to the project's own Postgres
version if it is not 17 (`show server_version;`). It only affects `db diff`, but
a mismatch makes that command report two Postgres releases' differences as
schema drift.

Both migrations are checked against a real Supabase Postgres before they are
pushed — the PGlite the store suites use has no `pg_cron`, `pg_net` or Vault:

```bash
pnpm test:stack   # starts a local Supabase, resets it, asserts §0.1 end to end
```

That runs the CLI's native runtime — host processes, no container engine — and
asserts the extensions, the `cron.job` entry, the raise when a secret is
missing, and a real request arriving at a stand-in for this service. It leaves
nothing running. To poke at the same database by hand:

```bash
pnpm supabase start --runtime native   # prints the port it chose
pnpm supabase stop
```

Verify with `/healthz` once §1 is up: a database with no schema answers 503 and
`the event store schema is not present`, which distinguishes "not pushed" from
"not reachable".

### 0.1 The ingest schedule, and the two Vault secrets it needs

`cron.job` gets one entry, `ingest-replay`, running
`select ops.trigger_ingest_replay()` every five minutes. That function GETs
`<origin>/api/cron/replay` with a bearer token, both of which it reads from
Vault at call time — the schedule is checked in, the environment is not. **It
raises until both secrets exist**, so run this once per database, after the
push:

```sql
select vault.create_secret('https://api-events.onandon.cc', 'ingest_api_origin');
select vault.create_secret('<the same value as this project''s CRON_SECRET>', 'ingest_cron_secret');
```

No trailing slash on the origin, and it must be the API's own host (§1), not
the web app's — the route exists only here. To change either later,
`select vault.update_secret(id, '<new value>')`; do not add a second secret
under the same name, since the function reads by name and would then pick
arbitrarily.

Watching it:

```sql
select status, return_message, start_time from cron.job_run_details
  where jobid = (select jobid from cron.job where jobname = 'ingest-replay')
  order by start_time desc limit 10;
select status_code, error_msg, created from net._http_response order by id desc limit 10;
```

The first is the only place a missing secret shows up. The second is the only
place an HTTP failure does: pg_net answers asynchronously, so a 401 or a
timeout leaves the cron run itself reported as succeeded. pg_net keeps those
rows about six hours. The request carries the route's own 300s timeout, which
matches `maxDuration`; a replay uses most of it.

An unreachable API is harmless and self-healing — the replay is idempotent and
the next tick picks up where the cursor left off. That is also why pushing this
migration ahead of §1 is safe: with no secrets in Vault the job raises every
five minutes and calls nothing, and with them set but no service deployed the
pg_net request simply fails.

Creating the secrets is the step that starts the two ingests competing for the
redis lease, so it is the one to hold back until the new store is wanted —
step 3 of §4, and the subsection after it for what the contention costs and
the three ways around it.

### 0.2 The push on merge

`.github/workflows/supabase-migrations.yml` runs `pnpm supabase db push` when a
commit touching `supabase/` lands on `dev` or `main`. It needs three values per
branch, which is why it names a GitHub **environment** after the branch —
`supabase-dev` and `supabase-main` — rather than reading repository secrets:
the environment is what keeps a merge to `dev` away from the production
project. Create both under Settings → Environments, each with:

| Secret                  | Where to find it                                                          |
| ----------------------- | ------------------------------------------------------------------------- |
| `SUPABASE_ACCESS_TOKEN` | Supabase dashboard → Account → Access Tokens. A personal token; scope it. |
| `SUPABASE_PROJECT_REF`  | The project's Settings → General → Reference ID (also in its URL).        |
| `SUPABASE_DB_PASSWORD`  | The database password set when the project was created.                   |

Point both environments at the **same** project while only the API has a new
database, or give `dev` its own project — not at apps/web's database, which
§0 explains refuses the push anyway. Until the secrets exist the workflow fails
on the first push to a path under `supabase/`, deliberately: a schema change
that silently did not apply is the failure this whole arrangement exists to
prevent, and the run log is the only place it would ever have shown up. A
`workflow_dispatch` re-runs it once they are set, so the secrets can arrive
after the merge.

The workflow pushes and does nothing else — no `db reset`, no `db diff`, no
branch database, and `--skip-vault` so it cannot touch the two secrets in
§0.1. It can drop nothing that a reviewed migration does not drop.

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

- `functions` — `maxDuration: 300` on `api/cron/replay.ts` alone. The replay
  drains the firehose for ~55s and then backfills every known repo, so it
  needs the long budget; nothing else should get it, which is why the replay is
  its own function file rather than a path inside the catch-all. No `crons`
  key: the schedule is the database's (§0.1), but the budget is still this
  project's, since the budget belongs to whoever serves the request.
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
| `DATABASE_URL`                          | Required. The **new** Supabase database from §0, _not_ the one apps/web is on. The current web deployment keeps its own until the cutover deploy replaces it. Connect as `postgres`: the role is load-bearing, see below.                                                                                                                                                                        |
| `REDIS_URL`                             | Same redis. Sessions, the activity log and the ingest lease all live there, so the two apps must share it or a viewer signed in on one is signed out on the other.                                                                                                                                                                                                                               |
| `CRON_SECRET`                           | **Check this is set**, and that the `ingest_cron_secret` Vault secret (§0.1) holds the same value — the schedule presents it as a bearer token, and a mismatch 401s every tick. An unset secret leaves the replay route open to any caller, which is a 300s function anyone can start. Same value as apps/web if that project has one.                                                           |
| `APP_URL`                               | **New value**: this service's own origin (e.g. `https://api-events.onandon.cc`). Not the web app's.                                                                                                                                                                                                                                                                                              |
| `OAUTH_CLIENT_ORIGIN`                   | **New variable**: the origin serving `/oauth/*`, which _is_ the OAuth client a PDS has on file. Set it to the **web app's** origin in the proxied arrangement — see §3. Unset it follows `APP_URL`, which moves the identity here and signs every viewer out.                                                                                                                                    |
| `WEB_ORIGINS`                           | **New variable**: comma-separated origins the browser calls the API from — the web app's production domain first, then any preview domain. CORS and CSRF read it, and so does the front-end origin the ics/RSS links point at, so **the first entry must be the canonical web app**. Unset falls back to `APP_URL`, which would reject the web app and put API links in every subscriber's feed. |
| `VITE_POSTHOG_KEY`, `VITE_POSTHOG_HOST` | Same project as apps/web, so server captures land in one place.                                                                                                                                                                                                                                                                                                                                  |
| `DEPLOY_ENV`                            | Only if preview deploys should not share production's redis keys beyond what `VERCEL_ENV` already gives. Production must be `production` (or unset, with `VERCEL_ENV=production`) or sessions and the activity log move to a prefixed namespace and look empty.                                                                                                                                  |

Everything else (`PG_*`, `BACKFILL_*`, `JETSTREAM_*`, …) has a default in
`packages/core/src/config.ts` and only needs setting to change it.

**Which role `DATABASE_URL` connects as is part of the schema.** §0's baseline
enables RLS on all five tables and writes no policies, which is what stops the
project's anon key reaching them over PostgREST. RLS does not apply to a
table's owner, so the connection string Supabase gives you — `postgres`, the
role the push ran as — reads and writes normally. Any other role gets zero
rows from every select and no error, and the `/healthz` schema probe still
answers ok because the tables do exist. That failure reads exactly like an
empty database: a feed with nothing in it and an ingest that appears to run.
A role other than the owner would need a policy per table, which is a
migration, not a setting.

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
attribute in `@onandon/events-core/auth/cookie` first, after which the origin allowlist
is the only CSRF layer left.

## 4. Rollout order

1. Create the Supabase project, give the `supabase-*` GitHub environments its
   secrets (§0.2), and merge the migrations PR — that pushes the schema. The
   push schedules the cron, which raises on every tick until step 3 gives it
   its secrets — harmless, and it means nothing calls a service that does not
   exist yet. This step stands alone: nothing after it is needed for the
   current web deployment to keep working, which is why it is its own PR.
2. Create this Vercel project (§1) with its environment (§2) and the
   `OAUTH_CLIENT_ORIGIN` the arrangement in §3 calls for. Check `/healthz`,
   that `/api/cron/replay` reports a 300s budget, and that `/v1/events`
   answers — with an empty `events` array, which is correct at this point.
3. Create the two Vault secrets (§0.1), pointing `ingest_api_origin` at the
   project from step 2. Ingest starts on the next five-minute tick; confirm
   with `cron.job_run_details` and `net._http_response`.
4. **Wait for the new store to fill.** The cron discovers publishers from the
   relay and backfills 50 repos a tick, so roughly 635 ÷ 50 ≈ an hour of
   five-minute ticks before coverage is complete. Watch
   `select count(*) from events` rather than guessing. Nothing is cut over
   while this runs: the web app is still serving the old database.
5. Set the web project's `API_BASE_URL` (and `VITE_API_BASE_URL` if separate
   origins) and add the rewrites. A web deploy is needed either way:
   `VITE_*` is inlined at build time.
6. Deploy the release branch to the web project. Check a feed page, an event
   page, a sign-in, a save, that an event card's **artist images load** — those
   come through `/api/v2/media/*`, which only the rewrite serves now — and that
   `/api/calendar.ics?did=…` still answers for an existing subscriber URL.
7. Rolling back is the reverse of 5 — the previous web deployment carries its
   own backend copy only if it predates VEN-1116, so after that the rollback
   is to the API project's previous deployment, not the web one's. The
   schedule is not part of either rollback: it lives in the database and keeps
   calling whatever `ingest_api_origin` names.

### The two crons contend during step 4

The web project keeps its cron until the frontend cutover removes it, so from
step 3 until step 6 two schedules run: that one, and the new pg_cron job. (The
cutover deleting it from `vercel.json` is not enough on its own either — the
deployment serving production carries whatever `vercel.json` shipped with it,
so the overlap ends when step 6 replaces that deployment.) They take
the same redis ingest lease, the one key `environmentKey` does not scope,
because it guards writes to Postgres and environments sharing a redis may
share a database. They no longer do, so the lease stops being a safety net and
becomes a coin toss: whichever caller wins the tick ingests, and the other
returns having done nothing. Each store then fills at about half rate, which
doubles step 4 and halves production's ingest while it runs.

Three ways out, and nothing in the code needs to change for any of them:

- **Pause the web project's cron** in its Vercel settings for the hour. Step 6
  removes it for good, since the deployment it belongs to is replaced. The API
  gets every tick, step 4 takes the hour it should, and production's feed goes
  an hour without new events — it loses nothing it already has.
- **Do nothing** and accept ~2 hours. Correct, just slow, and production ingest
  is halved meanwhile.
- Give this project its own `REDIS_URL` for the window. Fastest, but then
  switch it back to production's redis before step 6 — sessions live there, and
  cutting over on a different redis signs every viewer out.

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
