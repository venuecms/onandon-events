import { defineConfig } from 'vitest/config'

// No `#` alias: apps/web's vitest aliases the same prefix at its own `src`,
// and an alias is global to the resolver — a core module imported into that
// run would have resolved there. Relative specifiers inside this package
// cannot be captured by anyone else's config.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // Most store suites boot a fresh WASM Postgres, one per test or one per
    // file. Alone that costs ~0.5s; several workers booting at once push well
    // past vitest's defaults, and the root run has this package's workers
    // competing with apps/web's. The boot is in a `beforeAll`/`beforeEach`,
    // so hookTimeout is the one that has to be raised, not just testTimeout.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
})
