import posthog from '@posthog/rollup-plugin'
import { devtools } from '@tanstack/devtools-vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { defineConfig, loadEnv } from 'vite'

import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { nitro } from 'nitro/vite'

// Long edge life, since a deploy purges the edge; shorter in browsers, since
// these names aren't content-hashed.
const ICON_CACHE =
  'public, max-age=604800, s-maxage=31536000, stale-while-revalidate=86400'

const config = defineConfig(({ mode }) => {
  process.env = { ...loadEnv(mode, process.cwd(), ''), ...process.env }

  const hasPostHogUploadCredentials = Boolean(
    process.env.POSTHOG_API_KEY && process.env.POSTHOG_PROJECT_ID,
  )

  return {
    build: { sourcemap: 'hidden' },
    resolve: { tsconfigPaths: true },
    plugins: [
      devtools(),
      nitro({
        routeRules: {
          '/favicon.png': { headers: { 'cache-control': ICON_CACHE } },
          '/icon-*.png': { headers: { 'cache-control': ICON_CACHE } },
        },
      }),
      tailwindcss(),
      // Fails the build when a node-only package reaches the client bundle.
      // `include` is load-bearing: without it, importers in packages/* go unchecked.
      tanstackStart({
        importProtection: {
          behavior: { dev: 'error', build: 'error' },
          include: ['src/**', '**/packages/*/src/**'],
          client: {
            specifiers: [
              'redis',
              'ws',
              'pg',
              'posthog-node',
              '@electric-sql/pglite',
              /^node:/,
            ],
          },
        },
      }),
      viteReact(),
      posthog({
        personalApiKey: process.env.POSTHOG_API_KEY ?? '',
        projectId: process.env.POSTHOG_PROJECT_ID ?? '',
        host: process.env.POSTHOG_HOST,
        sourcemaps: {
          enabled: hasPostHogUploadCredentials,
          deleteAfterUpload: true,
        },
      }),
    ],
  }
})

export default config
