import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '#': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    // .tsx too, since VEN-996: the page skeletons are components, and they
    // are asserted by rendering them with react-dom/server rather than by
    // matching class strings in their source. No DOM environment is needed
    // for that, so the default here stays a plain node run — the one suite
    // that does need one (radius-select.test.tsx, where the subject is an
    // open popup) asks for it with a `@vitest-environment jsdom` docblock,
    // which costs the rest of the suite nothing.
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    // transfer.test.ts boots a fresh WASM Postgres per test, in a
    // `beforeEach`. One costs ~0.5s alone, but several workers booting at
    // once — this project's and packages/core's, in the root run — push past
    // vitest's defaults for both the test and its hooks.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
})
