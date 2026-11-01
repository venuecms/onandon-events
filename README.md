# atoll.events

Event discovery across the open social web. Aggregates calendar events published on the AT Protocol (`community.lexicon.calendar.event`, Smoke Signal events, and the `com.venuecms.event.extras` sidecar) into a Postgres-backed store with search, tag, artist, and location filtering.

## Stack

- [TanStack Start](https://tanstack.com/start) (React, SSR, server functions) on Vercel
- shadcn/ui + Tailwind CSS v4
- Postgres (`DATABASE_URL`) for the event store — required; there is no
  fallback, and a process without it throws on the first store read
- Redis (`REDIS_URL`) for the activity log, OAuth sessions, and the ingest
  lease — optional in local dev, where an in-process twin stands in

## Development

```bash
pnpm install
export DATABASE_URL=postgres://…   # required; migrations run on first use
pnpm dev        # http://localhost:3000
pnpm test       # vitest (PGlite in-process, no DATABASE_URL needed)
pnpm typecheck  # tsc --noEmit
pnpm build      # production build (vercel adapter)
pnpm db:migrate # run migrations ahead of traffic
```

## Ingestion

- `GET /api/cron/replay` (Vercel cron, `CRON_SECRET` bearer auth) replays the jetstream firehose and backfills every known repo directly from its PDS via `com.atproto.repo.listRecords`.
- `VENUE_SEED_DIDS` seeds known publisher repos; repos discovered on the firehose are remembered in the store.
