import { defineConfig } from 'vite'
import { devtools } from '@tanstack/devtools-vite'

import { tanstackStart } from '@tanstack/react-start/plugin/vite'

import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { nitro } from 'nitro/vite'

const config = defineConfig({
  resolve: { tsconfigPaths: true },
  plugins: [
    devtools(),
    nitro(),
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
