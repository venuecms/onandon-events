import { Buffer } from 'node:buffer'
import {
  ADDRESS_LOCATION_TYPE,
  EVENT_COLLECTION,
  GEO_LOCATION_TYPE,
} from '@onandon-events/contracts/primitives'
import { requireSession } from '../auth/viewer.ts'
import { UnlistableEventError } from '../errors.ts'
import {
  ingestCutoffMs,
  parseAtUri,
  toEvent,
  withinIngestHorizon,
} from './parse.ts'
import { addKnownRepo, upsertEvent } from './store.ts'
import type { EventTimes } from './parse.ts'
import type { AtprotoSession, UploadedBlob } from '../atproto/session.ts'
import type { ReadViewerSession } from '../auth/viewer.ts'
import type {
  CreateEventInput,
  CreatedEvent,
  EventCover,
} from '@onandon-events/contracts'

// Venue's media extension to the calendar lexicon, and the shape toImage reads
// first. Composing here has to write what this app already ingests, or the
// author's own cover would be invisible on the page they land on.
const IMAGE_EMBED_TYPE = 'app.bsky.embed.images#image'

/**
 * The record's `locations`, which is a union and so more than one entry for one
 * place.
 *
 * Without a lookup that is a single address carrying only the name the author
 * wrote — the lexicon makes `country` required and the form does not ask for
 * one, which is the same partial entry half the network publishes.
 *
 * With one it is the address the geocoder resolved and the coordinate beside
 * it, because the address variant has no latitude and the geo variant has no
 * street. The coordinate is written *unnamed* on purpose: addressLines gives an
 * unnamed coordinate to the one line a record renders, which is exactly this
 * shape, where a named one has to match that line's name to be folded into it —
 * and the author is free to call the venue something the geocoder does not.
 */
function toLocationEntries(
  input: CreateEventInput,
): Array<Record<string, unknown>> | null {
  const { location, place } = input
  if (!place) {
    return location ? [{ $type: ADDRESS_LOCATION_TYPE, name: location }] : null
  }
  const address: Record<string, unknown> = { $type: ADDRESS_LOCATION_TYPE }
  const fields = {
    // What the author typed wins over the geocoder's own name for the place:
    // they are the one who knows which room in the building this is.
    name: location ?? place.name,
    street: place.street,
    locality: place.locality,
    region: place.region,
    country: place.country,
    postalCode: place.postalCode,
  }
  // An absent field is left out rather than written as null: `toLocations`
  // reads every key with cleanStr, and a record full of explicit nulls is a
  // worse citizen on the network than a short one.
  let wrote = false
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue
    address[key] = value
    wrote = true
  }
  const geo = {
    $type: GEO_LOCATION_TYPE,
    latitude: place.latitude,
    longitude: place.longitude,
  }
  // A place resolved to a coordinate and nothing else — no name in the line,
  // none of its own, no address parts — would otherwise ride along as an entry
  // that is a `$type` and no information, which `toLocations` reads as no
  // entry at all.
  //
  // The coordinate still goes out alone, and is still read: the map projection
  // and the geo filter both take it off `locations[]`. The event page's address
  // block is the one reader that shows nothing for it — `addressLines` lends a
  // loose coordinate to the single line a record renders, and a record with no
  // address line has none to lend it to. Nothing the compose form can produce
  // reaches here (`pickPlace` always leaves the line the viewer typed), so this
  // is `POST /v1/events` writing a bare pin, which is what it asked for.
  return wrote ? [address, geo] : [geo]
}

