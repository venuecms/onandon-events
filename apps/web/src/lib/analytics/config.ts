import type { CaptureResult, PostHogConfig } from 'posthog-js'

export const POSTHOG_DEFAULT_HOST = 'https://us.i.posthog.com'

export interface AnalyticsEnv {
  key?: string
  host?: string
}

export interface AnalyticsSettings {
  token: string
  config: Partial<PostHogConfig>
}

// A trailing slash doubles up in posthog's request URLs; anything not an
// http(s) origin is a half-set env var and falls back to the default.
function apiHost(host: string | undefined): string {
  const trimmed = (host ?? '').trim().replace(/\/+$/, '')
  if (!/^https?:\/\/\S+$/.test(trimmed)) return POSTHOG_DEFAULT_HOST
  return trimmed
}

// Params that can carry typed text. Masking matches top-level names only, so
// `returnTo` (an encoded app path that can hold its own `?q=`) is named too.
const MASKED_URL_PARAMS = ['q', 'returnTo']

// A guard, not a cast: posthog's `Properties` would hand back `any`.
function isPropertyBag(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function stripQuery(url: string): string {
  const cut = url.search(/[?#]/)
  return cut === -1 ? url : url.slice(0, cut)
}

// PostHog's URL masking misses referrers. Must not throw: posthog-js drops any
// event whose before_send raised.
export function scrubReferrerQuery(event: CaptureResult): CaptureResult {
  const properties: unknown = event.properties
  if (!isPropertyBag(properties)) return event
  // Aliases `event.properties`, so writes edit the outgoing event.
  const bag = properties
  for (const key of Object.keys(bag)) {
    if (!/referrer/i.test(key)) continue
    const value: unknown = bag[key]
    if (typeof value !== 'string') continue
    bag[key] = stripQuery(value)
  }
  return event
}

// A link's href in `$elements`/`$elements_chain` escapes the URL masking.
export function scrubAutocaptureHrefs(event: CaptureResult): CaptureResult {
  const properties: unknown = event.properties
  if (!isPropertyBag(properties)) return event
  const bag = properties

  const elements: unknown = bag.$elements
  if (Array.isArray(elements)) {
    for (const element of elements as unknown[]) {
      if (!isPropertyBag(element)) continue
      const href: unknown = element.attr__href
      if (typeof href === 'string') element.attr__href = stripQuery(href)
    }
  }

  const chain: unknown = bag.$elements_chain
  if (typeof chain === 'string') {
    bag.$elements_chain = chain.replace(
      /(href=")([^"?#]*)[?#][^"]*(")/g,
      '$1$2$3',
    )
  }
  return event
}

export function scrubEvent(event: CaptureResult): CaptureResult {
  return scrubAutocaptureHrefs(scrubReferrerQuery(event))
}

// Null when no project key is configured (analytics off).
export function analyticsSettings(env: AnalyticsEnv): AnalyticsSettings | null {
  const token = (env.key ?? '').trim()
  if (!token) return null

  return {
    token,
    config: {
      api_host: apiHost(env.host),

      // Requires "cookieless server hash mode" in the project settings, or
      // ingestion drops every event.
      cookieless_mode: 'always',
      // Enforces no cookie/storage client-side regardless of the project toggle.
      persistence: 'memory',
      person_profiles: 'never',

      // Every event carries `$current_url`, and the search box lives in `?q=`.
      // Any new URL param a person types into belongs in MASKED_URL_PARAMS.
      mask_personal_data_properties: true,
      custom_personal_data_properties: MASKED_URL_PARAMS,
      before_send: scrubEvent,
      // Re-derived from document.referrer on every capture (a search engine's
      // verbatim query), so the scrubber can't reach it.
      property_denylist: ['ph_keyword'],

      // Pathname only: filters are debounced URL params, so a search-param-sensitive
      // setting would mint several pageviews per word typed.
      capture_pageview: 'history_change',
      capture_pageleave: true,

      autocapture: true,
      capture_heatmaps: true,
      capture_dead_clicks: true,
      // Console errors are left out on purpose.
      capture_exceptions: true,
      capture_performance: { web_vitals: true },

      // Unavailable cookieless anyway; set to make that explicit.
      disable_session_recording: true,
      disable_surveys: true,
      // Dead clicks, exceptions and web vitals load extensions from PostHog's CDN;
      // blocking that makes them silently collect nothing.
      disable_external_dependency_loading: false,
      // The flags call also carries remote config, so every feature is set explicitly here.
      advanced_disable_flags: true,

      // Pins the SDK's dated defaults so an upgrade can't change what is collected.
      defaults: '2026-08-30',
    },
  }
}

// Inlined by Vite at build time: changing the var needs a redeploy.
export function envAnalyticsSettings(): AnalyticsSettings | null {
  return analyticsSettings({
    key: import.meta.env.VITE_POSTHOG_KEY,
    host: import.meta.env.VITE_POSTHOG_HOST,
  })
}
