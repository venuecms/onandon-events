import { describe, expect, it } from 'vitest'
import {
  eventShareCard,
  shareCardTags,
  shareDescription,
  siteShareCard,
} from './share-card'
import { BRAND_NAME } from '#/lib/brand'
import { translatorFor } from '#/lib/i18n/translate'
import type { ShareCard } from './share-card'
import type { VenueEvent } from '#/lib/events/types'

function event(overrides: Partial<VenueEvent>): VenueEvent {
  return {
    uri: 'at://did:plc:x/community.lexicon.calendar.event/1',
    did: 'did:plc:x',
    rkey: '1',
    name: 'Night Shift',
    createdAt: '2026-01-01T00:00:00.000Z',
    locations: [],
    uris: [],
    tags: [],
    source: 'atproto',
    ...overrides,
  }
}

const CARD: ShareCard = {
  heading: 'Night Shift',
  title: `Night Shift — ${BRAND_NAME}`,
  description: 'Two rooms, six acts.',
  type: 'article',
  image: { url: 'https://cdn.example/poster.jpg', alt: 'A poster' },
}

function keyed(tags: ReturnType<typeof shareCardTags>, key: string) {
  return tags.find((tag) => tag?.name === key || tag?.property === key)
}

function content(tags: ReturnType<typeof shareCardTags>, key: string) {
  return keyed(tags, key)?.content
}

describe('shareCardTags', () => {
  const tags = shareCardTags(CARD)

  it('writes the document title and the headline separately', () => {
    expect(tags.find((tag) => tag?.title)?.title).toBe(
      `Night Shift — ${BRAND_NAME}`,
    )
    expect(content(tags, 'og:title')).toBe('Night Shift')
    expect(content(tags, 'og:site_name')).toBe(BRAND_NAME)
    expect(content(tags, 'og:type')).toBe('article')
  })

  it('writes the one description to both of its names', () => {
    expect(content(tags, 'description')).toBe('Two rooms, six acts.')
    expect(content(tags, 'og:description')).toBe('Two rooms, six acts.')
  })

  it('writes the image and its alt, and asks for the wide card', () => {
    expect(content(tags, 'og:image')).toBe('https://cdn.example/poster.jpg')
    expect(content(tags, 'og:image:alt')).toBe('A poster')
    expect(content(tags, 'twitter:card')).toBe('summary_large_image')
  })

  it('omits the description a page has no answer for', () => {
    const bare = shareCardTags({ ...CARD, description: undefined })
    expect(keyed(bare, 'description')).toBeUndefined()
    expect(keyed(bare, 'og:description')).toBeUndefined()
  })

  it('omits the image tags and narrows the card without a picture', () => {
    const bare = shareCardTags({ ...CARD, image: undefined })
    expect(keyed(bare, 'og:image')).toBeUndefined()
    expect(keyed(bare, 'og:image:alt')).toBeUndefined()
    expect(content(bare, 'twitter:card')).toBe('summary')
  })

  it('omits an empty alt rather than writing one', () => {
    const unlabelled = shareCardTags({
      ...CARD,
      image: { url: 'https://cdn.example/poster.jpg', alt: '' },
    })
    expect(content(unlabelled, 'og:image')).toBe(
      'https://cdn.example/poster.jpg',
    )
    expect(keyed(unlabelled, 'og:image:alt')).toBeUndefined()
  })

  it('gives every tag the attribute a deeper route overrides it by', () => {
    for (const tag of tags) {
      expect(
        [tag?.name, tag?.property, tag?.title].filter(
          (attribute) => attribute !== undefined,
        ),
      ).toHaveLength(1)
    }
  })
})

