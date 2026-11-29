# Deploying @onandon/events-api

**Nothing here has been applied.** No agent touches production; these are the
exact steps and values for scazan to run. Until they are, `apps/api` is built
and tested in CI and deployed nowhere — and since VEN-1116 `apps/web` has no
backend of its own, so **the web app does not work until this project exists**
and `/v1/*` reaches it.

**No Vercel project schedules the ingest any more.** It is a pg_cron job in the
event store's own database (§0.1), which calls this service's
`/api/cron/replay` over HTTP. `apps/web/vercel.json` has no cron, and neither
does this project's.

## 0. The database

This project points at a **new, empty Supabase database**, not the one apps/web
is serving from today. That is what lets the API ship before the front end:
nothing in Postgres is user-owned (saves and RSVPs live in the viewer's repo,
sessions and the activity log in redis), so the new store rebuilds itself from
the network while the current web deployment keeps serving the old one.

Create the project and set `DATABASE_URL` on the Vercel project (§2). That is
all the setup there is: **this service's own production build applies the
schema** (§0.2), so the first deploy pushes it and every later one pushes
whatever has been added. Nothing here is run by hand. To push from a checkout
anyway — a database Vercel does not deploy to, or a first look before there is
a project:

```bash
pnpm supabase db push --remote="postgresql://postgres:<password>@<host>:5432/postgres"
```

`--remote` is not optional: this CLI pushes to the **local** stack by default,
so a bare `db push` on a machine with one applies the schema there and reports
success. The connection string is the whole credential in that mode — there is
no `login`, no `link` and no access token anywhere in this arrangement.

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
select vault.create_secret('https://api.events.onandon.cc', 'ingest_api_origin');
select vault.create_secret('<the same value as this project''s CRON_SECRET>', 'ingest_cron_secret');
```

No trailing slash on the origin, and it must be the API's own host (§1), not
the web app's — the route exists only here. To change either later,
`select vault.update_secret(id, '<new value>')`; do not add a second secret
under the same name, since the function reads by name and would then pick
arbitrarily.

Is it running? Four questions, each with one place that answers it:

```sql
-- 1. Scheduled at all? One row, every five minutes, active.
select jobid, jobname, schedule, command, active from cron.job
  where jobname = 'ingest-replay';

-- 2. Did pg_cron fire it, and did the function get as far as the request?
--    A tick that did reads `succeeded` / `SELECT 1`. A missing secret is the
--    raise, in full, here and nowhere else.
select status, return_message, start_time from cron.job_run_details
  where jobid = (select jobid from cron.job where jobname = 'ingest-replay')
  order by start_time desc limit 10;

-- 3. What the API answered.
select id, status_code, timed_out, error_msg, left(content, 200), created
  from net._http_response order by id desc limit 10;

-- 4. Both secrets present, without printing either.
select name, updated_at from vault.secrets
  where name in ('ingest_api_origin', 'ingest_cron_secret') order by name;
