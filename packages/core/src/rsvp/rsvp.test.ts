import { describe, expect, it } from 'vitest'
import type { AtprotoSession, ListedRecord } from '../atproto/session.ts'
import type { FetchLike } from '../events/backfill.ts'
import {
  buildRsvpRecord,
  clearRsvp,
  findViewerRsvp,
  parseRsvpStatus,
  resolveSubject,
  rsvpStatusRef,
  setRsvp,
} from './rsvp.ts'
import { RSVP_COLLECTION } from './types.ts'

const EVENT_URI = 'at://did:plc:venue/community.lexicon.calendar.event/abc123'
const SUBJECT = { uri: EVENT_URI, cid: 'bafyevent' }

type Op =
  | { kind: 'create'; collection: string; record: Record<string, unknown> }
  | {
      kind: 'put'
      collection: string
      rkey: string
      record: Record<string, unknown>
    }
  | { kind: 'delete'; collection: string; rkey: string }

function fakeSession(
  pages: ListedRecord[][],
): AtprotoSession & { ops: Op[]; counters: { list: number } } {
  const ops: Op[] = []
  const counters = { list: 0 }
  return {
    did: 'did:plc:viewer',
    ops,
    counters,
    async createRecord({ collection, record }) {
      ops.push({ kind: 'create', collection, record })
      return {
        uri: `at://did:plc:viewer/${collection}/created1`,
        cid: 'bafynew',
      }
    },
    async putRecord({ collection, rkey, record }) {
      ops.push({ kind: 'put', collection, rkey, record })
      return {
        uri: `at://did:plc:viewer/${collection}/${rkey}`,
        cid: 'bafyput',
      }
    },
    async deleteRecord({ collection, rkey }) {
      ops.push({ kind: 'delete', collection, rkey })
    },
    async listRecords({ cursor }) {
      counters.list++
      const index = cursor ? Number(cursor) : 0
      const records = pages[index] ?? []
      const next = index + 1 < pages.length ? String(index + 1) : undefined
      return { records, cursor: next }
    },
    async uploadBlob({ mimeType }) {
      throw new Error(`unexpected uploadBlob ${mimeType}`)
    },
  }
}

function rsvpRecord(rkey: string, subjectUri: string, status: string) {
  return {
    uri: `at://did:plc:viewer/${RSVP_COLLECTION}/${rkey}`,
    cid: `bafy${rkey}`,
    value: {
      $type: RSVP_COLLECTION,
      subject: { uri: subjectUri, cid: 'bafysubject' },
      status,
    },
  }
}

describe('parseRsvpStatus', () => {
  it('accepts fully-qualified token refs', () => {
    expect(parseRsvpStatus('community.lexicon.calendar.rsvp#going')).toBe(
      'going',
    )
    expect(parseRsvpStatus('community.lexicon.calendar.rsvp#interested')).toBe(
      'interested',
    )
    expect(parseRsvpStatus('community.lexicon.calendar.rsvp#notgoing')).toBe(
      'notgoing',
    )
  })

  it('accepts bare status tails', () => {
    expect(parseRsvpStatus('going')).toBe('going')
  })

  it('rejects unknown and non-string values', () => {
    expect(parseRsvpStatus('community.lexicon.calendar.rsvp#maybe')).toBeNull()
    expect(parseRsvpStatus('')).toBeNull()
    expect(parseRsvpStatus(42)).toBeNull()
    expect(parseRsvpStatus(undefined)).toBeNull()
  })
})

describe('buildRsvpRecord', () => {
  it('writes the lexicon shape with a qualified status ref', () => {
    const record = buildRsvpRecord(SUBJECT, 'going', '2026-10-03T12:00:00Z')
    expect(record).toEqual({
      $type: RSVP_COLLECTION,
      subject: SUBJECT,
      status: rsvpStatusRef('going'),
      createdAt: '2026-10-03T12:00:00Z',
    })
    expect(record.status).toBe('community.lexicon.calendar.rsvp#going')
  })
})

