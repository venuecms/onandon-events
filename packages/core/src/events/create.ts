import { Buffer } from 'node:buffer'
import {
  ADDRESS_LOCATION_TYPE,
  EVENT_COLLECTION,
  GEO_LOCATION_TYPE,
} from '@onandon/events-contracts/primitives'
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
} from '@onandon/events-contracts'

// The shape toImage reads first, so the author's own cover is ingested.
const IMAGE_EMBED_TYPE = 'app.bsky.embed.images#image'

/**
 * The geo entry is written unnamed on purpose: addressLines folds an unnamed
 * coordinate into the record's single address line.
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
    name: location ?? place.name,
    street: place.street,
    locality: place.locality,
    region: place.region,
    country: place.country,
    postalCode: place.postalCode,
  }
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
    // `alt` is required by the embed lexicon; empty is valid.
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
    // Copied: a Buffer's backing store is a shared pool.
    bytes: new Uint8Array(Buffer.from(cover.base64, 'base64')),
    mimeType: cover.mimeType,
  })
}

/**
 * Logs rather than raises on failure: the record is already in the author's
 * repo, and ingest repairs the index.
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

/** Checked before the blob upload: the only honest moment to refuse is before anything exists. */
function requireListable(times: EventTimes, nowMs: number): void {
  if (withinIngestHorizon(times, ingestCutoffMs(nowMs))) return
  throw new UnlistableEventError(
    'That start date is too far in the past to list',
  )
}

export async function createEvent(
  getSession: ReadViewerSession,
  input: CreateEventInput,
  now: Date = new Date(),
): Promise<CreatedEvent> {
  const session = await requireSession(getSession, 'Sign in to add an event')
  // `endsAt` included: the horizon reads the later of the two.
  requireListable(
    {
      createdAt: now.toISOString(),
      startsAt: input.startsAt,
      endsAt: input.endsAt,
    },
    now.getTime(),
  )
  // Before the record, so a refused cover fails the compose.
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
