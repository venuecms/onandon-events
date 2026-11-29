-- The ingest schedule: pg_cron calls the API's own /api/cron/replay every
-- five minutes. It belongs beside the schema because the thing being
-- scheduled is a write to this database, and a schedule checked in here is
-- reviewed in the diff and applied by the same `supabase db push`.
--
-- Both extensions exist only on a Supabase project, so the block that needs
-- them is guarded: every store suite applies this directory to a PGlite that
-- has neither, and a file that failed there would take all of them down.

create schema if not exists ops;

-- Not in `public`, which Supabase serves over PostgREST: there the replay
-- would be a five-minute backend request any holder of the anon key could
-- start. The two values it needs are environment, not schema, so they come
-- from Vault at call time rather than being baked in here — `ingest_api_origin`
-- is the API's own origin with no trailing slash, `ingest_cron_secret` the
-- CRON_SECRET that deployment runs with.
create or replace function ops.trigger_ingest_replay()
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  api_origin text;
  cron_secret text;
begin
  select decrypted_secret into api_origin
  from vault.decrypted_secrets
  where name = 'ingest_api_origin';

  select decrypted_secret into cron_secret
  from vault.decrypted_secrets
  where name = 'ingest_cron_secret';

  -- Failing the job is the point: pg_net answers asynchronously, so a request
  -- that 401s or goes nowhere is recorded in net._http_response and nowhere
  -- else, while a raise here is what cron.job_run_details shows.
  if coalesce(api_origin, '') = '' then
    raise exception 'vault secret ingest_api_origin is unset: the replay has no host to call';
  end if;
  if coalesce(cron_secret, '') = '' then
    raise exception 'vault secret ingest_cron_secret is unset: the replay would answer 401';
  end if;

  return net.http_get(
    -- rtrim because the origin is a hand-typed Vault secret and one trailing
    -- slash makes the path `//api/cron/replay`: a redirect pg_net does not
    -- follow, reported asynchronously, so the cron run still says succeeded
    -- and the ingest stops with nothing anywhere saying so.
    url => rtrim(api_origin, '/') || '/api/cron/replay',
    headers => jsonb_build_object('authorization', 'Bearer ' || cron_secret),
    -- The route's own budget (REPLAY_MAX_DURATION_SECONDS, in
    -- apps/api/src/deploy/vercel/build.ts). Shorter and pg_net drops a replay
    -- that is still draining the firehose.
    timeout_milliseconds => 300000
  );
end
$$;

revoke all on function ops.trigger_ingest_replay() from public;

do $$
begin
  if (
    select count(*) from pg_available_extensions
    where name in ('pg_cron', 'pg_net')
  ) < 2 then
    raise notice 'pg_cron and pg_net are not both available: the ingest replay is not scheduled';
    return;
  end if;

  create extension if not exists pg_cron;
  create extension if not exists pg_net;

  -- Named, so re-applying this file reschedules the one job instead of adding
  -- a second schedule beside it.
  perform cron.schedule(
    'ingest-replay',
    '*/5 * * * *',
    'select ops.trigger_ingest_replay()'
  );
end
$$;
