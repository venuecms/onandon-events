import type { CaptureResult, PostHogConfig } from 'posthog-js'

// PostHog's US cloud ingestion host. The project key decides which project
// the events land in; the host only decides which region answers, so this is
// a safe default and `VITE_POSTHOG_HOST` exists for an EU project or a
// reverse proxy.
export const POSTHOG_DEFAULT_HOST = 'https://us.i.posthog.com'

export interface AnalyticsEnv {
  key?: string
  host?: string
}

export interface AnalyticsSettings {
  token: string
  config: Partial<PostHogConfig>
}

// posthog-js resolves api_host against its own paths, so a trailing slash
// doubles up in every request URL. Anything that isn't an http(s) origin is
// a half-set env var rather than a region override — pointing capture at it
// would fail every request, so it degrades to the default host instead.
function apiHost(host: string | undefined): string {
  const trimmed = (host ?? '').trim().replace(/\/+$/, '')
  if (!/^https?:\/\/\S+$/.test(trimmed)) return POSTHOG_DEFAULT_HOST
  return trimmed
}

// Query strings this app puts in a URL that can contain text a person
// typed. PostHog's masker matches top-level param names, so both have to be
// named: `q` is the search box, and `returnTo` is the whole href the Sign in
// link encodes — including, from a filtered feed, that same `?q=`.
const MASKED_URL_PARAMS = ['q', 'returnTo']

