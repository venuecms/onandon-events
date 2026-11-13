import { PostHog } from 'posthog-node'
import { isProductionBuild, posthogServerConfig } from '../config.ts'

let posthogClient: PostHog | null = null
let warnedAboutMissingConfig = false

function warnAboutMissingConfig(
  key: string | undefined,
  host: string | undefined,
) {
  if (isProductionBuild() || warnedAboutMissingConfig) return
  warnedAboutMissingConfig = true

  if (!key) {
    console.warn(
      'VITE_POSTHOG_KEY variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once VITE_POSTHOG_KEY is configured',
    )
  }
  if (!host) {
    console.warn(
      'VITE_POSTHOG_HOST variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once VITE_POSTHOG_HOST is configured',
    )
  }
}

export function getPostHogServerClient(): PostHog | null {
  if (posthogClient) return posthogClient

  const { key, host } = posthogServerConfig()
  if (!key || !host) {
    warnAboutMissingConfig(key, host)
    return null
  }

  posthogClient = new PostHog(key, {
    host,
    enableExceptionAutocapture: true,
    flushAt: 1,
    flushInterval: 0,
    requestTimeout: 2_000,
    fetchRetryCount: 0,
  })
  return posthogClient
}
