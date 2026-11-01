import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '#': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    include: ['src/**/*.test.ts'],
    // Most store suites boot a fresh WASM Postgres per test. One costs ~0.5s
    // alone, but several workers booting at once push past vitest's 5s default.
    testTimeout: 30_000,
  },
})
