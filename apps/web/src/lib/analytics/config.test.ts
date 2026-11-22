import { describe, expect, it } from 'vitest'
import {
  POSTHOG_DEFAULT_HOST,
  analyticsSettings,
  scrubAutocaptureHrefs,
  scrubEvent,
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

    it('masks returnTo too, which carries a whole path', () => {
      // PostHog's masker only matches top-level param names, so
      // `/login?returnTo=%2Fevents%3Fq%3D…` smuggles the query past the `q`
      // entry above. The app stopped writing one of those with VEN-1101, but
      // the param is unconstrained on the wire and an inbound link can still
      // carry anything.
      expect(configured().config.custom_personal_data_properties).toContain(
        'returnTo',
      )
    })

    it('scrubs the referrer and autocaptured hrefs, which the URL masking does not reach', () => {
      expect(configured().config.before_send).toBe(scrubEvent)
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

  describe('what it collects beyond pageviews and named events', () => {
    it('turns on autocapture, heatmaps, dead clicks, exceptions and web vitals', () => {
      // Everything PostHog can collect without a visitor identity. Each is
      // set explicitly (not left undefined) because the flags request that
      // would otherwise decide them is disabled below.
      const { config } = configured()
      expect(config.autocapture).toBe(true)
      expect(config.capture_heatmaps).toBe(true)
      expect(config.capture_dead_clicks).toBe(true)
      expect(config.capture_exceptions).toBe(true)
      expect(config.capture_performance).toEqual({ web_vitals: true })
    })

    it('allows the CDN fetch those extensions need, but still no flags request', () => {
      // Dead clicks, exceptions and web vitals are runtime-loaded in the
      // default posthog-js entry point; blocking external dependencies
      // would make the three options above silently collect nothing. The
      // app uses no feature flags and every option is configured here, so
      // the /flags round trip on every page load still buys nothing.
      const { config } = configured()
      expect(config.disable_external_dependency_loading).toBe(false)
      expect(config.advanced_disable_flags).toBe(true)
    })
  })

  describe('what it deliberately does not collect', () => {
    it('leaves replay and surveys off, which cookieless mode cannot run anyway', () => {
      // Both need a persisted distinct_id; PostHog refuses them in cookieless
      // mode. Saying so here keeps a server-side toggle from trying.
      const { config } = configured()
      expect(config.disable_session_recording).toBe(true)
      expect(config.disable_surveys).toBe(true)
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
        captured({
          $referrer: 'https://events.onandon.cc/events?q=leonard+cohen',
        }),
      )
      expect(event.properties.$referrer).toBe(
        'https://events.onandon.cc/events',
      )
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
        captured({
          $current_url: 'https://events.onandon.cc/events?q=<masked>',
        }),
      )
      expect(event.properties.$current_url).toBe(
        'https://events.onandon.cc/events?q=<masked>',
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

  describe('scrubAutocaptureHrefs', () => {
    // The leak autocapture opens: an href with a query string in it, which
    // both serialisations of the clicked element carry. `?returnTo=` encoding
    // a path that itself holds `?q=<typed text>` is the shape that opened it —
    // the Sign in link wrote one until VEN-1101, and the param still accepts
    // one off the wire.
    const signIn = '/login?returnTo=%2Fevents%3Fq%3Dsecret'

    it('cuts the query from attr__href in $elements', () => {
      const event = scrubAutocaptureHrefs(
        captured({
          $event_type: 'click',
          $elements: [
            { tag_name: 'a', attr__href: signIn, $el_text: 'Sign in' },
            { tag_name: 'nav' },
          ],
        }),
      )
      expect(event.properties.$elements[0].attr__href).toBe('/login')
      expect(event.properties.$elements[0].$el_text).toBe('Sign in')
    })

    it('cuts the query from href and attr__href in $elements_chain', () => {
      // posthog's own format: attributes sorted, double-quoted, `;` between
      // elements, with `href` and `attr__href` both present for a link.
      const chain =
        `a.link:attr__href="${signIn}"href="${signIn}"nth-child="2"nth-of-type="1"text="Sign in";` +
        'nav:nth-child="1"nth-of-type="1"'
      const event = scrubAutocaptureHrefs(captured({ $elements_chain: chain }))
      expect(event.properties.$elements_chain).toBe(
        'a.link:attr__href="/login"href="/login"nth-child="2"nth-of-type="1"text="Sign in";' +
          'nav:nth-child="1"nth-of-type="1"',
      )
    })

    it('leaves hrefs without a query, and non-link elements, alone', () => {
      const chain =
        'a:href="/events/abc"nth-child="1"nth-of-type="1";button:text="Save"nth-child="1"nth-of-type="1"'
      const event = scrubAutocaptureHrefs(
        captured({
          $elements_chain: chain,
          $elements: [{ tag_name: 'a', attr__href: '/events/abc' }],
        }),
      )
      expect(event.properties.$elements_chain).toBe(chain)
      expect(event.properties.$elements[0].attr__href).toBe('/events/abc')
    })

    it('never throws on the shapes a naive version would trip on', () => {
      expect(() => scrubAutocaptureHrefs(captured({}))).not.toThrow()
      expect(() =>
        scrubAutocaptureHrefs(
          captured({
            $elements: [null, 3, { attr__href: 7 }],
            $elements_chain: 9,
          }),
        ),
      ).not.toThrow()
      expect(() =>
        scrubAutocaptureHrefs({
          event: '$autocapture',
        } as unknown as CaptureResult),
      ).not.toThrow()
    })
  })

  describe('scrubEvent', () => {
    it('applies both scrubs to one event', () => {
      const event = scrubEvent(
        captured({
          $referrer: 'https://events.onandon.cc/events?q=secret',
          $elements: [{ attr__href: '/login?returnTo=%2Fevents%3Fq%3Dsecret' }],
          $elements_chain:
            'a:href="/login?returnTo=%2Fevents%3Fq%3Dsecret"nth-child="1"nth-of-type="1"',
        }),
      )
      expect(JSON.stringify(event.properties)).not.toContain('secret')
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
