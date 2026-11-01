import { defineConfig } from 'nitro'

export default defineConfig({
  vercel: {
    functionRules: {
      // forceReplay drains the firehose for up to ~55s and then backfills
      // every known repo via listRecords; the default function duration kills
      // it mid-run (the old Next.js route exported maxDuration = 300).
      '/api/cron/replay': { maxDuration: 300 },
      // The parity gate sweeps the whole redis keyspace plus full pg reads,
      // and the drop UNLINKs it in chunks — both die mid-run under the
      // default duration, which for the drop means a half-deleted keyspace
      // with the report never delivered. Same budget as the replay.
      '/api/store/parity': { maxDuration: 300 },
      '/api/store/drop': { maxDuration: 300 },
    },
  },
})
