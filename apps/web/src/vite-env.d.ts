/// <reference types="vite/client" />

// Declared so a missing var is `string | undefined` rather than Vite's `any`.
interface ImportMetaEnv {
  // Empty means same-origin (the proxied deployment). See src/lib/api/base-url.ts.
  readonly VITE_API_BASE_URL?: string
  // Absent means analytics is off. Inlined at build time: changing it needs a redeploy.
  readonly VITE_POSTHOG_KEY?: string
  // Defaults to US cloud.
  readonly VITE_POSTHOG_HOST?: string
}
