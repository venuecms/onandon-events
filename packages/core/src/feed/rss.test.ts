// @vitest-environment jsdom
//
// For DOMParser alone: the feed's whole job is to be a document a reader can
// parse, and asserting that with a real XML parser is the only check that
// covers the mistakes string assembly actually makes (an unescaped ampersand
// in a venue name, a control character out of someone else's PDS). Every
// other assertion here is on plain strings.
import { describe, expect, it } from 'vitest'
import {
  FEED_DESCRIPTION,
  FEED_TITLE,
  buildFeed,
  eventWhenText,
  rssDate,
  xmlEscape,
} from './rss.ts'
import { BRAND_NAME } from '../brand.ts'
import type { RssEvent } from './rss.ts'

function makeEvent(overrides: Partial<RssEvent> = {}): RssEvent {
  return {
    uri: 'at://did:plc:abc/community.lexicon.calendar.event/rkey1',
    did: 'did:plc:abc',
    rkey: 'rkey1',
    name: 'Test Event',
    createdAt: '2026-07-01T10:00:00.000Z',
    startsAt: '2026-07-12T20:00:00+02:00',
    locations: [],
    tags: [],
    source: 'atproto',
    ...overrides,
  }
}

const OPTS = {
  origin: 'https://events.onandon.cc',
  selfUrl: 'https://events.onandon.cc/api/feed.xml?did=did%3Aplc%3Aabc',
  nowMs: Date.parse('2026-07-02T09:00:00.000Z'),
}

// The jsdom environment above supplies DOMParser, but this package's tsconfig
// carries no DOM lib on purpose — nothing in core may reach for a browser
// global, and adding the lib for one test file would stop tsc saying so. So
// the slice these assertions use is declared here instead.
interface XmlNode {
  nodeName: string
  textContent: string | null
  getAttribute: (name: string) => string | null
  querySelector: (selectors: string) => XmlNode | null
  querySelectorAll: (selectors: string) => Iterable<XmlNode>
  getElementsByTagName: (name: string) => ArrayLike<XmlNode>
}

interface XmlDocument extends XmlNode {
  documentElement: XmlNode
}

declare const DOMParser: {
  new (): { parseFromString: (source: string, type: string) => XmlDocument }
}

/** The feed as a parsed document, or the parser's complaint about it. */
function parseXml(xml: string): XmlDocument {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  const error = doc.querySelector('parsererror')
  if (error) throw new Error(error.textContent ?? 'unparseable feed')
  return doc
}

function itemFields(xml: string, tag: string): Array<string | null> {
  return [...parseXml(xml).querySelectorAll(`item > ${tag}`)].map(
    (el) => el.textContent,
  )
}

describe('rssDate', () => {
  it('formats an ISO string as RFC 822', () => {
    expect(rssDate('2026-07-01T10:00:00.000Z')).toBe(
      'Wed, 01 Jul 2026 10:00:00 GMT',
    )
  })

  it('formats epoch milliseconds', () => {
    expect(rssDate(Date.parse('2026-07-01T10:00:00.000Z'))).toBe(
      'Wed, 01 Jul 2026 10:00:00 GMT',
    )
  })

  it('converts an offset date to UTC', () => {
    expect(rssDate('2026-07-12T20:00:00+02:00')).toBe(
      'Sun, 12 Jul 2026 18:00:00 GMT',
    )
  })

  it('returns null for garbage and missing values', () => {
    expect(rssDate('not a date')).toBeNull()
    expect(rssDate(undefined)).toBeNull()
    expect(rssDate(Number.NaN)).toBeNull()
  })
})

