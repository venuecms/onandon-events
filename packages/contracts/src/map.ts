import * as z from 'zod'
import { MAP_SCOPES } from './constants.ts'

// One plottable event — the feed fields a map card shows, plus coordinates.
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

// Every event at one coordinate. Rendered as a single marker carrying the
// event count, because a busy venue would otherwise stack unclickable pins.
export const mapPinSchema = z
  .object({
    key: z.string(),
    lat: z.number(),
    lng: z.number(),
    events: z.array(mapEventPointSchema),
  })
  .meta({ id: 'MapPin' })

export type MapPin = z.infer<typeof mapPinSchema>

// Which events the map is showing: the viewer's `followed` venues, `all`
// events matching their filters, or `needs-location` — nothing yet, because
// they have neither followed events nor a filter, so the page asks where they
// are.
export const mapScopeSchema = z.enum(MAP_SCOPES).meta({ id: 'MapScope' })

// The counts are deliberately separate: a map with 40 pins out of 900
// matching events is doing its job, because most records carry no coordinates.
export const mapEventsDataSchema = z
  .object({
    pins: z.array(mapPinSchema),
    // Size of the whole index, as the feed reports it.
    total: z.number(),
    // Events matching the active filters, coordinates or not.
    matched: z.number(),
    // How many of those could be plotted at all.
    plottable: z.number(),
    // How many are on the map.
    plotted: z.number(),
    // Options for the shared filter bar's mode picker, as the feed computes
    // them, so the bar behaves identically on both routes.
    modes: z.array(z.string()),
  })
  .meta({ id: 'MapEventsData' })

export type MapEventsData = z.infer<typeof mapEventsDataSchema>

// `scope` sits outside MapEventsData because the data is what the public
// Redis entry holds, and the scope depends on who is asking.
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

// A point the geo filter is centred on, when one is active. Passing it in
// decides which of an event's coordinates to plot.
export const nearPointSchema = z
  .object({ lat: z.number(), lng: z.number() })
  .meta({ id: 'NearPoint' })

export type NearPoint = z.infer<typeof nearPointSchema>
