import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    name: 'stack',
    include: ['packages/*/src/**/*.stack.test.ts', 'tests/**/*.stack.test.ts'],
    // A cold stack start downloads the server; pg_cron fires at most once a minute.
    hookTimeout: 600_000,
    testTimeout: 150_000,
    // Files share one database and reset it.
    fileParallelism: false,
  },
})