export function buildEventRecord(
  input: CreateEventInput,
  cover: UploadedBlob | null,
  now: Date,
): Record<string, unknown> {
  const record: Record<string, unknown> = {
    $type: EVENT_COLLECTION,
    name: input.name,
    createdAt: now.toISOString(),
  }
  if (input.description) record.description = input.description
  if (input.startsAt) record.startsAt = input.startsAt
  if (input.endsAt) record.endsAt = input.endsAt
  const locations = toLocationEntries(input)
  if (locations) record.locations = locations
  if (input.tags.length > 0) record.tags = input.tags
  if (cover) {
    // `alt` is required by the embed lexicon and empty is a valid answer. The
    // compose dialog has no alt field, so it is empty for everything written
    // from there; the contract accepts one for the clients that do ask.
    const media: Record<string, unknown> = {
      $type: IMAGE_EMBED_TYPE,
      image: cover,
      alt: input.image?.alt ?? '',
    }
    const width = input.image?.width
    const height = input.image?.height
    if (width && height) media.aspectRatio = { width, height }
    record.media = [media]
  }
  return record
}

async function uploadCover(
  session: AtprotoSession,
  cover: EventCover,
): Promise<UploadedBlob> {
  return session.uploadBlob({
    // Copied out of the Buffer it decodes through: a Buffer's backing store is
    // a shared pool, and these bytes outlive this call inside a request body.
    bytes: new Uint8Array(Buffer.from(cover.base64, 'base64')),
    mimeType: cover.mimeType,
  })
}

/**
 * Index the record the author just wrote, so it is on the page they are sent
 * to.
 *
 * Ingest reaches it on its own — the firehose carries the write and the
 * backfill walks the repo — but not before this call returns, and an event
 * missing from its own URL reads as a publish that failed. A failure here is
 * logged rather than raised for the same reason in reverse: the record is
 * already in the author's repo, so the write did succeed, and ingest is what
 * repairs the index.
 *
 * The cost of that choice is that the author is then sent to a page the store
 * cannot answer yet. It is the better end of the trade: the only thing that
 * fails this write is the store being unreachable, and at that moment every
 * other page is a failure too — where reporting the publish as failed would
 * be wrong about a record that exists, and invite a duplicate.
 */
async function indexCreated(
  did: string,
  rkey: string,
  cid: string,
  record: Record<string, unknown>,
): Promise<void> {
  const event = toEvent(EVENT_COLLECTION, did, rkey, cid, record)
  if (!event) return
  try {
    await Promise.all([upsertEvent(event), addKnownRepo(did)])
  } catch (error) {
    console.error('indexing a composed event failed', error)
  }
}

/**
 * Refuse a compose the index would drop on the way in.
 *
 * The horizon is the same gate jetstream and the backfill apply, and the store
 * applies it again on every read — so an event that fails it is published to
 * the author's repo, upserted, and then absent from its own page. A mistyped
 * year is all it takes. Checked before the blob upload, not after the write,
 * because the only honest moment to refuse is before anything exists.
 */
function requireListable(times: EventTimes, nowMs: number): void {
  if (withinIngestHorizon(times, ingestCutoffMs(nowMs))) return
  throw new UnlistableEventError(
    'That start date is too far in the past to list',
  )
}

/** Publish an event to the viewer's own repo, and index what was written. */
export async function createEvent(
  getSession: ReadViewerSession,
  input: CreateEventInput,
  now: Date = new Date(),
): Promise<CreatedEvent> {
  const session = await requireSession(getSession, 'Sign in to add an event')
  // `endsAt` included, because the horizon reads the later of the two: a show
  // that started last night and ends tonight is still on.
  requireListable(
    {
      createdAt: now.toISOString(),
      startsAt: input.startsAt,
      endsAt: input.endsAt,
    },
    now.getTime(),
  )
  // Before the record, so a cover that the PDS refuses fails the compose
  // rather than publishing an event whose image never arrives.
  const cover = input.image ? await uploadCover(session, input.image) : null
  const record = buildEventRecord(input, cover, now)
  const ref = await session.createRecord({
    collection: EVENT_COLLECTION,
    record,
  })
  const created = parseAtUri(ref.uri)
  if (!created) {
    throw new Error(`the PDS answered with an unusable uri: ${ref.uri}`)
  }
  await indexCreated(created.did, created.rkey, ref.cid, record)
  return { did: created.did, rkey: created.rkey, uri: ref.uri }
}