describe('xmlEscape', () => {
  it('escapes the markup characters and both quote forms', () => {
    expect(xmlEscape(`Bar & Grill <b> "x" 'y'`)).toBe(
      'Bar &amp; Grill &lt;b&gt; &quot;x&quot; &apos;y&apos;',
    )
  })

  it('escapes an ampersand once, not twice', () => {
    expect(xmlEscape('a & <b>')).toBe('a &amp; &lt;b&gt;')
  })

  it('drops control characters XML has no way to carry', () => {
    expect(xmlEscape('a\u0000b\u001Fc')).toBe('abc')
  })

  it('keeps the two that are line breaks as line breaks', () => {
    // A soft break pasted out of a word processor. Deleting it would run the
    // line before into the line after.
    expect(xmlEscape('Doors\u000B19:00')).toBe('Doors\n19:00')
    expect(xmlEscape('page\u000Cbreak')).toBe('page\nbreak')
  })

  it('keeps the whitespace XML does allow', () => {
    expect(xmlEscape('a\tb\nc\r\nd')).toBe('a\tb\nc\r\nd')
  })
})

describe('eventWhenText', () => {
  it('prints a zoned start as the clock it was written as, labelled', () => {
    expect(eventWhenText(makeEvent())).toBe(
      'SUNDAY 12 JULY 2026, 20:00 UTC+02:00',
    )
  })

  it('keeps an evening show on its own evening', () => {
    // 8pm in New York is past midnight in UTC: printing the instant would
    // name the wrong day, which is the one thing this line is for.
    expect(
      eventWhenText(makeEvent({ startsAt: '2026-07-14T20:00:00-04:00' })),
    ).toBe('TUESDAY 14 JULY 2026, 20:00 UTC-04:00')
  })

  it('labels a Zulu time as UTC', () => {
    expect(eventWhenText(makeEvent({ startsAt: '2026-07-12T20:00:00Z' }))).toBe(
      'SUNDAY 12 JULY 2026, 20:00 UTC',
    )
  })

  it('prints a range when the end is on the same day', () => {
    expect(
      eventWhenText(makeEvent({ endsAt: '2026-07-12T23:00:00+02:00' })),
    ).toBe('SUNDAY 12 JULY 2026, 20:00–23:00 UTC+02:00')
  })

  it('prints a date-only event as the day it names, with no time', () => {
    // Not "00:00": a time the record never claimed, and a whole evening's
    // worth of wrong for anyone reading it west of Greenwich.
    expect(eventWhenText(makeEvent({ startsAt: '2026-07-12' }))).toBe(
      'SUNDAY 12 JULY 2026',
    )
  })

  it('prints a zoneless time as the clock it was written as, unlabelled', () => {
    // The publisher meant the venue's own wall clock. Reading it as UTC is
    // what keeps that clock intact here whatever zone the server runs in,
    // and the missing label is the honest part: nothing in the record says
    // this is 19:30 in Greenwich.
    expect(eventWhenText(makeEvent({ startsAt: '2026-07-12T19:30:00' }))).toBe(
      'SUNDAY 12 JULY 2026, 19:30',
    )
  })

  it('ignores a date-only end a day out, which is the all-day convention', () => {
    // An event "on the 12th" is routinely written as ending on the 13th, so
    // printing this would turn every one of them into a two-day run.
    expect(
      eventWhenText(
        makeEvent({ startsAt: '2026-07-12T20:00:00Z', endsAt: '2026-07-13' }),
      ),
    ).toBe('SUNDAY 12 JULY 2026, 20:00 UTC')
  })

  it('ignores a midnight end a day after an all-day start', () => {
    // The exclusive convention again, written with a clock on it this time:
    // an event "on the 12th" ending at midnight on the 13th is one day.
    expect(
      eventWhenText(
        makeEvent({ startsAt: '2026-07-12', endsAt: '2026-07-13T00:00:00Z' }),
      ),
    ).toBe('SUNDAY 12 JULY 2026')
  })

  it('keeps its head on a date at the edge of what a Date can hold', () => {
    // The offset shift can leave the representable range. One item without a
    // date line is the cost; a throw would cost the subscriber the feed.
    expect(
      eventWhenText(makeEvent({ startsAt: '+275760-09-13T14:00:00+14:00' })),
    ).toBeNull()
  })

  it('drops U+FFFE and U+FFFF, which no XML parser accepts', () => {
    expect(xmlEscape('a\uFFFEb\uFFFFc')).toBe('abc')
  })

  it('prints a run of days, which is what keeps it in the feed', () => {
    // selectFeedEvents keeps this exhibition for as long as it is on; without
    // the end it would read as something that happened in June.
    expect(
      eventWhenText(
        makeEvent({ startsAt: '2026-06-01', endsAt: '2026-07-31' }),
      ),
    ).toBe('MONDAY 1 JUNE 2026 – FRIDAY 31 JULY 2026')
  })

  it('prints a date-only end beside a zoned start, which borrows no label', () => {
    // The zone-agreement refusal is about a *clock* the end would print in
    // the start's zone. This end has none, and dropping it would shorten a
    // two-month run to the morning it opened.
    expect(
      eventWhenText(
        makeEvent({ startsAt: '2026-06-01T10:00:00Z', endsAt: '2026-07-31' }),
      ),
    ).toBe('MONDAY 1 JUNE 2026, 10:00 UTC – FRIDAY 31 JULY 2026')
  })

  it('reads a space-separated datetime as the clock it carries', () => {
    // Records reach the store unvalidated and RFC 3339 §5.6 allows the space
    // by agreement. Read as a bare day, this would lose its time and — worse
    // — be parsed in the server's own zone, moving the day it names.
    expect(eventWhenText(makeEvent({ startsAt: '2026-07-12 19:30:00' }))).toBe(
      'SUNDAY 12 JULY 2026, 19:30',
    )
  })

  it('prints both halves of a run that spans days with times', () => {
    expect(
      eventWhenText(
        makeEvent({
          startsAt: '2026-07-12T20:00:00Z',
          endsAt: '2026-07-14T02:00:00Z',
        }),
      ),
    ).toBe('SUNDAY 12 JULY 2026, 20:00 UTC – TUESDAY 14 JULY 2026, 02:00 UTC')
  })

  it('ignores an end that is not after the start', () => {
    expect(
      eventWhenText(
        makeEvent({
          startsAt: '2026-07-12T20:00:00Z',
          endsAt: '2026-07-12T19:00:00Z',
        }),
      ),
    ).toBe('SUNDAY 12 JULY 2026, 20:00 UTC')
  })

  it('drops a same-day end that does not say which zone it is in', () => {
    // The two halves share one label on a single day: printing
    // "20:00–23:00 UTC+02:00" for an end that was never in that zone states
    // a time the record does not claim.
    expect(
      eventWhenText(
        makeEvent({
          startsAt: '2026-07-12T20:00:00+02:00',
          endsAt: '2026-07-12T23:00:00',
        }),
      ),
    ).toBe('SUNDAY 12 JULY 2026, 20:00 UTC+02:00')
  })

  it('prints both halves of a run whose ends disagree about zones', () => {
    // Across days each half carries its own label, so there is nothing to
    // refuse — and refusing would shorten a run the feed keeps because it is
    // still on.
    expect(
      eventWhenText(
        makeEvent({ startsAt: '2026-06-01', endsAt: '2026-07-31T18:00:00Z' }),
      ),
    ).toBe('MONDAY 1 JUNE 2026 – FRIDAY 31 JULY 2026, 18:00 UTC')
  })

  it('prints a zoneless range, where both halves agree', () => {
    expect(
      eventWhenText(
        makeEvent({
          startsAt: '2026-07-12T19:00:00',
          endsAt: '2026-07-12T22:00:00',
        }),
      ),
    ).toBe('SUNDAY 12 JULY 2026, 19:00–22:00')
  })

  it('has nothing to say about an undated event', () => {
    expect(eventWhenText(makeEvent({ startsAt: undefined }))).toBeNull()
    expect(eventWhenText(makeEvent({ startsAt: 'junk' }))).toBeNull()
  })
})

