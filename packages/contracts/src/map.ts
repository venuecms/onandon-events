import * as z from 'zod'
import { MAP_SCOPES } from './constants.ts'

export const mapEventPointSchema = z
  .object({
    uri: z.string(),
    did: z.string(),
    rkey: z.string(),
    name: z.string(),
    startsAt: z.string().optional(),
    endsAt: z.string().optional(),
    venue: z.string().nullable(),
    tags: z.array(z.string()),
    lat: z.number(),
    lng: z.number(),
  })
  .meta({ id: 'MapEventPoint' })

export type MapEventPoint = z.infer<typeof mapEventPointSchema>

// One marker per coordinate, or a busy venue stacks unclickable pins.
export const mapPinSchema = z
  .object({
    key: z.string(),
    lat: z.number(),
    lng: z.number(),
    events: z.array(mapEventPointSchema),
  })
  .meta({ id: 'MapPin' })

export type MapPin = z.infer<typeof mapPinSchema>

// `needs-location`: no follows and no filter, so the page asks where they are.
export const mapScopeSchema = z.enum(MAP_SCOPES).meta({ id: 'MapScope' })

// Separate counts: most records carry no coordinates.
export const mapEventsDataSchema = z
  .object({
    pins: z.array(mapPinSchema),
    total: z.number(),
    matched: z.number(),
    plottable: z.number(),
    plotted: z.number(),
    modes: z.array(z.string()),
  })
  .meta({ id: 'MapEventsData' })

export type MapEventsData = z.infer<typeof mapEventsDataSchema>

// `scope` is per viewer; the data is the shared Redis entry.
export const mapEventsPayloadSchema = mapEventsDataSchema
  .extend({ scope: mapScopeSchema })
  .meta({ id: 'MapEventsPayload' })

export type MapEventsPayload = z.infer<typeof mapEventsPayloadSchema>

export const mapBoundsSchema = z
  .object({
    west: z.number(),
    south: z.number(),
    east: z.number(),
    north: z.number(),
  })
  .meta({ id: 'MapBounds' })

export type MapBounds = z.infer<typeof mapBoundsSchema>

// Decides which of an event's coordinates to plot.
export const nearPointSchema = z
  .object({ lat: z.number(), lng: z.number() })
  .meta({ id: 'NearPoint' })

export type NearPoint = z.infer<typeof nearPointSchema>
