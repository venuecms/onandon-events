import { defineConfig } from 'vitest/config'

// The suites that need the real Supabase CLI — most of them a Postgres it
// starts — which the default run leaves out: `pnpm test` should need nothing
// installed. Their own config rather than a skipped suite inside the main one
// — a suite that skips on an environment variable is a suite nobody notices
// has stopped running.
export default defineConfig({
  test: {
    name: 'stack',
    include: ['packages/*/src/**/*.stack.test.ts', 'tests/**/*.stack.test.ts'],
    // Starting the stack is a `beforeAll`, and a cold one downloads the server
    // before it can boot it. Inside, the wait is pg_cron's: it evaluates
    // schedules once a minute, so a test of the job firing waits up to one.
    hookTimeout: 600_000,
    testTimeout: 150_000,
    // One stack, one database. Two files resetting it at once would each be
    // asserting against the other's reset.
    fileParallelism: false,
  },
})
