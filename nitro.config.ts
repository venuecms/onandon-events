import { defineConfig } from 'nitro'

export default defineConfig({
  vercel: {
    functionRules: {
      // forceReplay drains the firehose for up to ~55s and then backfills
      // every known repo via listRecords; the default function duration kills
      // it mid-run (the old Next.js route exported maxDuration = 300).
      '/api/cron/replay': { maxDuration: 300 },
      // The parity report sweeps the whole redis keyspace plus full pg
      // reads, which dies mid-run under the default duration with nothing
      // delivered. Same budget as the replay.
      '/api/store/parity': { maxDuration: 300 },
    },
  },
})