// A guard rather than a cast: posthog's `Properties` is
// `Record<string, any>`, and reading a property off it without narrowing
// first would hand back `any`.
function isPropertyBag(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function stripQuery(url: string): string {
  const cut = url.search(/[?#]/)
  return cut === -1 ? url : url.slice(0, cut)
}

// PostHog's URL masking covers the `$current_url` family only. The referrer
// is registered raw from `document.referrer` (`save_referrer` defaults to
// true), so opening an event card in a new tab from `/events?q=<typed text>`
// gives that tab a same-origin referrer carrying the query, on every event
// it sends.
//
// The query is dropped rather than the whole referrer: where traffic comes
// from is among the most useful things web analytics reports, and an origin
// and path are public routes here. Only the query carries typed text.
//
// Matched on the property *name*, so a referrer property a later SDK
// version adds is covered without this having to list it.
//
// It must not throw: posthog-js drops any event whose before_send raised,
// so a bad assumption here would silently stop all analytics rather than
// log. Hence the shape check on `properties` that its type already promises.
export function scrubReferrerQuery(event: CaptureResult): CaptureResult {
  const properties: unknown = event.properties
  if (!isPropertyBag(properties)) return event
  // The same object `event.properties` points at, so writing through it is
  // what edits the outgoing event.
  const bag = properties
  for (const key of Object.keys(bag)) {
    if (!/referrer/i.test(key)) continue
    const value: unknown = bag[key]
    if (typeof value !== 'string') continue
    bag[key] = stripQuery(value)
  }
  return event
}

// Autocapture (and dead clicks, which reuse its element serializer) describe
// the clicked element and its ancestors twice: as `$elements`, a list of
// objects with every `attr__*` attribute, and as `$elements_chain`, the same
// list flattened to `tag.class:attr="value"...;tag...`. A link's `href` is
// in both — and the Sign in link's href is `/login?returnTo=<current href>`,
// which from a filtered feed carries `?q=<typed text>` url-encoded, outside
// the reach of the URL masking (that covers `$current_url` only).
//
// Every href is cut at its query, not just that one: the paths here are
// public routes, and the query is the only part that can hold typed text.
// Element text is left alone — it is link labels and button captions, and
// posthog never captures the value of an input.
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
    // Both `href="…"` and `attr__href="…"` appear in the chain, and the
    // pattern matches either since one ends in the other. Values are
    // double-quoted with inner quotes escaped, so `[^"]*` ends the value.
    bag.$elements_chain = chain.replace(
      /(href=")([^"?#]*)[?#][^"]*(")/g,
      '$1$2$3',
    )
  }
  return event
}

// The one before_send: posthog-js takes a single function (or a list), and
// keeping the composition here means the config below names one thing.
export function scrubEvent(event: CaptureResult): CaptureResult {
  return scrubAutocaptureHrefs(scrubReferrerQuery(event))
}

// The whole of the PostHog configuration, derived from env rather than
// written at the init site, so the privacy posture is one testable object
// instead of an argument list nobody reads twice. Returns null when no
// project key is configured — the normal state in local dev — and the client
// treats that as "analytics is off" rather than an error.
//
// Typed as Partial<PostHogConfig> on purpose: every option name below is
// checked against the installed SDK, so a typo like `cookieless_mod` is a
// failed typecheck rather than a setting that silently never applies.
export function analyticsSettings(env: AnalyticsEnv): AnalyticsSettings | null {
  const token = (env.key ?? '').trim()
  if (!token) return null

  return {
    token,
    config: {
      api_host: apiHost(env.host),

      // VEN-1003: cookieless. PostHog stores nothing identifying on the
      // device and derives a visitor hash server-side instead, so there is
      // no consent banner to show. This requires "cookieless server hash
      // mode" to be enabled in the PostHog project settings — without it
      // ingestion drops these events entirely.
      cookieless_mode: 'always',
      // The same guarantee, enforced client-side where this code can
      // actually hold it: the project setting above is a dashboard toggle,
      // and memory persistence means no cookie and no storage entry is
      // written however that toggle is set.
      persistence: 'memory',
      // `identify()` becomes a no-op. A person profile is the durable,
      // per-visitor record that cookieless tracking exists to avoid, so this
      // stops a later feature from undoing it by identifying a signed-in
      // viewer.
      person_profiles: 'never',

      // PostHog attaches `$current_url` — the full href — to *every* event,
      // which is the back door for free text: the filter bar keeps its query
      // in `?q=`, so without this the search box would be sent verbatim on
      // every pageview and `events filtered` event no matter how carefully
      // the payload in events.ts avoids it. Masking rewrites the value to
      // `?q=<masked>` before the event leaves the browser. Heatmap and web
      // vitals URLs go through the same masker.
      //
      // Anything added later that a person types into a URL belongs in
      // MASKED_URL_PARAMS. The rest of the filters are facet values from the
      // store's own index and ride along deliberately.
      mask_personal_data_properties: true,
      custom_personal_data_properties: MASKED_URL_PARAMS,
      // The masking above reaches `$current_url` but not `$referrer` or the
      // hrefs autocapture records — see scrubReferrerQuery and
      // scrubAutocaptureHrefs.
      before_send: scrubEvent,
      // `ph_keyword` is the one referrer-derived property the scrubber
      // cannot reach by name: posthog re-derives it from `document.referrer`
      // on every capture, and when someone arrives from Google or Bing it is
      // their verbatim search phrase. `$search_engine`, which rides along
      // with it, is just the engine's name and stays.
      property_denylist: ['ph_keyword'],

      // Counted on the initial document and on every pathname change.
      // TanStack Router navigates through history.pushState, which PostHog
      // wraps, so SPA navigations are counted without the app capturing
      // anything itself.
      //
      // Pathname only, which is what 'history_change' means. The filters on
      // /search and /map are URL state applied on a 300ms-debounced
      // keystroke, so a search-param-sensitive setting would mint a handful
      // of pageviews per word typed; `events filtered` reports that instead.
      capture_pageview: 'history_change',
      // Bounce rate and time-on-page in Web Analytics are computed from the
      // pageview/pageleave pair.
      capture_pageleave: true,

      // Everything PostHog can collect without a visitor identity, on. The
      // named events in events.ts stay the structured record; these fill in
      // what happens between them.
      //
      // Clicks, form submits and input changes on every element, with the
      // element's tag, classes, text and attributes (the SDK never records
      // what was typed into an input). Rage clicks ride along. Link hrefs
      // are scrubbed in before_send.
      autocapture: true,
      // Click and scroll-depth coordinates, batched and keyed by masked URL,
      // for the heatmap overlay in the toolbar.
      capture_heatmaps: true,
      // A click that visibly did nothing — no navigation, no DOM change — is
      // the cheapest signal of a broken or confusing control.
      capture_dead_clicks: true,
      // Unhandled errors and promise rejections, with stack traces, for
      // error tracking. Console errors are left out: they are noisy and the
      // app's own logs are the better record.
      capture_exceptions: true,
      // Core Web Vitals (LCP, CLS, FCP, INP) per masked URL — the page load
      // time VEN-860 tracks, measured on real visits.
      capture_performance: { web_vitals: true },

      // Not available cookieless: PostHog ties replay and surveys to a
      // persisted distinct_id and refuses both in cookieless mode, so these
      // only make that explicit rather than leaving it to a server flag.
      disable_session_recording: true,
      disable_surveys: true,
      // Dead clicks, exceptions and web vitals are runtime-loaded extensions
      // in the default posthog-js entry point, fetched from PostHog's CDN on
      // first need (the CDN host follows api_host); autocapture and heatmaps
      // are in the core bundle. Blocking those loads would make the three
      // options above silently collect nothing.
      disable_external_dependency_loading: false,
      // No feature flags are used, and the flags call also carries remote
      // config — which is why every feature above is configured explicitly
      // here rather than left to the project's remote defaults. Each
      // extension honours an explicit client setting without it.
      advanced_disable_flags: true,

      // posthog-js versions its own defaults by date; pinning means an SDK
      // upgrade cannot quietly change what is collected. If a future version
      // drops this date from the union, the failed typecheck is the prompt
      // to read the new defaults and move deliberately.
      defaults: '2026-08-30',
    },
  }
}

// The build-time env. `import.meta.env` is statically replaced by Vite, so
// these are inlined into the client bundle — which means the var has to be
// present when Vercel *builds*, and changing it needs a redeploy. The
// project key is a publishable write-only token; it is meant to ship to the
// browser.
export function envAnalyticsSettings(): AnalyticsSettings | null {
  return analyticsSettings({
    key: import.meta.env.VITE_POSTHOG_KEY,
    host: import.meta.env.VITE_POSTHOG_HOST,
  })
}
