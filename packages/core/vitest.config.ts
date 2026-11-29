import { configDefaults, defineConfig } from 'vitest/config'

// No `#` alias: apps/web aliases the same prefix, and aliases are global to the resolver.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // Run by the root vitest.stack.config.ts.
    exclude: [...configDefaults.exclude, 'src/**/*.stack.test.ts'],
    // PGlite boots in before* hooks and is slow under parallel workers.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
})
