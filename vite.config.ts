import { defineConfig } from 'vite'
import { devtools } from '@tanstack/devtools-vite'

import { tanstackStart } from '@tanstack/react-start/plugin/vite'

import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { nitro } from 'nitro/vite'

// A long edge life, since a deploy purges the edge. Shorter in browsers, which
// nothing can purge: these names aren't content-hashed, so `immutable` would pin
// an old icon.
const ICON_CACHE =
  'public, max-age=604800, s-maxage=31536000, stale-while-revalidate=86400'

const config = defineConfig({
  resolve: { tsconfigPaths: true },
  plugins: [
    devtools(),
    nitro({
      routeRules: {
        '/favicon.svg': { headers: { 'cache-control': ICON_CACHE } },
        '/icon-*.png': { headers: { 'cache-control': ICON_CACHE } },
      },
    }),
    tailwindcss(),
    // Node-only packages must never reach the browser bundle: a plain export
    // in a createServerFn module once pinned the redis client into the client
    // graph and killed hydration (VEN-841). This fails the build instead.
    // behavior.dev: 'error' — the default mocks denied imports during `vite
    // dev`, which would hide the violation until the Vercel build.
    tanstackStart({
      importProtection: {
        behavior: { dev: 'error', build: 'error' },
        client: { specifiers: ['redis', 'ws', 'pg'] },
      },
    }),
    viteReact(),
  ],
})

export default config
