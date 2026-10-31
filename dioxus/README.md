# venue-events-dioxus

Rust rebuild of atoll.events on [Dioxus](https://dioxuslabs.com) fullstack
(VEN-964, phase 1). UI components come from the official shadcn-style
[dioxus-components](https://github.com/DioxusLabs/components) registry
(`dx components add …`), built on `dioxus-primitives`.

It uses the same key _shapes_ as the TS app's redis store but an isolated
default keyspace (`venue:rs1`). Do not point it at the TS app's `venue:v1`
prefix yet: the TS store additionally maintains feed/text/facet indexes, a
cross-instance ingest lease, and a multi-collection replay cursor that this
port does not write. Shared-keyspace cutover is a tracked child issue.

## What's ported (phase 1)

- Event domain: types, as-you-type text matching, filters (mode, tag,
  location, artist, geo radius, free text) — `src/types.rs`, `src/text.rs`,
  `src/filter.rs`
- Redis store (auto-reconnecting) with in-memory fallback, age + capacity
  trim — `src/store.rs`
- Jetstream replay ingestion: clamped cursor, ingest horizon, cover-image
  parsing, bounded cold-start wait — `src/jetstream.rs`
- Listings page with URL-synced filters, submit form, about page
- `GET /api/cron/replay` (Bearer `CRON_SECRET`), same contract as the TS route

Not yet ported (tracked as VEN-964 child issues): OAuth sign-in, RSVPs,
curation/For You feed, venue pages, map view, starter packs, posts/activity,
extras sidecar (artists) + listRecords backfill ingestion, typeahead facet
pickers, shared-keyspace write parity, deployment.

## Develop

```sh
dx serve            # fullstack dev server (installs: curl -sSL https://dioxuslabs.com/install.sh | bash)
cargo test --features server
cargo clippy --features server
cargo check --features web --target wasm32-unknown-unknown
```

Env: `REDIS_URL`, `VENUE_RS_KEY_PREFIX` (default `venue:rs1`; deliberately
not the TS app's `REDIS_KEY_PREFIX`, so a shared env file can't collapse the
two keyspaces), `VENUE_RS_MAX_INDEXED` (default 5000; separate from the TS
app's `REDIS_MAX_INDEXED` for the same reason), `EVENT_MAX_AGE_DAYS`,
`JETSTREAM_COLLECTIONS`, `JETSTREAM_HOST`, `JETSTREAM_HISTORY_DAYS`,
`JETSTREAM_MAX_LOOKBACK_DAYS`, `JETSTREAM_REPLAY_MS`, `JETSTREAM_IDLE_MS`,
`JETSTREAM_REFRESH_MS`, `JETSTREAM_COLD_WAIT_MS`, `CRON_SECRET`.
