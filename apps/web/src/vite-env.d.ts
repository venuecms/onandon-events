/// <reference types="vite/client" />

// Vite's own ImportMetaEnv extends Record<string, any>, so every
// `import.meta.env.VITE_…` read is implicitly `any` unless the key is
// declared. Declaring them here makes a missing var `string | undefined`,
// which is what the analytics config narrows against — and keeps the
// no-implicit-any rule honest at the one place env crosses into the bundle.
interface ImportMetaEnv {
  // Origin the browser calls the API on. Empty — the default — means
  // same-origin, which is the proxied deployment: the session cookie needs no
  // `Domain`, CORS has nothing to allow, and the atproto client id does not
  // move. See src/lib/api/base-url.ts.
  readonly VITE_API_BASE_URL?: string
  // PostHog project API key. Publishable by design (write-only ingestion
  // token); absent means analytics is off. Inlined at build time, so
  // changing it on Vercel needs a redeploy.
  readonly VITE_POSTHOG_KEY?: string
  // Region/proxy override for PostHog ingestion, e.g.
  // https://eu.i.posthog.com. Defaults to US cloud.
  readonly VITE_POSTHOG_HOST?: string
}
