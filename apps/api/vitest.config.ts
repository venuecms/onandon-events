import { defineConfig } from 'vitest/config'

// No `#` alias: the entry runs under plain `node`, so modules import siblings by relative path with `.ts`.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // The health smoke test boots a WASM Postgres in `beforeAll`.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
})
