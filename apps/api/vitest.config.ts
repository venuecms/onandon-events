import { defineConfig } from 'vitest/config'

// No `#` alias, deliberately. This service's entry runs under plain `node`,
// which resolves neither an extensionless specifier nor an `imports` map
// target it would have to add `.ts` to — so every module here imports its
// siblings by relative path with the extension, and an alias would only make
// a file that vitest loads and node cannot.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
  },
})
