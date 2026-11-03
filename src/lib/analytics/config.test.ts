import { describe, expect, it } from 'vitest'
import {
  POSTHOG_DEFAULT_HOST,
  analyticsSettings,
  scrubReferrerQuery,
} from './config'
import type { AnalyticsEnv } from './config'
import type { CaptureResult } from 'posthog-js'

// Only the fields the scrubber reads; CaptureResult's others are irrelevant
// here and inventing them would make these cases harder to read.
const captured = (properties: Record<string, unknown>) =>
  ({ event: '$pageview', properties }) as unknown as CaptureResult

// The settings a configured deploy gets. Every assertion below about what is
// and isn't collected reads off this one object.
function configured(env: AnalyticsEnv = { key: 'phc_abc' }) {
  const settings = analyticsSettings(env)
  if (!settings) throw new Error('expected analytics to be configured')
  return settings
}

describe('analyticsSettings', () => {
  it('is off when no project key is configured', () => {
    // The common case in local dev and on any deploy where the var wasn't
    // set. Analytics is never load-bearing, so "unconfigured" has to be a
    // quiet no-op rather than a thrown error on every page.
    expect(analyticsSettings({})).toBeNull()
    expect(analyticsSettings({ key: '' })).toBeNull()
    expect(analyticsSettings({ key: '   ' })).toBeNull()
  })

  it('trims the key, because a value pasted into a dashboard carries whitespace', () => {
    expect(configured({ key: ' phc_abc \n' }).token).toBe('phc_abc')
  })

  it('falls back to PostHog US cloud when no host is given', () => {
    expect(configured().config.api_host).toBe(POSTHOG_DEFAULT_HOST)
  })

  it('uses a configured host and drops its trailing slash', () => {
    // posthog-js appends `/i/v0/e/` and friends to api_host; a trailing
    // slash in the env var would produce `https://eu.i.posthog.com//i/...`.
    const { config } = configured({
      key: 'phc_abc',
      host: 'https://eu.i.posthog.com/',
    })
    expect(config.api_host).toBe('https://eu.i.posthog.com')
  })

  it('ignores a blank or non-http host rather than pointing capture at it', () => {
    // A half-set env var ("", "TODO", a bare hostname) would otherwise make
    // every capture request fail against a URL that cannot resolve.
    for (const host of ['', '  ', 'eu.i.posthog.com', 'ftp://x.example']) {
      expect(configured({ key: 'phc_abc', host }).config.api_host).toBe(
        POSTHOG_DEFAULT_HOST,
      )
    }
  })

  describe('the cookieless guarantees', () => {
    it('asks PostHog for cookieless identity', () => {
      // VEN-1003's actual requirement. Identity becomes a privacy-preserving
      // hash computed server-side, so nothing identifying is stored on the
      // device and the app needs no consent banner.
      expect(configured().config.cookieless_mode).toBe('always')
    })

    it('pins persistence to memory as well', () => {
      // Belt and braces, and it matters: `cookieless_mode` is only honoured
      // for ingestion once "cookieless server hash mode" is enabled in the
      // PostHog project settings, which is a dashboard toggle this code
      // cannot see. Memory persistence makes "no cookies, no localStorage"
      // true in the browser regardless of how the project is configured.
      expect(configured().config.persistence).toBe('memory')
    })

    it('masks the search query out of the URL every event carries', () => {
      // The gap this closes: `filterProperties` keeps typed text out of the
      // `events filtered` payload, but PostHog attaches `$current_url` to
      // every event it sends, and the filter bar keeps the query in `?q=`.
      // Without masking, the search box went to PostHog verbatim on every
      // pageview regardless of how careful the payload was.
      const { config } = configured()
      expect(config.mask_personal_data_properties).toBe(true)
      expect(config.custom_personal_data_properties).toContain('q')
    })

    it('masks returnTo too, which carries a whole href', () => {
      // The Sign in link encodes the current href into `?returnTo=`, and
      // PostHog's masker only matches top-level param names — so from a
      // filtered feed, `/login?returnTo=%2Fevents%3Fq%3D…` smuggled the
      // query past the `q` entry above.
      expect(configured().config.custom_personal_data_properties).toContain(
        'returnTo',
      )
    })

    it('scrubs the referrer, which the URL masking does not reach', () => {
      expect(configured().config.before_send).toBe(scrubReferrerQuery)
    })

    it('denies ph_keyword, the one referrer leak the scrub cannot name', () => {
      // posthog re-derives it from `document.referrer` on every capture, so
      // it is not a property the before_send can match by name. Arriving
      // from Google, it is the viewer's verbatim search phrase.
      expect(configured().config.property_denylist).toContain('ph_keyword')
    })

    it('never creates a person profile', () => {
      // A durable person profile keyed to a visitor is the thing GDPR calls
      // personal data, and it is what `identify()` would create. 'never'
      // turns those calls into no-ops, so a later feature cannot quietly
      // undo cookieless tracking by identifying a signed-in viewer.
      expect(configured().config.person_profiles).toBe('never')
    })
  })

  describe('what it deliberately does not collect', () => {
    it('leaves autocapture, heatmaps, replay and surveys off', () => {
      // Pageviews plus the named events in events.ts are the whole of what
      // this integration sends. Autocapture and heatmaps would ship the DOM
      // text of every click and session replay would ship the session
      // itself — all of it weight on a page whose load time is tracked work
      // (VEN-860), for signal nobody asked for.
      const { config } = configured()
      expect(config.autocapture).toBe(false)
      expect(config.capture_heatmaps).toBe(false)
      expect(config.disable_session_recording).toBe(true)
      expect(config.disable_surveys).toBe(true)
    })

    it('loads no third-party script and makes no feature-flag request', () => {
      // Everything above is off, so there is nothing left for PostHog to
      // fetch from its CDN — and the app uses no feature flags, so the
      // /flags round trip on every page load buys nothing.
      //
      // These two are also why web vitals are NOT enabled here: in the
      // default posthog-js entry point the web-vitals extension is one of
      // the runtime-loaded dependencies, so `capture_performance.web_vitals`
      // alongside `disable_external_dependency_loading` is a config that
      // silently collects nothing. Enabling vitals means allowing the fetch.
      const { config } = configured()
      expect(config.disable_external_dependency_loading).toBe(true)
      expect(config.advanced_disable_flags).toBe(true)
    })
  })

  describe('pageviews', () => {
    it('captures one per pathname change, which is what an SPA needs', () => {
      // PostHog wraps history.pushState/replaceState and TanStack Router
      // navigates through them, so client navigations are counted without
      // the app capturing anything itself.
      expect(configured().config.capture_pageview).toBe('history_change')
    })

    it('does not re-count a pageview when only the query string changes', () => {
      // 'history_change' keys on the pathname alone, deliberately: the
      // filters on /search and /map live in the URL and change on a
      // 300ms-debounced keystroke, so a search-sensitive setting would mint
      // several pageviews per word typed and make every web-analytics number
      // a function of how people type. Filter usage is reported by the
      // `events filtered` event instead.
      const { capture_pageview } = configured().config
      expect(capture_pageview).not.toBe(true)
      expect(typeof capture_pageview).not.toBe('object')
    })

    it('captures pageleave, which web analytics needs for bounce and duration', () => {
      expect(configured().config.capture_pageleave).toBe(true)
    })
  })

  describe('scrubReferrerQuery', () => {
    it('drops the query from the referrer, keeping where it came from', () => {
      // The leak: open an event card in a new tab from a filtered feed and
      // the new document's referrer is `/events?q=<typed text>`, which
      // posthog registers raw on every event that tab sends.
      const event = scrubReferrerQuery(
        captured({ $referrer: 'https://atoll.events/events?q=leonard+cohen' }),
      )
      expect(event.properties.$referrer).toBe('https://atoll.events/events')
    })

    it('covers every referrer property, including initial and future ones', () => {
      // Matched by name rather than from a list, so an SDK version that adds
      // another referrer property is covered the day it ships.
      const event = scrubReferrerQuery(
        captured({
          $referrer: 'https://x.example/a?q=secret',
          $initial_referrer: 'https://x.example/b?q=secret',
          $some_new_referrer_prop: 'https://x.example/c#q=secret',
        }),
      )
      expect(JSON.stringify(event.properties)).not.toContain('secret')
    })

    it('leaves a referrer with no query, and $direct, alone', () => {
      const event = scrubReferrerQuery(
        captured({ $referrer: '$direct', $referring_domain: '$direct' }),
      )
      expect(event.properties.$referrer).toBe('$direct')
      expect(event.properties.$referring_domain).toBe('$direct')
    })

    it('touches nothing else — the URL masking owns $current_url', () => {
      const event = scrubReferrerQuery(
        captured({ $current_url: 'https://atoll.events/events?q=<masked>' }),
      )
      expect(event.properties.$current_url).toBe(
        'https://atoll.events/events?q=<masked>',
      )
    })

    it('never throws, because a throw here drops the event', () => {
      // posthog-js catches a before_send exception and discards the event,
      // so a bad assumption would silently stop analytics rather than warn.
      // These are the shapes that would reach a naive implementation.
      expect(() => scrubReferrerQuery(captured({}))).not.toThrow()
      expect(() =>
        scrubReferrerQuery(captured({ $referrer: null, $initial_referrer: 7 })),
      ).not.toThrow()
      expect(() =>
        // The type says `properties` is always there; this asserts the guard
        // that does not trust it.
        scrubReferrerQuery({ event: '$pageview' } as unknown as CaptureResult),
      ).not.toThrow()
    })
  })

  it('pins the SDK defaults snapshot', () => {
    // posthog-js changes its own defaults by date and `defaults` selects the
    // snapshot. Pinning means an SDK upgrade cannot silently change what is
    // collected; the pinned date failing to typecheck after an upgrade is
    // the intended prompt to review the new defaults.
    expect(configured().config.defaults).toBe('2026-08-30')
  })
})
