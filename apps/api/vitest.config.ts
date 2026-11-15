import { defineConfig } from 'vitest/config'

// No `#` alias, deliberately. This service's entry runs under plain `node`,
// which resolves neither an extensionless specifier nor an `imports` map
// target it would have to add `.ts` to — so every module here imports its
// siblings by relative path with the extension, and an alias would only make
// a file that vitest loads and node cannot.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // The health smoke test boots a WASM Postgres in a `beforeAll`, which
    // costs ~0.9s alone and several times that with the root run's other
    // workers competing. Matched to the sibling packages that do the same.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
})