```

Rather than wait out a five-minute tick, run one: `select
ops.trigger_ingest_replay();` returns the pg_net request id, which is the `id`
of this call's row in (3).

No rows from (1) means the push ran somewhere pg_cron was unavailable — the
migration's own guard skipped the schedule and said so as a notice — and
re-applying that one file schedules it. (2) is the only place a missing secret
shows up. (3) is the only place an HTTP failure does: pg_net answers
asynchronously, so a 401 or a timeout leaves the cron run itself reported as
succeeded, with `return_message` still `SELECT 1`. It keeps those rows about
six hours, so an empty (3) under a succeeding (2) is either a request still in
flight or one that has aged out. The request carries the route's own 300s
timeout, which matches `maxDuration`; a replay uses most of it.

An unreachable API is harmless and self-healing — the replay is idempotent and
the next tick picks up where the cursor left off. That is also why pushing this
migration ahead of §1 is safe: with no secrets in Vault the job raises every
five minutes and calls nothing, and with them set but no service deployed the
pg_net request simply fails.

Creating the secrets is the step that starts the two ingests competing for the
redis lease, so it is the one to hold back until the new store is wanted —
step 3 of §4, and the subsection after it for what the contention costs and
the three ways around it.

### 0.2 The push on deploy

**The schema is applied by this project's own production build.** The build
command is `node src/deploy/vercel/entry.build.ts` (`apps/api/vercel.json`),
which runs `supabase db push` against `DATABASE_URL` and then writes the
deployment. Nothing else needs setting up: the variable the service needs
anyway is the variable the push uses, and there is no Supabase account token,
project ref or separate database password in this at all — `--remote=<url>`
takes a connection string as its target and the CLI documents `--password` as
unused in that mode.

Four things follow from it being the build, and they are the reason it is:

- **A production build only.** The gate is `DEPLOY_ENV`, falling back to
  whatever the host sets itself (`VERCEL_ENV` here), so a preview build pushes
  nothing. There is one Supabase project behind every environment, and a
  preview that migrated would apply an unreviewed branch's schema to the live
  store the moment someone opened a PR.
- **Before the deployment it belongs to.** The push finishes before the new
  functions serve a request, and the old ones are still serving while it runs.
  That is the safe order for an additive migration, and it is the one thing a
  merge-triggered push could not promise — it raced the build.
- **A failed push is a failed build**, so nothing is promoted to a database
  that refused it. A production build with no `DATABASE_URL` fails too, by
  name: deploying a service with no database is not a smaller failure than not
  deploying.
- **Already applied is a no-op.** Every production deploy runs it, and the
  migration history table is what decides there is nothing to do, so a build
  that changed no SQL costs one connection.
- **This project's build, not the web project's.** Both apps have a
  `DATABASE_URL` under that name and they are two different databases, so the
  one accident worth engineering against is a web build running this push and
  applying the API's schema to the store apps/web serves. Nothing offers it
  the chance: apps/api declares no `build` script, so the root's
  `pnpm -r run build` and the install both run nothing here, and the web build
  is `vite build` over its own directory with no build command in
  `apps/web/vercel.json` — each of those asserted in
  `tests/supabase-deploy.test.ts`. And if one were wired up anyway, the step
  refuses: a deploy builds in the directory it is rooted at, so a production
  build running anywhere but `apps/api` fails instead of pushing. The
  corollary is that this project's **Root Directory** (§1) is load-bearing
  twice over — set to anything else, the build refuses by name rather than
  migrating something.

It pushes and does nothing else — no `db reset`, no `db diff`, no branch
database, and `--skip-vault` so it cannot touch the two secrets in §0.1. It
can drop nothing that a reviewed migration does not drop.

Two things it does **not** do, deliberately. It does not migrate on a rollback
— an instant rollback redeploys a build output rather than rebuilding, and
migrations here are append-only and never reverted, so a rolled-back
deployment runs against the newer schema. And it does not hold a lock: two
production builds at once are two pushes against one database, and the history
table records a version only after that file has succeeded — so each would see
the other's work as pending. Promote one deploy at a time when a migration is
in it.

Where it fails, it says so in the build log of the deployment that failed,
which is also the only place it prints the database it connected to — with the
password replaced. A push whose own error mentions prepared statements is the
pooler problem in §2.

## 1. A second Vercel project

The repo is a pnpm workspace with two deployable apps, and a Vercel project
builds one root directory. apps/web already points at `apps/web`
(VEN-1107), so the API is a second project over the same repo.

- **New Project** → import `venuecms/venue-events`.
- **Root Directory**: `apps/api`. Leave "Include files outside the root
  directory" **on** — the build needs `packages/*` and the lockfile.
- **Framework Preset**: Other.
- **Build Command**: leave the dashboard field **empty** — `vercel.json`
  supplies it, and a value typed here would override that and take the
  migration push with it (§0.2).
- **Install Command**: default (`pnpm install`); the root `packageManager`
  pins pnpm 10.34.3. It has to install the **workspace root's**
  devDependencies, which is where the pinned Supabase CLI the build pushes
  with lives.
- **Node.js Version**: 22.x or later. The build command runs a `.ts` file
  under plain `node`, which strips types from 22.18 on — the same thing
  `pnpm start` relies on. Too old a version fails the build on a syntax
  error, loudly.
- **Production Branch**: `main`, matching apps/web.

`apps/api/vercel.json` then supplies the rest, and it is two keys:

- `buildCommand` — `node src/deploy/vercel/entry.build.ts`: the migration push
  (§0.2), then the deployment itself. The platform compiles nothing of ours.
- `outputDirectory` — `public`, which is checked in and empty. Naming a build
  command means naming one, and the build below writes `.vercel/output`, which
  the platform prefers over it — so this is the belt for the case where that is
  missing: with no output directory a project serves its root, which here is
  `src/`, `package.json` and this file.

Everything that used to be configuration here — which paths are functions,
which gets the long duration, what catches the rest — is written by that build
into `.vercel/output` (the Build Output API), because that is also what makes
this service portable: the artifact is one esbuild bundle of the Hono app, and
the platform receives it as finished work rather than detecting, compiling and
tracing a pnpm workspace it reads wrongly. See §1.1 for running the same app
somewhere else, and `src/deploy/vercel/build.ts` for what the build writes:

- two functions over identical bytes — `api`, and `api/cron/replay` so that
  `maxDuration: 300` applies to the replay alone. It drains the firehose for
  ~55s and then backfills every known repo; nothing else should get that
  budget. No `crons` key anywhere: the schedule is the database's (§0.1), but
  the budget belongs to whoever serves the request.
- routing that tries the deployed functions first and sends everything else to
  `api`, so the Hono app owns paths outside `/api` (`/healthz`, `/oauth/*`).
- a `nodejs<major>.x` runtime taken from the Node the build ran on, which is
  the project's **Node.js Version** setting — so it is chosen in the dashboard
  rather than pinned in the repo where it would drift.

**Unverified**, since this has never been deployed: that the emitted routing
behaves as documented. The build output's shape, both functions' configs and
the bundle answering a request are asserted in
`src/deploy/vercel/build.test.ts`; what no test here can reach is the router
itself. First deploy should check `/healthz` answers, that `/api/cron/replay`
reports a 300s duration in the function log, and that a path outside `/api`
routes at all.

### 1.1 Somewhere that is not Vercel

Nothing in the service knows which platform it is on; `src/deploy/` is the
only thing that does, and `vercel.json` is the only config file. The invariant
is asserted, not asserted-by-prose: `src/deploy/boundary.test.ts` fails if
anything outside that directory names a platform, reaches an adapter, or if a
script a host runs touches one. So moving is three commands:

```sh
pnpm install
pnpm --filter @onandon/events-api exec node src/entry.migrate.ts   # a production deploy only
pnpm --filter @onandon/events-api bundle                            # writes dist/server.mjs
node apps/api/dist/server.mjs                                       # listens on $PORT
```

`dist/server.mjs` is self-contained — no `node_modules` beside it, no build
step on the host — so a container is `FROM node:22-slim`, that file, and the
environment in §2. What changes per platform:

- **`DEPLOY_ENV`** has to be set to `production` on the production deployment.
  On Vercel `VERCEL_ENV` covers it; nowhere else sets anything, and without it
  the migration step skips (safe) and redis keys land in a prefixed namespace
  (not safe — sessions and the activity log would read as empty).
- **`PORT`** is the host's, and the only reason `entry.node.ts` differs from
  the function entry: a platform that runs a process tells it where to listen,
  and a platform that runs a function does not.
- **The replay's duration.** The ingest route runs for minutes. A host that
  caps a request has to be told, which is what `maxDuration` is for here; a
  host that runs a process has no cap and needs nothing.
- **No cron to configure.** The schedule is a pg_cron job in the database
  (§0.1), calling the service over HTTP. It follows `APP_URL`, not the host.

A new platform is a sibling of `src/deploy/vercel/`: an entry that adapts
`createApp()` to whatever the host calls, and a build that packages
`bundleOptions()` the way the host expects. The app, the schema push and the
server are already shared.

## 2. Environment variables

Same values as apps/web unless noted. Set for Production, Preview and
Development.

| Variable                                | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                          | Required. The **new** Supabase database from §0, _not_ the one apps/web is on. The current web deployment keeps its own until the cutover deploy replaces it. Connect as `postgres`: the role is load-bearing, see below. The production build also migrates through it (§0.2).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `MIGRATION_DATABASE_URL`                | Only if `DATABASE_URL` is the **transaction** pooler. The build refuses that one and says so — see below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `REDIS_URL`                             | Same redis. Sessions, the activity log and the ingest lease all live there, so the two apps must share it or a viewer signed in on one is signed out on the other.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `CRON_SECRET`                           | **Check this is set**, and that the `ingest_cron_secret` Vault secret (§0.1) holds the same value — the schedule presents it as a bearer token, and a mismatch 401s every tick. An unset secret leaves the replay route open to any caller, which is a 300s function anyone can start. Same value as apps/web if that project has one.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `SERVICE_TOKEN`                         | **New variable**, and the **same value on both projects** (§2a). It identifies the web app's server renders so the rate limiter counts them against the viewer they answer rather than against the front end's egress address. It authorizes nothing — see §2a — so a mismatch is not a lockout, just a coarser limiter. Generate one with the command in §2a.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `RATE_LIMIT_*_PER_MINUTE`               | Optional. The three request budgets, defaults 600/120/600 — see §2a for the table and what each covers. Plain knobs, so retuning them is an env change and a redeploy of the env, not a build.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `APP_URL`                               | **New value**: this service's own origin, `https://api.events.onandon.cc`. Not the web app's.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `OAUTH_CLIENT_ORIGIN`                   | **New variable**: the origin serving `/oauth/*`, which _is_ the OAuth client a PDS has on file. Set it to the **web app's** origin in the proxied arrangement — see §3. Unset it follows `APP_URL`, which moves the identity here and signs every viewer out.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `WEB_ORIGINS`                           | **New variable**: comma-separated origins the browser calls the API from — the web app's production domain first, then any preview domain. CORS and CSRF read it, and so does the front-end origin the ics/RSS links point at, so **the first entry must be the canonical web app**. Unset falls back to `APP_URL`, which would reject the web app and put API links in every subscriber's feed.                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `VITE_POSTHOG_KEY`, `VITE_POSTHOG_HOST` | Same project as apps/web, so server captures land in one place.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `DEPLOY_ENV`                            | Which deployment this is, and the only platform-neutral way to say it: it decides the redis key namespace and whether the build migrates (§0.2). On Vercel it may be left unset — `VERCEL_ENV` is the fallback — and set only if previews should not share production's keys beyond what that already gives. Off Vercel, production **must** have `DEPLOY_ENV=production` (§1.1) or sessions and the activity log move to a prefixed namespace and look empty. **Whatever it resolves to has to match apps/web's**: the sign-in is split across the two deployments — this service writes the OAuth state, the web app's `/oauth/callback` writes the session — and both go through `environmentKey()`, so two namespaces mean a completed sign-in that reads as signed out. A preview of the web app against the production API cannot work for that reason. |

Everything else (`PG_*`, `BACKFILL_*`, `JETSTREAM_*`, …) has a default in
`packages/core/src/config.ts` and only needs setting to change it.

**None of the keys on Supabase's API settings page are used here.**
`SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` and `SUPABASE_JWKS_URL` are
for PostgREST and `supabase-js`; this service connects to Postgres directly
over `pg`, and §0's baseline enables RLS with no policies precisely so those
keys reach nothing. Leave all three unset. The only Supabase value this
project needs is the connection string.

**Which of the three connection strings.** Supabase's Connect dialog offers a
direct connection and two pooled ones, and only the transaction pooler is
unfit for migrations: pgbouncer's transaction mode hands each statement
whatever connection is free, so a migration's session state and its advisory
lock do not survive it. The build refuses that string by its port (6543, or
`pgbouncer=true`) rather than letting the CLI fail with a Postgres error about
prepared statements. If the runtime wants the transaction pooler, keep it in
`DATABASE_URL` and put the **session pooler** — the `pooler.supabase.com` host
on port 5432 — in `MIGRATION_DATABASE_URL`, which the build prefers and takes
as given.

The session pooler rather than the direct connection, and this is worth
checking before the first deploy: Supabase's direct host
(`db.<ref>.supabase.co`) resolves to IPv6 only unless the project has the IPv4
add-on, and Vercel's build and function networking is IPv4. The failure is the
CLI's own connection error, naming the host, in the build log — so if that is
what the first production build says, the two pooler strings from the same
Connect dialog are the fix rather than anything in this repo.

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

| Variable            | Notes                                                                                                                                                                                                                                                                             |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `API_BASE_URL`      | **Required.** Where an SSR render reaches the API, direct — not back through this app's own hostname. Unset, every render throws naming the variable. Runtime, so no rebuild.                                                                                                     |
| `VITE_API_BASE_URL` | Leave **unset** for the proxied arrangement (§3). Build-time, so setting or clearing it needs a redeploy, not just a redeploy of the env.                                                                                                                                         |
| `SERVICE_TOKEN`     | **New variable**, the **same value as the API project's** (§2a). Runtime, so no rebuild. Deliberately not a `VITE_` name: anything inlined into the browser bundle is public. Unset on both is a working deployment with a coarser limiter, so it is safe to add before or after. |

A preview deployment needs `API_BASE_URL` too, or previews render nothing.

The web project's `DATABASE_URL` is read by nothing in this branch — the app
holds no store — but **leave it set and pointing where it points**: a rollback
to a deployment predating VEN-1116 restores a backend copy that needs it, and
restoring a deployment does not restore the environment it was built against
(step 7). Leave the **Build Command empty** as well: the framework preset
builds the app, and a command typed there is the only place a push could be
spelled out by hand against the wrong database.

## 2a. The service token and the request budgets

**The token is not an access gate, and must not be set up as one.** In the
proxied arrangement (§3) the browser calls `/v1` on the web origin and a
rewrite carries it here. A rewrite forwards the browser's own headers and
cannot add one, so a secret the web app's server holds never travels on
browser traffic; putting it in the client bundle would publish it and add a
rotation cliff for nothing. Authorization stays exactly what it already is —
the cookie session, each route's `security`, the CSRF origin check, CORS.

What `SERVICE_TOKEN` buys is **attribution**. Every server render of the web
app leaves from the same few Vercel egress addresses, so by address alone the
API cannot tell one viewer's renders from another's. A request presenting the
token is the only one whose forwarded client address (`X-Client-Address`) is
believed, which is what lets a render be counted against the viewer it is
answering. Set it to the same value on both projects:

```bash
openssl rand -hex 32
```

**Set it, and do not leave it unset.** A mismatch refuses nobody directly — the
API just stops believing the forwarded address — but what it falls back to is
the address the render left from, and every server render of the web app leaves
from the same handful of Vercel egress addresses. All anonymous server-rendered
traffic then shares **one** 600-reads-a-minute bucket, which is the whole site
behind one caller's budget: a crawler walking distinct URLs can spend it and
429 real visitors. The service logs `SERVICE_TOKEN is unset: the front end's
renders are rate-limited as one caller` once per process, which is the only
outward sign. Signed-in traffic is unaffected either way, since that is keyed
on the session.

Rotating it is therefore: set the new value on **both** projects, then redeploy
the env on both. Requests are never refused for the mismatch itself, so the
order does not matter and there is no coordinated window — the cost of the gap
is the coarser bucket above, for its duration.

**The budgets.** Per-minute ceilings per caller, counted **per client address**
— or per session for a caller no proxy reports an address for. The cookie is
not the primary key on purpose: it is a value the caller chooses and nothing
here validates it, so keying on it first would sell a fresh budget for the
price of a random `atoll_sid`.

| Knob                          | Default | Covers                                             |
| ----------------------------- | ------- | -------------------------------------------------- |
| `RATE_LIMIT_READ_PER_MINUTE`  | 600     | `GET`/`HEAD` on the API, and `/healthz` separately |
| `RATE_LIMIT_WRITE_PER_MINUTE` | 120     | every method that writes                           |
| `RATE_LIMIT_MEDIA_PER_MINUTE` | 600     | `/api/v2/media/*`, the proxied image bytes         |

Four buckets, not three: media is counted apart from the reads because one
feed page is a handful of API calls but a cache miss per card, and `/healthz`
is counted apart from both so a load balancer's steady poll can never be
refused for traffic elsewhere. Over a budget the answer is a 429 problem
document carrying `Retry-After` and the `RateLimit-*` triple. `0` turns a
ceiling off. All are knobs, so retuning is an env change and a redeploy of the
env, with no build.

`/api/cron/replay` is exempt **only for a caller presenting `CRON_SECRET`** —
the scheduler, and nobody else. A 429 there would skip an ingest tick, but
exempting the path would have left the one route that runs for 300 seconds
uncapped for everybody who fails its bearer check.

**Viewers behind one address share one budget.** A conference wifi, an office
NAT or a carrier-grade NAT presents a single address for everybody on it, so
they spend the same 600 reads a minute between them — roughly a hundred page
loads — and past that real visitors get 429s. This is inherent to counting by
address, and refining the key with the session cookie does not fix it: the
cookie is unvalidated, so a key combining the two would hand anyone a fresh
budget per request and the address ceiling would stop applying at all. The
lever is the knob: raise `RATE_LIMIT_READ_PER_MINUTE`, or set it to `0`, if a
real population turns out to sit behind one address. The refusal log names the
bucket and whether the subject was an address, which is how this is told apart
from one caller looping.

**With redis down, or absent, the limiter counts nothing and lets everything
through.** That is deliberate and it is the direction to fail in: the ceiling
is a guard against abuse, not a correctness property, and refusing every
caller because our own cache cannot answer would turn a cache outage into a
service outage. The same applies to a redis that is merely slow — a counter
that has not answered in 250ms is treated as no answer, so the limiter adds no
measurable latency to a request. Requests that pass uncounted carry no
`RateLimit-*` headers at all, which is how to tell "inside its budget" from
"not measured" when reading a response. A deployment with no `REDIS_URL`
therefore has no rate limiting, which is also what a dev box is.

One caller the limiter deliberately skips: a request that nothing identifies —
no session cookie and no address reported by any proxy. Counting those
together would put every anonymous render behind one bucket and throttle the
whole site the moment a header stopped being forwarded. A token-bearing render
that forwards no address is in exactly that case and is skipped rather than
charged to the front end's egress address.

**The address is only as trustworthy as the edge in front.** It is read from
`X-Forwarded-For`'s first entry, falling back to `X-Real-IP`, and that
precedence is what makes per-viewer counting possible behind the rewrite — but
it also means that if the edge _appends_ to a client-supplied header rather
than replacing it, a caller picks its own identity: rotating junk gets an
unlimited budget, and sending somebody else's address spends theirs. Which of
those two the edge does is the same unknown as the one below, with the same
probe. The limiter is written as a ceiling against loops, hot pages and
scrapers, and is documented as such in `packages/core/src/http/rate-limit.ts`;
nothing in it is an authorization check, and no route reads it as one. If the
probe shows the header is caller-controlled, the fix is to count trailing
entries from the right by a configured number of trusted hops — deliberately
not guessed here, since a wrong default silently either forges or collapses.

The same rotation is also a **memory** amplifier, and that part is worth
knowing because of where the keys live: each distinct address mints its own
`ratelimit:…` key for two minutes, in the redis that also holds the OAuth
sessions, the app sessions and the ingest lease. A flood of distinct values is
one key per request, so on a small instance with an `allkeys-*` eviction
policy the thing evicted is somebody's session. Two cheap guards if that is a
concern: an eviction policy of `volatile-ttl` (the rate keys are the only ones
with a short TTL, so they go first), or a separate `REDIS_URL` for this
service — and `RATE_LIMIT_READ_PER_MINUTE=0` stops the keys being written at
all.

**Unverified, and the one thing to check on the first deploy.** Browser traffic
reaches this service through the web project's rewrite, so there are two edges
in front of it, and which address the second one reports — the browser's, or
the first edge's — decides whether anonymous browser calls are counted per
visitor or all together. `SERVICE_TOKEN` does not help here: a rewrite forwards
the browser's own headers and cannot add one, so this half cannot be made
token-bearing at all. Nothing in a test can reach it.

`RateLimit-Remaining` is **not** the way to check: it is deliberately withheld
from anything a shared cache may hold, which is every public read. Ask redis
instead — the keys name their subject, so one bucket for the whole world looks
like one `a:` key with a large count where there should be many:

```
SCAN 0 MATCH 'ratelimit:read:a:*' COUNT 1000
```

(Prefixed with the environment on anything but production.) A handful of keys
while real traffic is arriving is the collapse; hundreds is the healthy shape.
`RATE_LIMIT_READ_PER_MINUTE=0` turns the read ceiling off immediately, with no
deploy, if it is wrong — and the service logs a line per refusal
(`rate limited GET /v1/events …`), which is the other place this shows up.

## 2b. Domains

**Already done:** the API project answers on `api.events.onandon.cc`, which is
the host every value below names. Under the proxied arrangement nothing
publishes it — only the web project's rewrite and `API_BASE_URL` reach it, and
`movedToApi` deliberately prefers the browser's base over it so a 308 never
hands it to a calendar client — so it stays renameable, at the cost of a commit
to `apps/web/vercel.json` (§3) when it changes.

A `*.vercel.app` URL would have done just as well for the same reason. What
would make the name permanent is the separate-origin arrangement at the end of
§3, where the browser is told it.

## 3. Which origin the browser talks to — proxied

Settled: **proxied**, the arrangement below, which signs nobody out. The
alternative is at the end of this section as the thing not taken, because
moving to it later costs the same sign-out it would have cost here.

**Proxied.** The browser only ever reaches the web origin; rewrites in front of
the web project send the API its traffic. Nothing about the session changes:
`atoll_sid` is written by the web origin's own `/oauth/callback` and sent on
every `/v1` call because those calls are same-origin. The atproto client
identity stays exactly where it is.

- web project: leave `VITE_API_BASE_URL` unset, set `API_BASE_URL` to the API's
  direct origin. The rewrites are already in `apps/web/vercel.json`, checked in
  against `api.events.onandon.cc` and asserted by `tests/workspace.test.ts`,
  because a deployment carrying the SSR half without them is a half-broken one
  (§4). They read:

  ```json
  {
    "rewrites": [
      {
        "source": "/v1/:path*",
        "destination": "https://api.events.onandon.cc/v1/:path*"
      },
      {
        "source": "/api/calendar.ics",
        "destination": "https://api.events.onandon.cc/api/calendar.ics"
      },
      {
        "source": "/api/feed.xml",
        "destination": "https://api.events.onandon.cc/api/feed.xml"
      },
      {
        "source": "/api/v2/media/:path*",
        "destination": "https://api.events.onandon.cc/api/v2/media/:path*"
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

**Separate origin — not taken.** The browser calls the API directly:
`VITE_API_BASE_URL=https://<api-host>` on the web project, the web origin in
`WEB_ORIGINS`, and `OAUTH_CLIENT_ORIGIN` left unset so the identity follows
`APP_URL` here. Then `/oauth/callback` is this service's, the cookie is written
on this origin, and **every grant viewers gave the old client stops applying**:
they are signed out and re-consent on their PDS. A `client_id` is not
transferable, so there is no migration — take it once, deliberately, at a time
it can be announced. A subdomain (`api.events.onandon.cc`, under
`events.onandon.cc`) keeps the cookie same-site, so `SameSite=Lax` stays a real
backstop under the CSRF check;
a different registrable domain needs `SameSite=None; Secure` and a `Domain`
attribute in `@onandon/events-core/auth/cookie` first, after which the origin allowlist
is the only CSRF layer left.

## 4. Rollout order

**Nothing here is switched by an environment variable.** `API_BASE_URL` is read
only by code this branch introduces, so setting it on the web project ahead of
time changes nothing the current deployment serves — it is inert until a
deployment built from this branch runs, which makes it safe to set early and
one less thing to do at the moment of the cutover. What actually moves the app
onto the API is a **deploy**, and the two halves of it move separately:

- **SSR** reads `API_BASE_URL` at runtime, from the environment.
- **The browser** calls `/v1` on the web origin, same-origin, because
  `VITE_API_BASE_URL` is unset — and this app serves no `/v1`. Only the
  **rewrite** in `apps/web/vercel.json` (§3) carries those calls to the API,
  and that file is code: it ships in the deployment, not in the dashboard.

The env var without the rewrite would be the one state to avoid — a first paint
that renders followed by a 404 on every navigation, filter and save — so the
rewrite is **checked in** on this branch rather than left as a step to
remember, naming `api.events.onandon.cc`. `tests/workspace.test.ts` holds it
there: the two paths with no fallback, one origin, and each path rewritten to
itself. Renaming the API host is therefore a commit, which is the trade for
the two halves never being able to ship apart.

**The steps below are deploys of two projects, and one merge triggers both.**
Both Vercel projects build this repo from `main`, so merging the release PR
deploys the API's fix _and_ the web app's cutover at the same moment — which
would cut over onto a store that is still empty, because the API cannot ingest
until that same merge lands. Step 4 is a window between two deploys of
different projects, and getting it needs the web project's build held back for
the length of it. §4a is how.

1. Create the Supabase project (§0) and keep its connection string. Merging
   the migrations PR applies nothing by itself — the schema arrives with step
   2 — which is also why that PR stands alone: it changes nothing the current
   web deployment serves.
2. Create this Vercel project (§1) with its environment (§2), including
   `OAUTH_CLIENT_ORIGIN` set to the **web** origin (§3). **The first
   production deploy pushes the schema** (§0.2), so read its build log for
   `supabase/migrations/ applied to …` before anything else; a preview deploy
   pushes nothing, and `/healthz` on one before this point correctly reports
   the schema missing. That push also schedules the cron, which raises on
   every tick until step 3 gives it its secrets — harmless, and it means
   nothing calls a service that is not up. Then check `/healthz`, that
   `/api/cron/replay` reports a 300s budget, and that `/v1/events` answers —
   with an empty `events` array, which is correct at this point.

   If the project was already created from a commit that predates this branch,
   this step is done apart from the serving: that build pushed the schema, so
   the tables are there and empty, while the functions cannot load at all —
   every path 404s and `/api/cron/replay` 500s. The two halves came from
   different parts of the build, which is why one worked. The fix is this
   branch's `src/deploy/` build, so re-check `/healthz` after the merge that
   carries it rather than before, and read §4a first — with the project
   already up, that merge is what starts step 4, and it is also the one that
   would cut the web app over.

3. Create the two Vault secrets (§0.1), pointing `ingest_api_origin` at the
   project from step 2. Ingest starts on the next five-minute tick; confirm
   with `cron.job_run_details` and `net._http_response`.
4. **Wait for the new store to fill.** The cron discovers publishers from the
   relay and backfills 50 repos a tick, so roughly 635 ÷ 50 ≈ an hour of
   five-minute ticks before coverage is complete. Watch
   `select count(*) from events` rather than guessing. Nothing is cut over
   while this runs: the web app is still serving the old database.
5. Set the web project's `API_BASE_URL` — on **Preview** as well as
   Production, or this branch's previews render nothing — and leave
   `VITE_API_BASE_URL` unset. Safe at any earlier point too (see above);
   on its own it changes nothing. Set `SERVICE_TOKEN` to the same value on
   **both** projects here as well (§2a): it is read at runtime, needs no
   build, and with it unset the deployment works with a coarser rate limiter —
   so it is one more value to paste now rather than a second rollout later.
6. **Deploy the release branch to the web project.** This is the cutover, and
   it is the whole of it: the §3 rewrites are already in
   `apps/web/vercel.json`, so nothing is typed anywhere at this point.
   Check a feed page, an event
   page, a sign-in, a save, that an event card's **artist images load** — those
   come through `/api/v2/media/*`, which only the rewrite serves now — and that
   `/api/calendar.ics?did=…` still answers for an existing subscriber URL.
7. Rolling back is a **Vercel rollback of step 6's deployment**, not an
   environment edit: unsetting `API_BASE_URL` on a deployment built from this
   branch does not restore the old backend, it makes every render throw. The
   previous web deployment carries its
   own backend copy only if it predates VEN-1116, so after that the rollback
   is to the API project's previous deployment, not the web one's. The
   schedule is not part of either rollback: it lives in the database and keeps
   calling whatever `ingest_api_origin` names.

### 4a. Holding the web build so step 4 has a window

The API project's boot fix and the web app's cutover are in the same branch, so
one merge to `main` is both deploys. Three ways to separate them; the first is
the one to use.

**Hold the web project's build.** Before merging, set the **web** project's
_Ignored Build Step_ (Settings → Git) to:

```sh
exit 0
```

Exit 0 means _skip_, so every push to `main` records a skipped deployment and
the production alias does not move: the web app keeps serving the deployment
that is live now, with its own backend, its own `DATABASE_URL` and its own
cron. The API project has its own setting and is untouched, so it builds, boots
and ingests. Then step 4 runs for as long as it takes, step 5's env var is set
whenever, and the cutover is: clear the field, **Redeploy** the latest `main`
deployment with the build cache off (or push an empty commit to `main` — a
skipped deployment is not always offered a redeploy). Nothing about the merge
is re-done.

So the merge is not step 6, it sits between steps 3 and 4: hold the build,
merge, watch the store fill, then release the hold. Step 6 is the redeploy.

Two properties worth knowing: the hold applies to _every_ push to `main`, which
is the point but also means an unrelated hotfix will not ship while it is on;
and the web cron is still running the whole time, from the live deployment, so
pause it as well for the reason below.

**Or split the merge.** Land an apps/api-only PR first, then the rest. Faithful
to git rather than to a dashboard, but the API's half of this branch does not
stand alone: it needs the `packages/core` config and onboarding changes, which
the web app also builds against, so the "inert" half is not inert. It costs a
rebase of the cutover branch onto it, and the review of a split neither half
was written as.

**Or merge and roll the web back.** No preparation at all: merge, then use the
web project's instant rollback to the pre-cutover deployment, and promote the
cutover one when the store is full. The cost is a real window — the build's
duration plus however long until someone clicks — during which production
serves the empty store, and a cutover that is now waiting on a human to
remember to promote. Check the Crons tab after rolling back: the schedule
belongs to whichever deployment is production.

### The two crons contend during step 4

The web project's cron is gone from this branch, but **the deployment serving
production still has it** — its `vercel.json` is whatever shipped with it — so
until step 6 two schedules run: that one, and the new pg_cron job. They take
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