describe('buildFeed', () => {
  it('builds a parseable RSS 2.0 document', () => {
    const doc = parseXml(buildFeed([makeEvent()], OPTS))
    expect(doc.documentElement.nodeName).toBe('rss')
    expect(doc.documentElement.getAttribute('version')).toBe('2.0')
    expect(doc.querySelector('channel > title')?.textContent).toBe(FEED_TITLE)
    expect(doc.querySelector('channel > link')?.textContent).toBe(
      'https://events.onandon.cc/',
    )
    expect(doc.querySelector('channel > description')?.textContent).toBe(
      FEED_DESCRIPTION,
    )
    expect(doc.querySelector('channel > lastBuildDate')?.textContent).toBe(
      'Thu, 02 Jul 2026 09:00:00 GMT',
    )
  })

  it('names itself, so a validator and a reader can both find the feed', () => {
    const doc = parseXml(buildFeed([], OPTS))
    const self = doc.getElementsByTagName('atom:link')[0]
    expect(self.getAttribute('href')).toBe(OPTS.selfUrl)
    expect(self.getAttribute('rel')).toBe('self')
    expect(self.getAttribute('type')).toBe('application/rss+xml')
  })

  it('stays a document when the feed is empty', () => {
    const doc = parseXml(buildFeed([], OPTS))
    expect(doc.querySelectorAll('item')).toHaveLength(0)
    expect(doc.querySelector('channel > title')?.textContent).toBe(FEED_TITLE)
  })

  it('reads the product name rather than spelling it', () => {
    expect(FEED_TITLE.startsWith(BRAND_NAME)).toBe(true)
  })

  it('emits the core item fields', () => {
    const xml = buildFeed([makeEvent({ tags: ['experimental', 'live'] })], OPTS)
    expect(itemFields(xml, 'title')).toEqual(['Test Event'])
    expect(itemFields(xml, 'link')).toEqual([
      'https://events.onandon.cc/events/did:plc:abc/rkey1',
    ])
    expect(itemFields(xml, 'guid')).toEqual([
      'https://events.onandon.cc/events/did:plc:abc/rkey1',
    ])
    // When the record was published, not when the event is: a reader sorts
    // items by this.
    expect(itemFields(xml, 'pubDate')).toEqual([
      'Wed, 01 Jul 2026 10:00:00 GMT',
    ])
    expect(itemFields(xml, 'category')).toEqual(['experimental', 'live'])
  })

  it('keys an item by the permalink, which is its (did, rkey) identity', () => {
    // A reader files an item under its guid, so this has to survive the store
    // holding the same record under another collection variant — the uri
    // would not.
    const xml = buildFeed(
      [
        makeEvent({
          uri: 'at://did:plc:abc/events.smokesignal.calendar.event/rkey1',
        }),
      ],
      OPTS,
    )
    expect(itemFields(xml, 'guid')).toEqual([
      'https://events.onandon.cc/events/did:plc:abc/rkey1',
    ])
    expect(
      parseXml(xml).querySelector('guid')?.getAttribute('isPermaLink'),
    ).toBe('true')
  })

  it('omits pubDate when the record has no usable createdAt', () => {
    const xml = buildFeed([makeEvent({ createdAt: 'junk' })], OPTS)
    expect(itemFields(xml, 'pubDate')).toEqual([])
  })

  it('describes an item with when, where, and its own prose', () => {
    const xml = buildFeed(
      [
        makeEvent({
          locations: [
            { name: 'Fylkingen', locality: 'Stockholm', country: 'SE' },
          ],
          description: '## Program\n\n**19:00** doors',
        }),
      ],
      OPTS,
    )
    expect(itemFields(xml, 'description')).toEqual([
      '<p>SUNDAY 12 JULY 2026, 20:00 UTC+02:00</p>' +
        '<p>Fylkingen, Stockholm, SE</p>' +
        '<p>Program<br /><br />19:00 doors</p>',
    ])
  })

  it('carries a facet url into the prose, which has no markup to click', () => {
    const xml = buildFeed(
      [
        makeEvent({
          startsAt: undefined,
          description: 'Biljetter via Tickster',
          descriptionFacets: [
            { byteStart: 14, byteEnd: 22, uri: 'https://t.co/x' },
          ],
        }),
      ],
      OPTS,
    )
    expect(itemFields(xml, 'description')).toEqual([
      '<p>Biljetter via Tickster (https://t.co/x)</p>',
    ])
  })

  it('names a venue that only its presence record names', () => {
    // The claim lives nowhere in the event payload, so without the mirror
    // this item would have no venue line at all where the card has a name.
    const xml = buildFeed([makeEvent({ startsAt: undefined })], {
      ...OPTS,
      claimedNames: new Map([['did:plc:abc', 'Inkonst']]),
    })
    expect(itemFields(xml, 'description')).toEqual(['<p>Inkonst</p>'])
  })

  it('falls back to the room for a publisher that claimed no page', () => {
    const xml = buildFeed(
      [
        makeEvent({
          startsAt: undefined,
          locations: [{ name: 'Stora scenen' }],
        }),
      ],
      { ...OPTS, claimedNames: new Map() },
    )
    expect(itemFields(xml, 'description')).toEqual(['<p>Stora scenen</p>'])
  })

  it('names the venue the sidecar gave, over the claimed page', () => {
    // A VenueCMS site publishing through the shared identity: the claim
    // names the aggregator, and the sidecar names the venue that put the
    // event on.
    const xml = buildFeed(
      [makeEvent({ startsAt: undefined, venueName: 'FRIM' })],
      { ...OPTS, claimedNames: new Map([['did:plc:abc', 'VenueCMS']]) },
    )
    expect(itemFields(xml, 'description')).toEqual(['<p>FRIM</p>'])
  })

  it('names the venue the sidecar gave, over the room', () => {
    const xml = buildFeed(
      [
        makeEvent({
          startsAt: undefined,
          venueName: 'Inkonst',
          locations: [{ name: 'Stora scenen' }],
        }),
      ],
      OPTS,
    )
    expect(itemFields(xml, 'description')).toEqual(['<p>Inkonst</p>'])
  })

  it('leads with a cancellation, which is the whole of the news', () => {
    const xml = buildFeed(
      [
        makeEvent({
          startsAt: undefined,
          status: 'community.lexicon.calendar.event#cancelled',
          description: 'Refunds at the box office',
        }),
      ],
      OPTS,
    )
    expect(itemFields(xml, 'description')).toEqual([
      '<p>CANCELLED</p><p>Refunds at the box office</p>',
    ])
  })

  it('says nothing about an ordinary confirmed event', () => {
    const xml = buildFeed(
      [
        makeEvent({
          startsAt: undefined,
          status: 'community.lexicon.calendar.event#scheduled',
          description: 'Doors at 19:00',
        }),
      ],
      OPTS,
    )
    expect(itemFields(xml, 'description')).toEqual(['<p>Doors at 19:00</p>'])
  })

  it('omits a description it would have nothing to put in', () => {
    const xml = buildFeed([makeEvent({ startsAt: undefined })], OPTS)
    expect(itemFields(xml, 'description')).toEqual([])
  })

  it('builds an item from a card with no prose of its own', () => {
    // What the route falls back to for an event evicted from the store
    // between composing the feed and reading its payloads.
    const { description, ...card } = {
      ...makeEvent({ description: 'dropped' }),
    }
    expect(description).toBe('dropped')
    const xml = buildFeed([card], OPTS)
    expect(itemFields(xml, 'description')).toEqual([
      '<p>SUNDAY 12 JULY 2026, 20:00 UTC+02:00</p>',
    ])
  })

  it('survives text that would otherwise break the document', () => {
    // All three from real records: an ampersand in a venue name, angle
    // brackets in a title, and a control character no XML parser accepts.
    const xml = buildFeed(
      [
        makeEvent({
          name: 'Jazz & Juice <live>',
          startsAt: undefined,
          description: 'Doors\u000B19:00',
        }),
      ],
      OPTS,
    )
    expect(itemFields(xml, 'title')).toEqual(['Jazz & Juice <live>'])
    // One layer un-escaped by the XML parse, leaving the HTML a reader then
    // renders — with the record's own ampersand still an entity inside it,
    // and its soft break as the line break it stands for.
    expect(itemFields(xml, 'description')).toEqual(['<p>Doors<br />19:00</p>'])
    expect(xml).toContain('&amp;')
  })
})
