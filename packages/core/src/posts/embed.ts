import { atUri, parseAtUri } from '../events/parse.ts'
import { isObject } from '../utils.ts'

// Synchronous on purpose: the posts firehose filters on this without any store read.
export function quotedRecordUri(
  record: Record<string, unknown>,
): string | null {
  const embed = record.embed
  if (!isObject(embed)) return null
  const type = embed.$type
  let ref: unknown
  if (type === 'app.bsky.embed.record') {
    ref = embed.record
  } else if (type === 'app.bsky.embed.recordWithMedia') {
    const inner = embed.record
    ref = isObject(inner) ? inner.record : undefined
  } else {
    return null
  }
  if (!isObject(ref) || typeof ref.uri !== 'string') return null
  return ref.uri
}

export type QuotedEventPost = {
  // Normalized through atUri so it matches the store's keys.
  eventUri: string
  text: string
  createdAt: string
}

export function quotedEventPost(
  record: Record<string, unknown>,
  collections: ReadonlySet<string>,
): QuotedEventPost | null {
  const uri = quotedRecordUri(record)
  if (!uri) return null
  const ref = parseAtUri(uri)
  if (!ref || !collections.has(ref.collection)) return null
  return {
    eventUri: atUri(ref.did, ref.collection, ref.rkey),
    text: typeof record.text === 'string' ? record.text : '',
    createdAt: typeof record.createdAt === 'string' ? record.createdAt : '',
  }
}
