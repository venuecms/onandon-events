import { configDefaults, defineConfig } from 'vitest/config'

// One vitest run for the whole workspace. The root `test` script is this
// rather than `pnpm -r test`, which would pay vitest's startup and
// worker-pool cost once per package and print a summary per package. Each
// package keeps its own config and stays runnable alone with
// `pnpm --filter @onandon/events-core test`.
export default defineConfig({
  test: {
    projects: [
      'apps/*',
      'packages/*',
      {
        // The workspace guards belong to no package: they assert the layout
        // and the package boundaries themselves.
        test: {
          name: 'workspace',
          include: ['tests/**/*.test.ts'],
          // A `.stack.test.ts` needs the Supabase CLI installed, which
          // `pnpm test` must not; `vitest.stack.config.ts` runs those.
          exclude: [...configDefaults.exclude, 'tests/**/*.stack.test.ts'],
        },
      },
    ],
  },
})
