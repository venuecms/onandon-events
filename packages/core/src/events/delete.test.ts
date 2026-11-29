import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EVENT_COLLECTION } from '@onandon/events-contracts/primitives'
import { EventNotOwnedError, SignInRequiredError } from '../errors.ts'
import { deleteOwnEvent } from './delete.ts'
import { eventCollections } from './parse.ts'
import { deleteEvent } from './store.ts'
import type { AtprotoSession } from '../atproto/session.ts'

vi.mock('./store.ts', () => ({ deleteEvent: vi.fn(async () => {}) }))

const AUTHOR = 'did:plc:author'
const RKEY = '3kcompose'

const COLLECTIONS = eventCollections()
const SMOKE_SIGNAL = 'events.smokesignal.calendar.event'

type Deleted = { collection: string; rkey: string }

function fakeSession(
  did = AUTHOR,
  refuse: (collection: string) => boolean = () => false,
): AtprotoSession & { deletes: Deleted[] } {
  const deletes: Deleted[] = []
  return {
    did,
    deletes,
    async createRecord({ collection }) {
      throw new Error(`unexpected createRecord ${collection}`)
    },
    async putRecord({ collection }) {
      throw new Error(`unexpected putRecord ${collection}`)
    },
    async deleteRecord(input) {
      if (refuse(input.collection)) {
        throw new Error(`pds refused ${input.collection}`)
      }
      deletes.push(input)
    },
    async listRecords() {
      return { records: [] }
    },
    async uploadBlob() {
      throw new Error('unexpected uploadBlob')
    },
  }
}

function uri(collection: string): string {
  return `at://${AUTHOR}/${collection}/${RKEY}`
}

beforeEach(() => {
  vi.mocked(deleteEvent).mockReset()
  vi.mocked(deleteEvent).mockResolvedValue(undefined)
})

describe('deleteOwnEvent', () => {
  it('covers the collection this app publishes, and the one it ingests', () => {
    expect(COLLECTIONS).toContain(EVENT_COLLECTION)
    expect(COLLECTIONS).toContain(SMOKE_SIGNAL)
  })

  it('deletes the record and the row under every ingested collection', async () => {
    const session = fakeSession()

    await deleteOwnEvent(async () => session, { did: AUTHOR, rkey: RKEY })

    expect(session.deletes).toEqual(
      COLLECTIONS.map((collection) => ({ collection, rkey: RKEY })),
    )
    expect(vi.mocked(deleteEvent).mock.calls.flat()).toEqual(
      COLLECTIONS.map(uri),
    )
  })

  it('refuses an event in another account’s repo without any write', async () => {
    const session = fakeSession('did:plc:someone-else')

    await expect(
      deleteOwnEvent(async () => session, { did: AUTHOR, rkey: RKEY }),
    ).rejects.toBeInstanceOf(EventNotOwnedError)
    expect(session.deletes).toEqual([])
    expect(deleteEvent).not.toHaveBeenCalled()
  })

  it('asks a signed-out viewer to sign in', async () => {
    await expect(
      deleteOwnEvent(async () => null, { did: AUTHOR, rkey: RKEY }),
    ).rejects.toBeInstanceOf(SignInRequiredError)
    expect(deleteEvent).not.toHaveBeenCalled()
  })

  it('raises on any refused write, and leaves the index alone', async () => {
    for (const refuse of [
      (c: string) => c === EVENT_COLLECTION,
      (c: string) => c === SMOKE_SIGNAL,
      () => true,
    ]) {
      vi.mocked(deleteEvent).mockClear()
      await expect(
        deleteOwnEvent(async () => fakeSession(AUTHOR, refuse), {
          did: AUTHOR,
          rkey: RKEY,
        }),
      ).rejects.toThrow('pds refused')
      expect(deleteEvent).not.toHaveBeenCalled()
    }
  })

  it('resolves when the index write fails after the record is gone', async () => {
    vi.mocked(deleteEvent).mockRejectedValue(new Error('store unreachable'))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const session = fakeSession()

    await expect(
      deleteOwnEvent(async () => session, { did: AUTHOR, rkey: RKEY }),
    ).resolves.toBeUndefined()

    expect(session.deletes).toHaveLength(COLLECTIONS.length)
    expect(error).toHaveBeenCalled()
    error.mockRestore()
  })
})
