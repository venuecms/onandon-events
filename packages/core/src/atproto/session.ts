import { isObject } from '../utils.ts'

export type RecordRef = { uri: string; cid: string }

/** Lexicon JSON, not the client's `BlobRef` instance: it goes into a record. */
export type UploadedBlob = {
  $type: 'blob'
  ref: { $link: string }
  mimeType: string
  size: number
}

/** Checked rather than cast: a blob ref with no `$link` would serve a cover nothing can fetch. */
export function toUploadedBlob(value: unknown): UploadedBlob | null {
  if (!isObject(value)) return null
  const ref = value.ref
  const link = isObject(ref) ? ref.$link : undefined
  if (typeof link !== 'string' || !link) return null
  if (typeof value.mimeType !== 'string' || typeof value.size !== 'number') {
    return null
  }
  return {
    $type: 'blob',
    ref: { $link: link },
    mimeType: value.mimeType,
    size: value.size,
  }
}

export type ListedRecord = {
  uri: string
  cid: string
  value: Record<string, unknown>
}

// Every call operates on the viewer's own repo.
export type AtprotoSession = {
  did: string
  createRecord: (input: {
    collection: string
    record: Record<string, unknown>
  }) => Promise<RecordRef>
  putRecord: (input: {
    collection: string
    rkey: string
    record: Record<string, unknown>
  }) => Promise<RecordRef>
  deleteRecord: (input: { collection: string; rkey: string }) => Promise<void>
  listRecords: (input: {
    collection: string
    limit?: number
    cursor?: string
  }) => Promise<{ records: ListedRecord[]; cursor?: string }>
  uploadBlob: (input: {
    bytes: Uint8Array
    mimeType: string
  }) => Promise<UploadedBlob>
}

// Narrow, so tests can fake a repo without an Agent.
export type RepoClient = {
  createRecord: (input: {
    repo: string
    collection: string
    record: Record<string, unknown>
  }) => Promise<{ data: { uri: string; cid: string } }>
  putRecord: (input: {
    repo: string
    collection: string
    rkey: string
    record: Record<string, unknown>
  }) => Promise<{ data: { uri: string; cid: string } }>
  deleteRecord: (input: {
    repo: string
    collection: string
    rkey: string
  }) => Promise<unknown>
  listRecords: (input: {
    repo: string
    collection: string
    limit?: number
    cursor?: string
  }) => Promise<{
    data: {
      records: Array<{ uri: string; cid: string; value: unknown }>
      cursor?: string
    }
  }>
  // Both halves optional: a PDS can answer without either, which the binding raises for.
  uploadBlob: (
    data: Uint8Array,
    opts: { encoding: string },
  ) => Promise<{ data: { blob?: { toJSON?: () => unknown } } }>
}

export function atprotoSessionFromRepo(
  did: string,
  repo: RepoClient,
): AtprotoSession {
  return {
    did,
    createRecord: async ({ collection, record }) => {
      const res = await repo.createRecord({ repo: did, collection, record })
      return { uri: res.data.uri, cid: res.data.cid }
    },
    putRecord: async ({ collection, rkey, record }) => {
      const res = await repo.putRecord({ repo: did, collection, rkey, record })
      return { uri: res.data.uri, cid: res.data.cid }
    },
    deleteRecord: async ({ collection, rkey }) => {
      await repo.deleteRecord({ repo: did, collection, rkey })
    },
    listRecords: async ({ collection, limit, cursor }) => {
      const res = await repo.listRecords({
        repo: did,
        collection,
        limit,
        cursor,
      })
      return {
        records: res.data.records.map((rec) => ({
          uri: rec.uri,
          cid: rec.cid,
          value: isObject(rec.value) ? rec.value : {},
        })),
        cursor: res.data.cursor,
      }
    },
    uploadBlob: async ({ bytes, mimeType }) => {
      const res = await repo.uploadBlob(bytes, { encoding: mimeType })
      const blob = toUploadedBlob(res.data.blob?.toJSON?.())
      if (!blob) throw new Error('the PDS returned an unreadable blob ref')
      return blob
    },
  }
}
