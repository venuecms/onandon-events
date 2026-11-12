import { describe, expect, it } from 'vitest'
import { quotedEventPost, quotedRecordUri } from './embed.ts'

const EVENT_URI = 'at://did:plc:venue/community.lexicon.calendar.event/rk1'
const COLLECTIONS: ReadonlySet<string> = new Set([
  'community.lexicon.calendar.event',
])

function post(embed?: unknown): Record<string, unknown> {
  return {
    $type: 'app.bsky.feed.post',
    text: 'come to this!',
    createdAt: '2026-10-05T10:00:00.000Z',
    ...(embed !== undefined ? { embed } : {}),
  }
}

describe('quotedRecordUri', () => {
  it('reads a direct record embed', () => {
    const record = post({
      $type: 'app.bsky.embed.record',
      record: { uri: EVENT_URI, cid: 'cid1' },
    })
    expect(quotedRecordUri(record)).toBe(EVENT_URI)
  })

  it('reads a recordWithMedia embed one level down', () => {
    const record = post({
      $type: 'app.bsky.embed.recordWithMedia',
      record: { record: { uri: EVENT_URI, cid: 'cid1' } },
      media: { $type: 'app.bsky.embed.images', images: [] },
    })
    expect(quotedRecordUri(record)).toBe(EVENT_URI)
  })

  it('returns null without an embed, or for non-record embeds', () => {
    expect(quotedRecordUri(post())).toBeNull()
    expect(
      quotedRecordUri(post({ $type: 'app.bsky.embed.images', images: [] })),
    ).toBeNull()
    expect(quotedRecordUri(post({ $type: 'app.bsky.embed.record' }))).toBeNull()
  })
})

describe('quotedEventPost', () => {
  it('extracts the event uri, text and createdAt', () => {
    const record = post({
      $type: 'app.bsky.embed.record',
      record: { uri: EVENT_URI, cid: 'cid1' },
    })
    expect(quotedEventPost(record, COLLECTIONS)).toEqual({
      eventUri: EVENT_URI,
      text: 'come to this!',
      createdAt: '2026-10-05T10:00:00.000Z',
    })
  })

  it('rejects quotes of records outside the event collections', () => {
    const record = post({
      $type: 'app.bsky.embed.record',
      record: { uri: 'at://did:plc:x/app.bsky.feed.post/other', cid: 'c' },
    })
    expect(quotedEventPost(record, COLLECTIONS)).toBeNull()
  })

  it('rejects malformed quoted uris', () => {
    const record = post({
      $type: 'app.bsky.embed.record',
      record: { uri: 'https://example.com/not-at-uri', cid: 'c' },
    })
    expect(quotedEventPost(record, COLLECTIONS)).toBeNull()
  })

  it('degrades missing text/createdAt to empty strings', () => {
    const record = {
      embed: {
        $type: 'app.bsky.embed.record',
        record: { uri: EVENT_URI, cid: 'c' },
      },
    }
    expect(quotedEventPost(record, COLLECTIONS)).toEqual({
      eventUri: EVENT_URI,
      text: '',
      createdAt: '',
    })
  })
})
