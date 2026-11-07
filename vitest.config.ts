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
    // Most store suites boot a fresh WASM Postgres per test. One costs ~0.5s
    // alone, but several workers booting at once push past vitest's 5s default.
    testTimeout: 30_000,
  },
})