describe('findViewerRsvp', () => {
  it('finds the RSVP whose subject matches the event uri', async () => {
    const session = fakeSession([
      [
        rsvpRecord('r1', 'at://other/event/1', rsvpStatusRef('going')),
        rsvpRecord('r2', EVENT_URI, rsvpStatusRef('interested')),
      ],
    ])
    expect(await findViewerRsvp(session, EVENT_URI)).toEqual({
      rkey: 'r2',
      status: 'interested',
    })
  })

  it('follows pagination across pages', async () => {
    const session = fakeSession([
      [rsvpRecord('r1', 'at://other/event/1', rsvpStatusRef('going'))],
      [rsvpRecord('r2', EVENT_URI, rsvpStatusRef('going'))],
    ])
    expect(await findViewerRsvp(session, EVENT_URI)).toEqual({
      rkey: 'r2',
      status: 'going',
    })
  })

  it('returns null when no subject matches', async () => {
    const session = fakeSession([
      [rsvpRecord('r1', 'at://other/event/1', rsvpStatusRef('going'))],
    ])
    expect(await findViewerRsvp(session, EVENT_URI)).toBeNull()
  })

  it('surfaces a matching record with an unknown status as status null', async () => {
    const session = fakeSession([
      [rsvpRecord('r2', EVENT_URI, 'community.lexicon.calendar.rsvp#maybe')],
    ])
    expect(await findViewerRsvp(session, EVENT_URI)).toEqual({
      rkey: 'r2',
      status: null,
    })
  })

  it('returns null on an empty repo', async () => {
    expect(await findViewerRsvp(fakeSession([]), EVENT_URI)).toBeNull()
  })
})

describe('setRsvp', () => {
  it('creates a new record when the viewer has no RSVP yet', async () => {
    const session = fakeSession([])
    const result = await setRsvp(
      session,
      SUBJECT,
      'going',
      new Date('2026-10-03T12:00:00Z'),
    )
    expect(result).toEqual({ rkey: 'created1', status: 'going' })
    expect(session.ops).toEqual([
      {
        kind: 'create',
        collection: RSVP_COLLECTION,
        record: {
          $type: RSVP_COLLECTION,
          subject: SUBJECT,
          status: rsvpStatusRef('going'),
          createdAt: '2026-10-03T12:00:00.000Z',
        },
      },
    ])
  })

  it('rewrites the existing record in place when one exists', async () => {
    const session = fakeSession([
      [rsvpRecord('existing', EVENT_URI, rsvpStatusRef('interested'))],
    ])
    const result = await setRsvp(
      session,
      SUBJECT,
      'notgoing',
      new Date('2026-10-03T12:00:00Z'),
    )
    expect(result).toEqual({ rkey: 'existing', status: 'notgoing' })
    expect(session.ops).toHaveLength(1)
    expect(session.ops[0]).toMatchObject({
      kind: 'put',
      collection: RSVP_COLLECTION,
      rkey: 'existing',
    })
  })

  it('rewrites an unknown-status record instead of duplicating it', async () => {
    const session = fakeSession([
      [
        rsvpRecord(
          'foreign',
          EVENT_URI,
          'community.lexicon.calendar.rsvp#maybe',
        ),
      ],
    ])
    const result = await setRsvp(
      session,
      SUBJECT,
      'going',
      new Date('2026-10-03T12:00:00Z'),
    )
    expect(result).toEqual({ rkey: 'foreign', status: 'going' })
    expect(session.ops[0]).toMatchObject({ kind: 'put', rkey: 'foreign' })
  })

  it('writes directly to a client-known rkey without scanning the repo', async () => {
    const session = fakeSession([
      [rsvpRecord('existing', EVENT_URI, rsvpStatusRef('interested'))],
    ])
    const result = await setRsvp(
      session,
      SUBJECT,
      'going',
      new Date('2026-10-03T12:00:00Z'),
      'existing',
    )
    expect(result).toEqual({ rkey: 'existing', status: 'going' })
    expect(session.ops[0]).toMatchObject({ kind: 'put', rkey: 'existing' })
    expect(session.counters.list).toBe(0)
  })

  it('creates without scanning when the client asserts no RSVP exists', async () => {
    const session = fakeSession([])
    const result = await setRsvp(
      session,
      SUBJECT,
      'going',
      new Date('2026-10-03T12:00:00Z'),
      null,
    )
    expect(result).toEqual({ rkey: 'created1', status: 'going' })
    expect(session.ops[0]).toMatchObject({ kind: 'create' })
    expect(session.counters.list).toBe(0)
  })
})

