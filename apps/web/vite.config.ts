import posthog from '@posthog/rollup-plugin'
import { devtools } from '@tanstack/devtools-vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { defineConfig, loadEnv } from 'vite'

import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { nitro } from 'nitro/vite'

// A long edge life, since a deploy purges the edge. Shorter in browsers, which
// nothing can purge: these names aren't content-hashed, so `immutable` would pin
// an old icon.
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
      // Node-only packages must never reach the browser bundle: a plain export
      // in a createServerFn module once pinned the redis client into the client
      // graph and killed hydration (VEN-841). This fails the build instead.
      // behavior.dev: 'error' — the default mocks denied imports during `vite
      // dev`, which would hide the violation until the Vercel build.
      //
      // `include` is load-bearing and not a refinement: without it only
      // importers under this app's `src` are checked, so the whole backend
      // became invisible to this the moment it moved to packages/core — a
      // client import of the event store built clean and shipped redis to the
      // browser again. The specifiers are what the `server-only` markers used
      // to cover from inside those modules; core cannot carry the markers,
      // since they are a TanStack import.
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
