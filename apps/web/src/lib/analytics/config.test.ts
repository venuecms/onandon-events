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

const captured = (properties: Record<string, unknown>) =>
  ({ event: '$pageview', properties }) as unknown as CaptureResult

function configured(env: AnalyticsEnv = { key: 'phc_abc' }) {
  const settings = analyticsSettings(env)
  if (!settings) throw new Error('expected analytics to be configured')
  return settings
}

describe('analyticsSettings', () => {
  it('is off when no project key is configured', () => {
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
    const { config } = configured({
      key: 'phc_abc',
      host: 'https://eu.i.posthog.com/',
    })
    expect(config.api_host).toBe('https://eu.i.posthog.com')
  })

  it('ignores a blank or non-http host rather than pointing capture at it', () => {
    for (const host of ['', '  ', 'eu.i.posthog.com', 'ftp://x.example']) {
      expect(configured({ key: 'phc_abc', host }).config.api_host).toBe(
        POSTHOG_DEFAULT_HOST,
      )
    }
  })

  describe('the cookieless guarantees', () => {
    it('asks PostHog for cookieless identity', () => {
      expect(configured().config.cookieless_mode).toBe('always')
    })

    it('pins persistence to memory as well', () => {
      expect(configured().config.persistence).toBe('memory')
    })

    it('masks the search query out of the URL every event carries', () => {
      const { config } = configured()
      expect(config.mask_personal_data_properties).toBe(true)
      expect(config.custom_personal_data_properties).toContain('q')
    })

    it('masks returnTo too, which carries a whole path', () => {
      expect(configured().config.custom_personal_data_properties).toContain(
        'returnTo',
      )
    })

    it('scrubs the referrer and autocaptured hrefs, which the URL masking does not reach', () => {
      expect(configured().config.before_send).toBe(scrubEvent)
    })

    it('denies ph_keyword, the one referrer leak the scrub cannot name', () => {
      expect(configured().config.property_denylist).toContain('ph_keyword')
    })

    it('never creates a person profile', () => {
      expect(configured().config.person_profiles).toBe('never')
    })
  })

  describe('what it collects beyond pageviews and named events', () => {
    it('turns on autocapture, heatmaps, dead clicks, exceptions and web vitals', () => {
      const { config } = configured()
      expect(config.autocapture).toBe(true)
      expect(config.capture_heatmaps).toBe(true)
      expect(config.capture_dead_clicks).toBe(true)
      expect(config.capture_exceptions).toBe(true)
      expect(config.capture_performance).toEqual({ web_vitals: true })
    })

    it('allows the CDN fetch those extensions need, but still no flags request', () => {
      const { config } = configured()
      expect(config.disable_external_dependency_loading).toBe(false)
      expect(config.advanced_disable_flags).toBe(true)
    })
  })

  describe('what it deliberately does not collect', () => {
    it('leaves replay and surveys off, which cookieless mode cannot run anyway', () => {
      const { config } = configured()
      expect(config.disable_session_recording).toBe(true)
      expect(config.disable_surveys).toBe(true)
    })
  })

  describe('pageviews', () => {
    it('captures one per pathname change, which is what an SPA needs', () => {
      expect(configured().config.capture_pageview).toBe('history_change')
    })

    it('does not re-count a pageview when only the query string changes', () => {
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
      expect(() => scrubReferrerQuery(captured({}))).not.toThrow()
      expect(() =>
        scrubReferrerQuery(captured({ $referrer: null, $initial_referrer: 7 })),
      ).not.toThrow()
      expect(() =>
        scrubReferrerQuery({ event: '$pageview' } as unknown as CaptureResult),
      ).not.toThrow()
    })
  })

  describe('scrubAutocaptureHrefs', () => {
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
    expect(configured().config.defaults).toBe('2026-08-30')
  })
})
