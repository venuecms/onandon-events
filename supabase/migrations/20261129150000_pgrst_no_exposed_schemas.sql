-- Disabling a project's Data API does not stop the PostgREST beside it: it
-- points it at `pg_pgrst_no_exposed_schemas`, a sentinel for "no schemas
-- exposed" that Supabase never creates — and that the reserved `pg_` prefix
-- stops us creating in its place. So every schema-cache reload introspects a schema
-- that does not exist, logs 3F000, and comes back — thousands of ERROR lines a
-- day over a service nothing here uses. Exposing a schema that exists and
-- holds nothing is Supabase's documented fix, and reaches no further than the
-- broken state does: no object is in it and no grant is made on it, so an anon
-- key still finds nothing.
-- supabase.com/docs/guides/troubleshooting/schema-pg_pgrst_no_exposed_schemas-does-not-exist
--
-- `pgrst.db_schemas` on the role outranks the dashboard's exposed-schemas
-- list, so turning the Data API on later takes a migration resetting this —
-- `alter role authenticator reset pgrst.db_schemas` and a notify — and not
-- just the toggle.
do $$
begin
  -- A database without PostgREST's own role has no PostgREST to quiet, which
  -- is every database outside Supabase — including the PGlite each store suite
  -- applies this directory to.
  if not exists (select 1 from pg_roles where rolname = 'authenticator') then
    raise notice 'no authenticator role: no PostgREST to point at an empty schema';
    return;
  end if;

  -- `db push` connects as `postgres`, which can do both of these today but is
  -- neither a superuser nor the role being altered, so the privileges are
  -- Supabase's to withdraw. Log hygiene is not worth failing that push and
  -- every deploy after it; anything but that one class still is. Both
  -- statements sit inside the handler because either can be the one refused.
  begin
    create schema if not exists pgrst_no_exposed_schemas;
    alter role authenticator set pgrst.db_schemas = 'pgrst_no_exposed_schemas';
  exception when insufficient_privilege then
    raise notice 'cannot expose an empty schema to PostgREST: it keeps logging 3F000';
    return;
  end;

  -- Or PostgREST reads the setting whenever Supabase next restarts it. The
  -- empty payload reloads both the config and the schema cache.
  perform pg_notify('pgrst', '');
end
$$;
