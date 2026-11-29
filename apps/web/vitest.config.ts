import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '#': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    // PGlite boots per test; several workers booting at once exceed the defaults.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
})
