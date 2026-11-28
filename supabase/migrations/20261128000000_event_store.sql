-- The event store, as the seven hand-rolled migrations this replaces left it.
-- Squashed because the database they ran against is not the one this project
-- points at: the store holds nothing user-owned (saves and RSVPs live in the
-- viewer's repo, activity and sessions in Redis), so it rebuilds itself from
-- the network and starts empty. Their history is in git.
--
-- No `if not exists` anywhere below, deliberately: there is no in-place
-- upgrade from those seven migrations to this baseline, so a push aimed at
-- the database they built must fail on the first `create table` rather than
-- report success having only enabled RLS on five tables it did not create.
-- packages/core/src/db/schema.test.ts asserts the refusal.
--
-- Append-only from here: a shipped file is never edited, and the schema
-- packages/core/src/db/ reads is whatever this directory applies — the store
-- suites run the files themselves, so the two cannot drift.

-- Keyed the way the network keys records — (did, collection, rkey) — with every
-- column the read paths filter or order on extracted from the payload at write
-- time. `search_text` is computed by the write path rather than in SQL, since
-- `simple` does not fold accents and `unaccent()` is not IMMUTABLE; it has to
-- be the *joined* haystack, because the query ANDs its tokens over the merged
-- event. `record_text` stores the record's half of that join, so an extras
-- write recomputes it in one UPDATE instead of round-tripping the payload to
-- re-tokenize it, which would race a concurrent event upsert.
-- `locations_text` is one array entry per field, so a substring match cannot
-- straddle a field boundary; folded in JS, not SQL lower(), which folds only
-- ASCII under the C-style locales a managed Postgres defaults to.
create table events (
  did text not null,
  collection text not null,
  rkey text not null,
  uri text not null,
  cid text,
  payload jsonb not null,
  name text not null default '',
  starts_at timestamptz,
  ends_at timestamptz,
  created_at timestamptz,
  mode text,
  status text,
  tags text[] not null default '{}',
  locations jsonb not null default '[]'::jsonb,
  locations_text text[] not null default '{}',
  artist_names text[] not null default '{}',
  geo_cells text[] not null default '{}',
  source text not null default 'atproto',
  search_text text not null default '',
  record_text text not null default '',
  search tsvector generated always as (
    to_tsvector('simple', search_text)
  ) stored,
  ingested_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (did, collection, rkey)
);

-- Derivable from the key triple, but it is what most read paths hold.
create unique index events_uri_key on events (uri);

-- Undated events sort after every dated one (SORT_TS coalesces NULL to
-- 'infinity'): a raw (starts_at, uri) index would strand NULL rows, since a
-- row-comparison cursor predicate never matches NULL.
create index events_feed_idx
  on events ((coalesce(starts_at, 'infinity'::timestamptz)), uri);

-- The For You reads are per-repo or per-scope slices in feed order, which
-- events_feed_idx cannot serve (did isn't its leading column). The coalesce
-- must match SORT_TS exactly, and the column carries the uri tiebreak's
-- collation.
create index events_did_feed_idx
  on events (did, (coalesce(starts_at, 'infinity'::timestamptz)), uri collate "C");

-- The mode filter compares lower(e.mode), and nothing else reads mode by
-- value, so a plain index on the column would never be picked.
create index events_mode_lower_idx on events (lower(mode));

create index events_tags_idx on events using gin (tags);
create index events_search_idx on events using gin (search);
create index events_artists_idx on events using gin (artist_names);
create index events_geo_idx on events using gin (geo_cells);

-- Keyed by (did, rkey): a sidecar cannot know which event collection its
-- target lives in, and the pair is unique per repo across collections. Kept
-- out of `events` because the two records land in either order and
-- independently. `venue_name` is nullable with no default — a sidecar from a
-- publisher that emits no `venue` must read the same as one written before the
-- column existed — and unindexed, since search reaches it through search_text.
create table event_extras (
  did text not null,
  rkey text not null,
  artists jsonb not null default '[]'::jsonb,
  artist_names text[] not null default '{}',
  venue_name text,
  search_text text not null default '',
  search tsvector generated always as (
    to_tsvector('simple', search_text)
  ) stored,
  updated_at timestamptz not null default now(),
  primary key (did, rkey)
);

create index event_extras_search_idx
  on event_extras using gin (search);
create index event_extras_artists_idx
  on event_extras using gin (artist_names);

-- One row per known repo — row existence is the membership. Times are epoch
-- milliseconds, matching RepoState verbatim, so the port is a column mapping.
-- `gen` is the STORE_GENERATION whose walk last stamped the row: a rev-skip is
-- only sound when the walk that stamped the rev wrote into the store now
-- serving reads.
create table repo_state (
  did text primary key,
  pds text,
  pds_at_ms bigint,
  rev text,
  gen integer,
  presence_failed boolean not null default false,
  synced_at_ms bigint
);

-- Losing it would silently un-claim every venue page.
create table venue_presence (
  did text primary key,
  record text not null,
  updated_at timestamptz not null default now()
);

-- Operational metadata (cursor stamps, discovery cadence).
create table meta (
  field text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

-- Supabase exposes `public` through PostgREST, so without this the project's
-- anon key can read *and write* every table above. No policies by design:
-- nothing is meant to reach these tables but apps/api, which connects as their
-- owner and so is not subject to RLS at all.
alter table events enable row level security;
alter table event_extras enable row level security;
alter table repo_state enable row level security;
alter table venue_presence enable row level security;
alter table meta enable row level security;
