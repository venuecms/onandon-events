# on+on events

Powering https://events.onandon.cc: Event discovery across the open social web. Aggregates calendar events published on the AT Protocol (`community.lexicon.calendar.event` and the `com.venuecms.event.extras` sidecar) into a Postgres-backed store with search, tag, artist, and location filtering.

## Stack

- [TanStack Start](https://tanstack.com/start) (React, SSR, server functions)
- shadcn/ui + Tailwind CSS v4
- Supabase Postgres (`DATABASE_URL`) for the event store — required;
- Redis (`REDIS_URL`) for the activity log, OAuth sessions, and the ingest

## License

[GNU Affero General Public License v3.0 or later](LICENSE).
