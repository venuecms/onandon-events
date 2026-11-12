import type { CaptureResult, PostHogConfig } from 'posthog-js'

// PostHog's US cloud ingestion host. The project key decides which project the
// events land in; the host only decides which region answers, so
// `VITE_POSTHOG_HOST` exists for an EU project or a reverse proxy.
export const POSTHOG_DEFAULT_HOST = 'https://us.i.posthog.com'

export interface AnalyticsEnv {
  key?: string
  host?: string
}

export interface AnalyticsSettings {
  token: string
  config: Partial<PostHogConfig>
}

// posthog-js resolves api_host against its own paths, so a trailing slash doubles
// up in every request URL. Anything that isn't an http(s) origin is a half-set
// env var rather than a region override, so it degrades to the default host.
function apiHost(host: string | undefined): string {
  const trimmed = (host ?? '').trim().replace(/\/+$/, '')
  if (!/^https?:\/\/\S+$/.test(trimmed)) return POSTHOG_DEFAULT_HOST
  return trimmed
}

// Query strings that can contain text a person typed. PostHog's masker matches
// top-level param names, so both have to be named: `q` is the search box, and
// `returnTo` carries a whole app path, url-encoded, so a `?q=` inside one is out
// of reach of the entry beside it.
// `returnTo` stays named even though the app now only writes two fixed paths into
// it: a bookmark, an old link or a hand-typed URL can still arrive with anything.
const MASKED_URL_PARAMS = ['q', 'returnTo']

