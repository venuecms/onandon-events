import { atUri, parseAtUri } from '#/lib/events/parse'
import { isObject } from '#/lib/utils'

// The strongRef a post's embed quotes, if any. Both record embeds count:
// app.bsky.embed.record carries the ref directly, recordWithMedia nests it
// one level down. Everything here is synchronous string work on the commit
// payload — this is the socket-side filter the posts firehose volume rides
// on, so it must decide without any store read.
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
  // The quoted event's at:// uri, normalized through parse/atUri so it
  // matches the store's keys.
  eventUri: string
  text: string
  createdAt: string
}

// A post commit's event reference, or null when the post is not about one
// of our events: no embed, a non-record embed, or a quoted record outside
// the configured event collections.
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
