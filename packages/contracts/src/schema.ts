import * as z from 'zod'
import { isRecord } from './primitives.ts'

// Inputs arrive loosely typed, so schemas coerce then validate: `coerce`
// normalizes, `shape` is the contract zod-to-openapi reads. A non-object
// reaches `shape` untouched, so it is rejected rather than read.

// Coercers report failure via `reject`: a throw escapes safeParse and becomes a 500.
export type CoerceCtx = z.core.$RefinementCtx

// A pipe, not `z.preprocess`: only a `ZodPipe` is assignable as a route's
// `request.query` in the OpenAPI registry.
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

// For rules a shape cannot state. Returns `never`, so a coercer `return`s it.
export function reject(ctx: CoerceCtx, message: string): never {
  ctx.addIssue({ code: 'custom', message })
  return z.NEVER
}

export const emptyInputSchema = coerced(() => ({}), z.object({}))

// Derived from the exported tuples so the schema and readers' `Omit<>` types agree.
export function omitMask<const TKeys extends readonly string[]>(
  keys: TKeys,
): { [K in TKeys[number]]: true } {
  return Object.fromEntries(keys.map((key) => [key, true])) as {
    [K in TKeys[number]]: true
  }
}