// A guard rather than a cast: posthog's `Properties` is `Record<string, any>`,
// and reading a property off it without narrowing would hand back `any`.
function isPropertyBag(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function stripQuery(url: string): string {
  const cut = url.search(/[?#]/)
  return cut === -1 ? url : url.slice(0, cut)
}

// PostHog's URL masking covers the `$current_url` family only. The referrer is
// registered raw from `document.referrer`, so opening a card in a new tab from
// `/events?q=<typed text>` gives that tab a referrer carrying the query.
// The query is dropped rather than the whole referrer: where traffic comes from
// is among the most useful things analytics reports. Matched on the property
// *name*, so a referrer property a later SDK adds is covered.
// It must not throw: posthog-js drops any event whose before_send raised, so a
// bad assumption here would silently stop all analytics rather than log.
export function scrubReferrerQuery(event: CaptureResult): CaptureResult {
  const properties: unknown = event.properties
  if (!isPropertyBag(properties)) return event
  // The same object `event.properties` points at, so writing through it is what
  // edits the outgoing event.
  const bag = properties
  for (const key of Object.keys(bag)) {
    if (!/referrer/i.test(key)) continue
    const value: unknown = bag[key]
    if (typeof value !== 'string') continue
    bag[key] = stripQuery(value)
  }
  return event
}

// Autocapture describes the clicked element twice — as `$elements` with every
// `attr__*` attribute, and as `$elements_chain` flattened. A link's `href` is in
// both, and a query string inside one is out of reach of the URL masking above.
// Every href is cut at its query, not just that one: the paths here are public
// routes. Element text is left alone, and posthog never captures input values.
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
    // Both `href="…"` and `attr__href="…"` appear in the chain, and the pattern
    // matches either since one ends in the other. Values are double-quoted with
    // inner quotes escaped, so `[^"]*` ends the value.
    bag.$elements_chain = chain.replace(
      /(href=")([^"?#]*)[?#][^"]*(")/g,
      '$1$2$3',
    )
  }
  return event
}

// The one before_send: posthog-js takes a single function (or a list), so keeping
// the composition here means the config below names one thing.
export function scrubEvent(event: CaptureResult): CaptureResult {
  return scrubAutocaptureHrefs(scrubReferrerQuery(event))
}

// Derived from env rather than written at the init site, so the privacy posture
// is one testable object. Null when no project key is configured — the normal
// state in local dev — which the client treats as "analytics is off".
// Typed as Partial<PostHogConfig> on purpose: every option name below is checked
// against the installed SDK, so a typo like `cookieless_mod` is a failed
// typecheck rather than a setting that silently never applies.
export function analyticsSettings(env: AnalyticsEnv): AnalyticsSettings | null {
  const token = (env.key ?? '').trim()
  if (!token) return null

  return {
    token,
    config: {
      api_host: apiHost(env.host),

      // Cookieless: PostHog stores nothing identifying on the device and derives a
      // visitor hash server-side, so there is no consent banner to show. This requires
      // "cookieless server hash mode" in the project settings — without it ingestion
      // drops these events entirely.
      cookieless_mode: 'always',
      // The same guarantee enforced client-side, where the project setting above is
      // only a dashboard toggle: memory persistence writes no cookie and no storage
      // entry however that toggle is set.
      persistence: 'memory',
      // `identify()` becomes a no-op. A person profile is the durable, per-visitor
      // record cookieless tracking exists to avoid.
      person_profiles: 'never',

      // PostHog attaches `$current_url` to *every* event, which is the back door for
      // free text: the filter bar keeps its query in `?q=`, so without this the search
      // box would be sent verbatim however carefully events.ts avoids it.
      // Anything added later that a person types into a URL belongs in
      // MASKED_URL_PARAMS. The rest of the filters are facet values from the store's
      // own index and ride along deliberately.
      mask_personal_data_properties: true,
      custom_personal_data_properties: MASKED_URL_PARAMS,
      // The masking above reaches `$current_url` but not `$referrer` or the hrefs
      // autocapture records.
      before_send: scrubEvent,
      // `ph_keyword` is the one referrer-derived property the scrubber cannot reach by
      // name: posthog re-derives it from `document.referrer` on every capture, and for
      // an arrival from Google or Bing it is their verbatim search phrase.
      property_denylist: ['ph_keyword'],

      // Counted on the initial document and on every pathname change. TanStack Router
      // navigates through history.pushState, which PostHog wraps.
      // Pathname only, which is what 'history_change' means: the filters are URL state
      // applied on a 300ms-debounced keystroke, so a search-param-sensitive setting
      // would mint a handful of pageviews per word typed.
      capture_pageview: 'history_change',
      // Bounce rate and time-on-page in Web Analytics are computed from the
      capture_pageleave: true,

      // Everything PostHog can collect without a visitor identity, on. The named events
      // in events.ts stay the structured record; these fill in what happens between
      // them. The SDK never records what was typed into an input, and link hrefs are
      // scrubbed in before_send.
      autocapture: true,
      // Click and scroll-depth coordinates, batched and keyed by masked URL.
      capture_heatmaps: true,
      // A click that visibly did nothing is the cheapest signal of a broken control.
      capture_dead_clicks: true,
      // Unhandled errors and promise rejections, with stack traces. Console errors are
      // left out: the app's own logs are the better record.
      capture_exceptions: true,
      // Core Web Vitals per masked URL — the page load time VEN-860 tracks, measured
      capture_performance: { web_vitals: true },

      // Not available cookieless: PostHog ties replay and surveys to a persisted
      // distinct_id and refuses both, so this only makes that explicit.
      disable_session_recording: true,
      disable_surveys: true,
      // Dead clicks, exceptions and web vitals are runtime-loaded extensions fetched
      // from PostHog's CDN on first need, so blocking those loads would make the three
      // options above silently collect nothing.
      disable_external_dependency_loading: false,
      // No feature flags are used, and the flags call also carries remote config —
      // which is why every feature above is configured explicitly here.
      advanced_disable_flags: true,

      // posthog-js versions its own defaults by date; pinning means an SDK upgrade
      // cannot quietly change what is collected. A version that drops this date from
      // the union fails the typecheck, which is the prompt to read the new defaults.
      defaults: '2026-08-30',
    },
  }
}

// `import.meta.env` is statically replaced by Vite, so these are inlined into the
// client bundle: the var has to be present when Vercel *builds*, and changing it
// needs a redeploy. The project key is a publishable write-only token.
export function envAnalyticsSettings(): AnalyticsSettings | null {
  return analyticsSettings({
    key: import.meta.env.VITE_POSTHOG_KEY,
    host: import.meta.env.VITE_POSTHOG_HOST,
  })
}
