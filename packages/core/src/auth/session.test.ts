import { afterEach, describe, expect, it, vi } from 'vitest'
import { TokenRefreshError } from '@atproto/oauth-client-node'
import { resolveSession } from './session.ts'
import type { SessionDeps } from './session.ts'
import { atprotoSessionFromRepo, toUploadedBlob } from '../atproto/session.ts'
import type { RepoClient } from '../atproto/session.ts'
import type { SessionUser } from './app-session.ts'

const DID = 'did:plc:viewer'
const SID = 'sid-1'
const USER: SessionUser = { did: DID, handle: 'viewer.bsky.social' }

function fakeRepo() {
  const calls: Array<{ method: string; input: Record<string, unknown> }> = []
  const uploads: Array<{ bytes: Uint8Array; encoding: string }> = []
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
    // Not recorded in `calls`: this is the one repo call with no `repo`
    // argument to pin — the PDS takes the upload for whoever is authenticated.
    async uploadBlob(data, opts) {
      uploads.push({ bytes: data, encoding: opts.encoding })
      return {
        data: {
          blob: {
            toJSON: () => ({
              $type: 'blob',
              ref: { $link: 'bafkreicover' },
              mimeType: opts.encoding,
              size: data.byteLength,
            }),
          },
        },
      }
    },
  }
  return { repo, calls, uploads }
}

function sessionDeps(overrides: Partial<SessionDeps> = {}): SessionDeps {
  return {
    readSid: () => SID,
    loadAppSession: async () => USER,
    restoreRepo: async () => fakeRepo().repo,
    endAppSession: async () => {},
    ...overrides,
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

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

  it('sends the mime type as the upload encoding and answers lexicon JSON', async () => {
    const { repo, uploads } = fakeRepo()
    const session = atprotoSessionFromRepo(DID, repo)
    const bytes = Uint8Array.from([1, 2, 3])
    expect(await session.uploadBlob({ bytes, mimeType: 'image/jpeg' })).toEqual(
      {
        $type: 'blob',
        ref: { $link: 'bafkreicover' },
        mimeType: 'image/jpeg',
        size: 3,
      },
    )
    expect(uploads).toEqual([{ bytes, encoding: 'image/jpeg' }])
  })

  // A record built around a ref with no $link would be written, accepted, and
  // serve a cover nothing can fetch — so the unreadable answer stops here.
  // An answer carrying no blob at all is the same refusal, not a TypeError.
  it.each([
    ['a ref it cannot read', { data: { blob: { toJSON: () => ({}) } } }],
    ['a blob with no JSON form', { data: { blob: {} } }],
    ['no blob at all', { data: {} }],
  ])('refuses %s', async (_name, answer) => {
    const { repo } = fakeRepo()
    const session = atprotoSessionFromRepo(DID, {
      ...repo,
      uploadBlob: async () => answer,
    })
    await expect(
      session.uploadBlob({ bytes: new Uint8Array(1), mimeType: 'image/png' }),
    ).rejects.toThrow('unreadable blob ref')
  })
})

describe('toUploadedBlob', () => {
  it.each([
    ['not an object', 'blob'],
    ['no ref', { mimeType: 'image/png', size: 1 }],
    ['a ref with no link', { ref: {}, mimeType: 'image/png', size: 1 }],
    ['a blank link', { ref: { $link: '' }, mimeType: 'image/png', size: 1 }],
    ['no mime type', { ref: { $link: 'bafy' }, size: 1 }],
    ['no size', { ref: { $link: 'bafy' }, mimeType: 'image/png' }],
  ])('reads %s as no blob', (_name, value) => {
    expect(toUploadedBlob(value)).toBeNull()
  })
})

describe('resolveSession', () => {
  it("returns a session pinned to the app session's did", async () => {
    const session = await resolveSession(sessionDeps())
    expect(session?.did).toBe(DID)
  })

  it('reports nobody when there is no cookie, without touching the store', async () => {
    const loadAppSession = vi.fn(async () => USER)

    expect(
      await resolveSession(
        sessionDeps({ readSid: () => undefined, loadAppSession }),
      ),
    ).toBeNull()
    expect(loadAppSession).not.toHaveBeenCalled()
  })

  it('reports nobody when the cookie names no app session', async () => {
    expect(
      await resolveSession(sessionDeps({ loadAppSession: async () => null })),
    ).toBeNull()
  })

  // The VEN-856 regression: an app session that outlives its grant leaves the
  // header showing an account every gated feature reports as signed-out.
  it('ends the app session when the grant is gone for good', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const endAppSession = vi.fn(async () => {})

    const session = await resolveSession(
      sessionDeps({
        restoreRepo: () =>
          Promise.reject(new TokenRefreshError(DID, 'The session was revoked')),
        endAppSession,
      }),
    )

    expect(session).toBeNull()
    expect(endAppSession).toHaveBeenCalledWith(SID)
  })

  // The opposite failure: redis blinking or a PDS timing out must not sign
  // people out of a session that is still perfectly good.
  it('keeps the app session when the restore failure is transient', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const endAppSession = vi.fn(async () => {})

    const session = await resolveSession(
      sessionDeps({
        restoreRepo: () => Promise.reject(new Error('redis unreachable')),
        endAppSession,
      }),
    )

    expect(session).toBeNull()
    expect(endAppSession).not.toHaveBeenCalled()
  })

  it('keeps the app session when the store itself cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const endAppSession = vi.fn(async () => {})

    const session = await resolveSession(
      sessionDeps({
        loadAppSession: () => Promise.reject(new Error('redis unreachable')),
        endAppSession,
      }),
    )

    expect(session).toBeNull()
    expect(endAppSession).not.toHaveBeenCalled()
  })

  it('still reports signed out when the teardown itself fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    await expect(
      resolveSession(
        sessionDeps({
          restoreRepo: () =>
            Promise.reject(new TokenRefreshError(DID, 'revoked')),
          endAppSession: () => Promise.reject(new Error('redis unreachable')),
        }),
      ),
    ).resolves.toBeNull()
  })
})
