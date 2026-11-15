import * as z from 'zod'
import { isRecord } from './primitives.ts'

// Every input on this API arrives as JSON a client hand-built or a query
// string the router round-tripped through JSON.parse, so the inputs are
// loosely typed by construction and the schemas coerce before they validate.
// Hence the two halves: `coerce` normalizes and may still produce a value of
// the wrong type, `shape` is the real contract — the one that types the
// handler and that zod-to-openapi reads. A transform alone would document
// nothing; a schema alone would reject `?lat=52.5`.
//
// A non-object reaches `shape` untouched rather than being coerced, so it is
// rejected as the wrong type instead of read for fields it cannot have. The
// coercers this replaced took `Record<string, unknown>` and indexed straight
// into it, so a null threw a TypeError and an array produced a degenerate
// value that matched nothing downstream; one rejection is both narrower and
// the same outcome.

// A coercion that cannot produce a value reports it with `reject` below
// rather than throwing: a thrown error escapes safeParse entirely, which
// would turn a malformed request into a 500 instead of the 400 it is.
export type CoerceCtx = z.core.$RefinementCtx

//
// `z.pipe(z.unknown().transform(…), shape)` rather than the `z.preprocess`
// that says the same thing: only the pipe is a `ZodPipe` the OpenAPI registry
// accepts as a route's `request.query`. A preprocess types its reverse
// transform against the shape's own output, which makes it unassignable to
// the registry's `ZodObject | ZodPipe` — a type error at every route, for a
// schema that behaves identically.
export function coerced<TShape extends z.ZodType>(
  coerce: (data: Record<string, unknown>, ctx: CoerceCtx) => unknown,
  shape: TShape,
) {
  return z.pipe(
    z
      .unknown()
      .transform((raw, ctx) =>
        isRecord(raw) && !Array.isArray(raw) ? coerce(raw, ctx) : raw,
      ),
    shape,
  )
}

// The sentence a hand-built request gets back for the rules a shape cannot
// state — a field cap the coercion applies while trimming, an "at least one
// of these" across fields. Returns `never`, so a coercer `return`s it.
export function reject(ctx: CoerceCtx, message: string): never {
  ctx.addIssue({ code: 'custom', message })
  return z.NEVER
}

// An input with no fields at all, which still has to reject a non-object the
// way its siblings do.
export const emptyInputSchema = coerced(() => ({}), z.object({}))

// `.omit()` takes a mask, but the omitted field lists are exported tuples that
// readers' `Omit<>` types are built from — deriving the mask keeps the schema
// and those types from drifting.
export function omitMask<const TKeys extends readonly string[]>(
  keys: TKeys,
): { [K in TKeys[number]]: true } {
  return Object.fromEntries(keys.map((key) => [key, true])) as {
    [K in TKeys[number]]: true
  }
}
