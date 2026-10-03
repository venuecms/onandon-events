import { defineConfig } from 'nitro'

export default defineConfig({
  vercel: {
    functionRules: {
      // forceReplay drains the firehose for up to ~55s and then backfills
      // every known repo via listRecords; the default function duration kills
      // it mid-run (the old Next.js route exported maxDuration = 300).
      '/api/cron/replay': { maxDuration: 300 },
    },
  },
})
