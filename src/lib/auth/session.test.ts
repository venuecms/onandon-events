import { describe, expect, it } from 'vitest'
import { atprotoSessionFromRepo } from '#/lib/auth/session'
import type { RepoClient } from '#/lib/auth/session'

const DID = 'did:plc:viewer'

function fakeRepo() {
  const calls: Array<{ method: string; input: Record<string, unknown> }> = []
  const repo: RepoClient = {
    async createRecord(input) {
      calls.push({ method: 'createRecord', input })
      return { data: { uri: 'at://did:plc:viewer/c/1', cid: 'cid1' } }
    },
    async putRecord(input) {
      calls.push({ method: 'putRecord', input })
      return { data: { uri: 'at://did:plc:viewer/c/2', cid: 'cid2' } }
    },
    async deleteRecord(input) {
      calls.push({ method: 'deleteRecord', input })
      return {}
    },
    async listRecords(input) {
      calls.push({ method: 'listRecords', input })
      return {
        data: {
          records: [
            { uri: 'at://did:plc:viewer/c/1', cid: 'cid1', value: { a: 1 } },
            {
              uri: 'at://did:plc:viewer/c/2',
              cid: 'cid2',
              value: 'not-an-object',
            },
          ],
          cursor: 'next',
        },
      }
    },
  }
  return { repo, calls }
}

describe('atprotoSessionFromRepo', () => {
  it('pins every call to the viewer repo', async () => {
    const { repo, calls } = fakeRepo()
    const session = atprotoSessionFromRepo(DID, repo)
    await session.createRecord({ collection: 'c', record: { x: 1 } })
    await session.putRecord({ collection: 'c', rkey: 'r', record: { x: 2 } })
    await session.deleteRecord({ collection: 'c', rkey: 'r' })
    await session.listRecords({ collection: 'c', limit: 10, cursor: 'cur' })
    expect(session.did).toBe(DID)
    for (const call of calls) {
      expect(call.input.repo).toBe(DID)
    }
  })

  it('maps write responses to record refs', async () => {
    const { repo } = fakeRepo()
    const session = atprotoSessionFromRepo(DID, repo)
    expect(await session.createRecord({ collection: 'c', record: {} })).toEqual(
      { uri: 'at://did:plc:viewer/c/1', cid: 'cid1' },
    )
    expect(
      await session.putRecord({ collection: 'c', rkey: 'r', record: {} }),
    ).toEqual({ uri: 'at://did:plc:viewer/c/2', cid: 'cid2' })
  })

  it('normalizes listed record values to objects', async () => {
    const { repo } = fakeRepo()
    const session = atprotoSessionFromRepo(DID, repo)
    const res = await session.listRecords({ collection: 'c' })
    expect(res.cursor).toBe('next')
    expect(res.records[0]).toEqual({
      uri: 'at://did:plc:viewer/c/1',
      cid: 'cid1',
      value: { a: 1 },
    })
    // A non-object record value degrades to an empty object, never a crash.
    expect(res.records[1].value).toEqual({})
  })
})
