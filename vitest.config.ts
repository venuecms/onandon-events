import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: [
      'apps/*',
      'packages/*',
      {
        test: {
          name: 'workspace',
          include: ['tests/**/*.test.ts'],
          // Run by vitest.stack.config.ts.
          exclude: [...configDefaults.exclude, 'tests/**/*.stack.test.ts'],
        },
      },
    ],
  },
})
