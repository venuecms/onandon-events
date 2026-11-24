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

// The record this app writes, and the other lexicon it ingests — one card
// either way, so both are the delete's business.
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
  // The lexicon the compose dialog writes has to be in the list, or the one
  // delete that matters is the one this suite never asks for.
  it('covers the collection this app publishes, and the one it ingests', () => {
    expect(COLLECTIONS).toContain(EVENT_COLLECTION)
    expect(COLLECTIONS).toContain(SMOKE_SIGNAL)
  })

  // Collection-blind on purpose: the same rkey under either ingested lexicon is
  // one card, so naming one collection could leave the card up. The index is
  // not consulted either — a row the store does not have says nothing about
  // the repo — so the delete pays for no read.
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

  // Deleting a record that is not there is a no-op the PDS answers, so a
  // refusal is a write that failed — and the one that failed may be the one
  // holding the record. Clearing the row on a partial failure would take the
  // card off the page and leave the backfill free to put it back.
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

  // The record is already gone from the repo, so the author must not be told to
  // try again — ingest is what repairs the row this missed.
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
