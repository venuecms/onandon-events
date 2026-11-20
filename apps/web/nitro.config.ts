import { defineConfig } from 'nitro'

// Nothing to configure here any more: the one rule this held was a 300s
// duration for the ingest cron, which apps/api runs now (see its vercel.json).
// The file stays because the nitro plugin in vite.config.ts reads it.
export default defineConfig({})