describe('siteShareCard', () => {
  it('keeps the title the shell rendered, and shares under it', () => {
    const card = siteShareCard(translatorFor('en'))
    expect(card.title).toBe(`${BRAND_NAME} — events across the open social web`)
    expect(card.heading).toBe(card.title)
    expect(card.type).toBe('website')
    expect(card.description).toMatch(/events/)
  })

  it('shares the app icon as a small card when the origin is known', () => {
    const card = siteShareCard(translatorFor('en'), 'https://example.test')
    const tags = shareCardTags(card)
    expect(content(tags, 'og:image')).toBe('https://example.test/icon-maskable-512.png')
    expect(content(tags, 'twitter:card')).toBe('summary')
  })

  it('omits the image without an origin to make it absolute', () => {
    expect(siteShareCard(translatorFor('en')).image).toBeUndefined()
  })

  it('is written in the viewer’s language', () => {
    const card = siteShareCard(translatorFor('sv'))
    expect(card.title).toBe(
      `${BRAND_NAME} — evenemang över det öppna sociala nätet`,
    )
  })
})

describe('eventShareCard', () => {
  it('leads with the event’s own name', () => {
    const card = eventShareCard(event({}))
    expect(card.heading).toBe('Night Shift')
    expect(card.title).toBe(`Night Shift — ${BRAND_NAME}`)
    expect(card.type).toBe('article')
  })

  it('falls back to the brand for a record with no name', () => {
    const card = eventShareCard(event({ name: '  ' }))
    expect(card.heading).toBe(BRAND_NAME)
    expect(card.title).toBe(BRAND_NAME)
  })

  it('takes the event’s own poster, with its alt', () => {
    const card = eventShareCard(
      event({ image: { cid: 'bafyimage', alt: 'Poster' } }),
    )
    expect(card.image).toEqual({
      url: 'https://cdn.bsky.app/img/feed_fullsize/plain/did:plc:x/bafyimage@jpeg',
      alt: 'Poster',
    })
  })

  it('falls back to an artist image a crawler can fetch', () => {
    const card = eventShareCard(
      event({
        artists: [{ name: 'A', order: 0, image: 'sites/s1/media/a.jpg' }],
      }),
    )
    expect(card.image?.url).toBe(
      'https://www.venuecms.com/media/sites/s1/media/a.jpg',
    )
  })

  it('sends a proxied image back to the host it is proxied from', () => {
    const card = eventShareCard(
      event({
        artists: [
          {
            name: 'A',
            order: 0,
            image: 'https://app.venuecms.com/api/v2/media/cdn/s1/a.jpg',
          },
        ],
      }),
    )
    expect(card.image?.url).toBe(
      'https://app.venuecms.com/api/v2/media/cdn/s1/a.jpg',
    )
  })

  it('has no description where the record has none', () => {
    expect(eventShareCard(event({})).description).toBeUndefined()
    expect(
      eventShareCard(event({ description: '   \n ' })).description,
    ).toBeUndefined()
  })
})

describe('shareDescription', () => {
  it('flattens markdown to the prose it stands for', () => {
    expect(shareDescription('**Two** rooms, *six* acts')).toBe(
      'Two rooms, six acts',
    )
  })

  it('writes a facet’s url out beside its label', () => {
    expect(
      shareDescription('tickets here', [
        { byteStart: 0, byteEnd: 7, uri: 'https://example.com/t' },
      ]),
    ).toBe('tickets (https://example.com/t) here')
  })

  it('prints a lineup as one line', () => {
    expect(shareDescription('Doors 20:00\n\nA\nB\nC')).toBe('Doors 20:00 A B C')
  })

  it('cuts a long description at a word boundary', () => {
    const long = `${'word '.repeat(60)}end`
    const cut = shareDescription(long)
    expect(cut).toMatch(/word…$/)
    expect([...(cut ?? '')].length).toBeLessThanOrEqual(201)
    expect(cut).not.toContain('end')
  })

  it('cuts a single long token mid-word rather than losing it', () => {
    const cut = shareDescription('x'.repeat(300))
    expect([...(cut ?? '')]).toHaveLength(201)
  })

  it('does not stack an ellipsis on trailing punctuation', () => {
    const cut = shareDescription(`${'word '.repeat(39)}. ${'tail '.repeat(10)}`)
    expect(cut).toMatch(/word…$/)
  })

  it('never splits a surrogate pair', () => {
    const cut = shareDescription('🎉'.repeat(300))
    expect([...(cut ?? '')]).toHaveLength(201)
    expect(cut).not.toContain('�')
  })
})