describe('clearRsvp', () => {
  it('deletes the matching record', async () => {
    const session = fakeSession([
      [rsvpRecord('existing', EVENT_URI, rsvpStatusRef('going'))],
    ])
    expect(await clearRsvp(session, EVENT_URI)).toBe(true)
    expect(session.ops).toEqual([
      { kind: 'delete', collection: RSVP_COLLECTION, rkey: 'existing' },
    ])
  })

  it('is a no-op when the viewer has no RSVP', async () => {
    const session = fakeSession([])
    expect(await clearRsvp(session, EVENT_URI)).toBe(false)
    expect(session.ops).toEqual([])
  })

  it('deletes a client-known rkey without scanning the repo', async () => {
    const session = fakeSession([
      [rsvpRecord('existing', EVENT_URI, rsvpStatusRef('going'))],
    ])
    expect(await clearRsvp(session, EVENT_URI, 'existing')).toBe(true)
    expect(session.ops).toEqual([
      { kind: 'delete', collection: RSVP_COLLECTION, rkey: 'existing' },
    ])
    expect(session.counters.list).toBe(0)
  })

  it('skips the scan when the client asserts no RSVP exists', async () => {
    const session = fakeSession([
      [rsvpRecord('existing', EVENT_URI, rsvpStatusRef('going'))],
    ])
    expect(await clearRsvp(session, EVENT_URI, null)).toBe(false)
    expect(session.ops).toEqual([])
    expect(session.counters.list).toBe(0)
  })
})

describe('resolveSubject', () => {
  const neverFetch: FetchLike = async () => {
    throw new Error('should not fetch')
  }

  it('uses the stored cid without fetching', async () => {
    const subject = await resolveSubject(
      { uri: EVENT_URI, cid: 'bafyevent', did: 'did:plc:venue' },
      neverFetch,
    )
    expect(subject).toEqual(SUBJECT)
  })

  it('recovers a missing cid from the owning repo via getRecord', async () => {
    const urls: string[] = []
    const fetchFn: FetchLike = async (url) => {
      urls.push(url)
      if (url.includes('plc.directory')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            service: [
              {
                id: '#atproto_pds',
                type: 'AtprotoPersonalDataServer',
                serviceEndpoint: 'https://pds.example.com',
              },
            ],
          }),
        }
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ uri: EVENT_URI, cid: 'bafyfetched' }),
      }
    }
    const subject = await resolveSubject(
      { uri: EVENT_URI, cid: undefined, did: 'did:plc:venue' },
      fetchFn,
    )
    expect(subject).toEqual({ uri: EVENT_URI, cid: 'bafyfetched' })
    expect(urls[1]).toContain('/xrpc/com.atproto.repo.getRecord')
    expect(urls[1]).toContain('repo=did%3Aplc%3Avenue')
    expect(urls[1]).toContain('collection=community.lexicon.calendar.event')
    expect(urls[1]).toContain('rkey=abc123')
  })

  it('returns null when the record cannot be fetched', async () => {
    const fetchFn: FetchLike = async () => ({
      ok: false,
      status: 404,
      json: async () => ({}),
    })
    expect(
      await resolveSubject(
        { uri: EVENT_URI, cid: undefined, did: 'did:plc:venue' },
        fetchFn,
      ),
    ).toBeNull()
  })
})
