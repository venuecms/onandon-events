import { describe, expect, it, vi } from 'vitest'
import { findSubjectRecord, toggleSubjectRecord } from './interactions'
import type { AtprotoSession, ListedRecord } from '#/lib/auth/session'

const LIKE = 'app.bsky.feed.like'
const POST_URI = 'at://did:plc:poster/app.bsky.feed.post/p1'
const SUBJECT = { uri: POST_URI, cid: 'cid-post' }

function likeRecord(rkey: string, subjectUri: string): ListedRecord {
  return {
    uri: `at://did:plc:viewer/${LIKE}/${rkey}`,
    cid: 'cid-like',
    value: {
      $type: LIKE,
      subject: { uri: subjectUri, cid: 'c' },
      createdAt: '2026-10-01T00:00:00.000Z',
    },
  }
}

function fakeSession(records: ListedRecord[]): AtprotoSession & {
  created: Array<Record<string, unknown>>
  deleted: string[]
} {
  const created: Array<Record<string, unknown>> = []
  const deleted: string[] = []
  return {
    did: 'did:plc:viewer',
    handle: 'viewer.test',
    createRecord: vi.fn(async ({ record }) => {
      created.push(record as Record<string, unknown>)
      return { uri: `at://did:plc:viewer/${LIKE}/new1`, cid: 'nc' }
    }),
    putRecord: vi.fn(async () => ({ uri: '', cid: '' })),
    deleteRecord: vi.fn(async ({ rkey }) => {
      deleted.push(rkey)
    }),
    listRecords: vi.fn(async () => ({ records, cursor: undefined })),
    created,
    deleted,
  } as unknown as AtprotoSession & {
    created: Array<Record<string, unknown>>
    deleted: string[]
  }
}

describe('findSubjectRecord', () => {
  it('finds the record whose subject matches', async () => {
    const session = fakeSession([
      likeRecord('other', 'at://did:plc:x/app.bsky.feed.post/zz'),
      likeRecord('mine', POST_URI),
    ])
    expect(await findSubjectRecord(session, LIKE, POST_URI)).toBe('mine')
  })

  it('returns null when nothing matches', async () => {
    const session = fakeSession([
      likeRecord('other', 'at://did:plc:x/app.bsky.feed.post/zz'),
    ])
    expect(await findSubjectRecord(session, LIKE, POST_URI)).toBeNull()
  })
})

describe('toggleSubjectRecord', () => {
  it('creates a reaction record when none exists, returning its rkey', async () => {
    const session = fakeSession([])
    const result = await toggleSubjectRecord(
      session,
      LIKE,
      SUBJECT,
      new Date('2026-10-05T10:00:00.000Z'),
    )
    expect(result).toEqual({ on: true, rkey: 'new1' })
    expect(session.created).toEqual([
      {
        $type: LIKE,
        subject: SUBJECT,
        createdAt: '2026-10-05T10:00:00.000Z',
      },
    ])
  })

  it('deletes the existing reaction record', async () => {
    const session = fakeSession([likeRecord('mine', POST_URI)])
    const result = await toggleSubjectRecord(session, LIKE, SUBJECT)
    expect(result).toEqual({ on: false, rkey: null })
    expect(session.deleted).toEqual(['mine'])
    expect(session.created).toEqual([])
  })

  it('skips the scan when the client knows the record', async () => {
    const session = fakeSession([])
    const result = await toggleSubjectRecord(
      session,
      LIKE,
      SUBJECT,
      new Date(),
      'known1',
    )
    expect(result).toEqual({ on: false, rkey: null })
    expect(session.deleted).toEqual(['known1'])
    expect(session.listRecords).not.toHaveBeenCalled()
  })

  it('skips the scan when the client asserts no record exists', async () => {
    const session = fakeSession([likeRecord('mine', POST_URI)])
    const result = await toggleSubjectRecord(
      session,
      LIKE,
      SUBJECT,
      new Date(),
      null,
    )
    expect(result.on).toBe(true)
    expect(session.listRecords).not.toHaveBeenCalled()
    expect(session.created).toHaveLength(1)
  })
})
